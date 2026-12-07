#!/usr/bin/env node
'use strict';
// v345, v346. Read-only. Usage: node scripts/stop-timing-report.js [--ledger F] [--records F] [--paths F] [--book F] [--since ISO] [--all] [--stops 10,12,15,20] [--grace 10,15] [--emergency 20] [--live-stop 10]
// Question: for trades the contract stop sold, would a wider stop, or a short grace period, have ended better?
// v346: the stop is replayed on the REAL bid path saved while the trade was open (the same bid the stop reads); the saved whole-market record is used only for the time after the sale
// and for the market result. v345 used the market record's shown bid for everything and did not reproduce the real stops, so the report now checks itself: the 10c replay must hit the real
// stops at about the real sale prices, otherwise it prints REPLAY NOT TRUSTED and the variant lines must not be used.
// Method (nothing guessed): each stopped trade is replayed. A variant sells at the first recorded bid of the bought side
// at or below (entry minus its stop), measured from the buy. A grace variant ignores the stop for the first N seconds unless the bid falls to the emergency
// line (entry minus --emergency, default 20c). If the variant never fires, the trade is valued at the market result, taken from the last recorded bid and the
// Kalshi gap exactly as in the winner-exit report; if that result is not clear the trade is left out of the totals.
// Only stopped trades can change: a wider stop or a grace period never fires earlier than the 10c stop, so every other trade ends as it did.
// Limits, stated plainly: the other exits (profit trailing, spot reversal) are NOT simulated after a recovery, so a recovered trade is valued at the
// market result, not at where the bot would really have sold; the real stop needs the bid below the line for 1s and sells at a real price that can differ
// from the recorded bid; the sale fee of the real sale is reused. The ledger rows used are listed per trade. This report changes no rule.
const MT = require('./move-timing'), V = require('../market-record-view'), MR = require('../market-recorder'), WE = require('./winner-exit-report');
const { readJsonl, EXCLUDED, med } = MT;
const fin = Number.isFinite, num = x => (x === null || x === undefined || x === '' ? NaN : Number(x));
const $ = x => fin(x) ? (x < 0 ? '-$' : '+$') + Math.abs(x).toFixed(2) : 'n/a';
const f1 = x => fin(x) ? (Math.round(x * 10) / 10).toString() : 'n/a';
const isStop = c => /contract stop/i.test(String(c.how || ''));
// variant = { stop, grace, emergency }. real = [[secondsSinceBuy, bid]] from the trade's own path. Returns { fired, t, bid, src } or { fired: false }.
// After the last real sample (the sale), the whole-market record's shown bid is used; src says which one fired.
function fire(rec, entryC, v, real) {
  const bi = rec.side === 'DOWN' ? 6 : 4, t0 = num(rec.buyAtS);
  if (!fin(t0)) return { fired: false, bad: true };
  const lineAt = t => t < (v.grace || 0) ? entryC - (v.emergency || 20) : entryC - v.stop;
  let lastReal = -Infinity;
  for (const [t, b] of (real || [])) { if (!fin(t) || !fin(b)) continue; lastReal = Math.max(lastReal, t); if (b <= lineAt(t)) return { fired: true, t, bid: b, src: 'real' }; }
  for (const r of rec.rows) {
    const ta = num(r[0]), b = num(r[bi]), t = ta - t0; if (!fin(ta) || !fin(b) || t < 0 || t <= lastReal) continue;
    if (b <= lineAt(t)) return { fired: true, t, bid: b, src: 'record' };
  }
  return { fired: false };
}
function replayOne(rec, c, buyFee, v, real) {
  const entryC = num(c.entry) * 100, n = num(c.count), fees = num(c.fees);
  const a = WE.analyse(rec, { ...c, holdSeconds: fin(num(c.holdSeconds)) && num(c.holdSeconds) > 0 ? c.holdSeconds : 1 }, buyFee);
  const fr = fire(rec, entryC, v, real);
  if (fr.bad || !fin(entryC) || !fin(n)) return { skip: 'entry or count missing' };
  if (fr.fired) { const fee = fin(fees) ? fees : buyFee; if (!fin(fee)) return { skip: 'no fee on file' }; return { fired: true, t: fr.t, bid: fr.bid, src: fr.src, pnl: (fr.bid - entryC) * n / 100 - fee, outcome: a.outcome || null }; }
  if (!a.outcome) return { skip: a.unclear || 'market result not clear' };
  if (!fin(a.holdPnl)) return { skip: 'no buy fee on file' };
  return { fired: false, pnl: a.holdPnl, outcome: a.outcome };
}
function variants(o) {
  const V0 = [];
  for (const s of o.stops) V0.push({ label: `${s}c stop`, stop: s, grace: 0 });
  for (const g of o.grace) V0.push({ label: `10c stop, ${g}s grace (emergency ${o.emergency}c)`, stop: 10, grace: g, emergency: o.emergency });
  return V0;
}
function build(ledger, recs, o = {}, paths = [], books = []) {
  o = { stops: [10, 12, 15, 20], grace: [10, 15], emergency: 20, liveStop: 10, ...o };
  // v347: --live-stop is the stop size the bot really used for the trades being judged (10 by default, 15 during the 15c test); the self-check replays that size
  o.stops = [...new Set([...o.stops, o.liveStop])].sort((x, y) => x - y);
  let closed = ledger.filter(r => r.mode === 'live' && r.type === 'closed' && (o.all || !EXCLUDED.includes(r.ts)));
  if (o.since) closed = closed.filter(r => Date.parse(r.ts) >= Date.parse(o.since));
  const byId = new Map(recs.filter(r => r && r.type === 'marketrec').map(r => [r.tradeId, r])), fee = new Map();
  for (const r of ledger) if (r.type === 'buy' && r.tradeId) fee.set(r.tradeId, (fee.get(r.tradeId) || 0) + (num(r.fee) || 0));
  const realOf = c => { const sr = MT.seriesFor(c, paths, books); return sr ? { src: sr.src, s: sr.s.filter(x => fin(x[0]) && fin(x[1])).sort((x, y) => x[0] - y[0]) } : null; };
  const S = closed.filter(isStop), withRec = S.filter(c => byId.has(c.tradeId) && realOf(c));
  const noPath = S.filter(c => byId.has(c.tradeId) && !realOf(c)).length;
  const out = [`STOP TIMING REPORT  (${closed.length} closed Live trades; ${S.length} ended by the contract stop; ${withRec.length} of those with a saved market record)`];
  if (!withRec.length) { out.push('', '  none yet: needs stopped trades saved on v335 or later with the market ended'); return out.join('\n'); }
  const V1 = variants(o);
  out.push('', 'STOPPED TRADES ONE BY ONE  (sale at the actual stop; then what each variant would have done)');
  const rows = [];
  for (const c of withRec) {
    const rec = byId.get(c.tradeId), bf = fee.has(c.tradeId) ? fee.get(c.tradeId) : NaN, actual = num(c.pnl);
    const real = realOf(c), res = V1.map(v => replayOne(rec, c, bf, v, real.s));
    rows.push({ c, actual, res, src: real.src });
    const bi = rec.side === 'DOWN' ? 6 : 4, t0 = num(rec.buyAtS), entryC = num(c.entry) * 100;
    const after = rec.rows.filter(r => num(r[0]) >= t0 && fin(num(r[bi]))), low = after.length ? Math.min(...after.map(r => num(r[bi]))) : NaN;
    const first = res[0], mark = first && first.outcome ? 'market ' + first.outcome : 'market unclear';
    out.push(`  ${String(c.ts).slice(5, 16)}  ${rec.side}  bought ${f1(entryC)}c  stopped after ${f1(num(c.holdSeconds))}s at ${f1(num(c.exit) * 100)}c  ${$(actual)}  lowest bid ${f1(low)}c  ${mark}  [${real.src} bid]`);
  }
  // calibration: the 10c replay must reproduce the real stops
  const ci = V1.findIndex(v => v.stop === o.liveStop && !v.grace);
  let trusted = false;
  if (ci >= 0) {
    const cal = rows.map(r => ({ r, x: r.res[ci] })).filter(z => z.x && !z.x.skip), hit = cal.filter(z => z.x.fired), gaps = hit.map(z => Math.abs(z.x.bid - num(z.r.c.exit) * 100)).filter(fin);
    const mg = gaps.length ? med(gaps) : NaN, sumDiff = cal.reduce((s, z) => s + z.x.pnl - z.r.actual, 0);
    trusted = cal.length >= 5 && hit.length === cal.length && fin(mg) && mg <= 2 && Math.abs(sumDiff) <= 1.5;
    out.push('', `CALIBRATION: the ${o.liveStop}c replay fires on ${hit.length} of ${cal.length} counted stopped trades; median gap between replay sale bid and real sale price ${f1(mg)}c; replay total ${$(cal.reduce((s, z) => s + z.x.pnl, 0))} against actual ${$(cal.reduce((s, z) => s + z.r.actual, 0))}`);
    out.push(trusted ? '  replay trusted: it reproduces the real stops, so the variant lines below are comparable' : '  REPLAY NOT TRUSTED: it does not reproduce the real stops closely enough; do not use the variant lines');
  }
  out.push('', `VARIANTS ON THE STOPPED TRADES  (only trades whose market result is clear are counted; actual = what really happened on the same trades)`);
  V1.forEach((v, i) => {
    const U = rows.filter(r => r.res[i] && !r.res[i].skip), net = U.reduce((s, r) => s + r.res[i].pnl, 0), act = U.reduce((s, r) => s + r.actual, 0);
    const better = U.filter(r => r.res[i].pnl - r.actual > 0.005).length, worse = U.filter(r => r.res[i].pnl - r.actual < -0.005).length;
    const worst = U.length ? Math.min(...U.map(r => r.res[i].pnl)) : NaN, held = U.filter(r => !r.res[i].fired).length;
    out.push(`  ${v.label.padEnd(38)} n ${String(U.length).padStart(2)}  variant ${$(net).padStart(8)}  actual ${$(act).padStart(8)}  diff ${$(net - act).padStart(8)}  better ${better} worse ${worse}  worst single ${$(worst)}  never fired ${held}`);
  });
  if (noPath) out.push(`  ${noPath} stopped trade(s) have no saved real bid path and are not replayed`);
  const skipped = rows.filter(r => r.res[0] && r.res[0].skip).length;
  if (skipped) out.push(`  ${skipped} stopped trade(s) left out: market result not clear or fee missing`);
  out.push('', rows.length < 15 ? `${rows.length} stopped trades: early, a lead and not a rule (wait for about 15 stops)` : 'check on a later batch before changing any rule');
  out.push('A wider stop keeps more recoveries but makes every full loss larger; compare the worst single column with the diff column. Recovered trades are valued at the market result, not at the real exit the bot would have used. This report changes no rule.');
  return out.join('\n');
}
module.exports = { build, fire, replayOne };
if (require.main === module) {
  const a = process.argv.slice(2), arg = k => { const i = a.indexOf(k); return i >= 0 ? a[i + 1] : undefined; };
  const list = (k, d) => { const x = (arg(k) || '').split(',').map(Number).filter(n => fin(n) && n > 0); return x.length ? x : d; };
  console.log(build(readJsonl(arg('--ledger') || '/var/lib/spread-guard/trades-ledger.jsonl'), V.records(arg('--records') || MR.FILE),
    { since: arg('--since'), all: a.includes('--all'), stops: list('--stops', [10, 12, 15, 20]), grace: list('--grace', [10, 15]), emergency: Number(arg('--emergency')) || 20, liveStop: Number(arg('--live-stop')) || 10 },
    readJsonl(arg('--paths') || '/var/lib/spread-guard/trade-paths.jsonl'), readJsonl(arg('--book') || '/var/lib/spread-guard/book-paths.jsonl')));
}
