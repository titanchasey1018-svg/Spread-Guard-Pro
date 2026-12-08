#!/usr/bin/env node
'use strict';
// v351. Read-only. Usage: node scripts/down-anatomy-report.js [--ledger F] [--records F] [--nobuy F] [--since ISO] [--until ISO] [--all]
// Question: what, measured at the buy and in the seconds after it, separates DOWN winners from DOWN losers, and does the same hold for UP?
// For every closed Live trade with a saved whole-market record it reads, at the buy: price paid, seconds into the market, the Kalshi gap and the Now gap in the direction of the side bought
// (positive = already moving your way), the spot move in the 60 s before the buy toward the side, the bought side's spread, and the bought side's bid 10 s after the buy.
// Each DOWN trade is then split at the DOWN median of each figure, so a possible DOWN-only rule shows as a gap between halves. Halves of a small group are a lead, never a rule.
// Last section (only when the bot ran with Pause DOWN on): markets where a DOWN buy was skipped, and how each market ended, from the thin no-buy record.
// Nothing here is guessed: a figure missing from a record is left out of that row. This report changes no rule.
const MT = require('./move-timing'), V = require('../market-record-view'), MR = require('../market-recorder'), SS = require('./side-split-report');
const { readJsonl, EXCLUDED, med, avg } = MT;
const fin = Number.isFinite, num = x => (x === null || x === undefined || x === '' ? NaN : Number(x));
const $ = x => fin(x) ? (x < 0 ? '-$' : '+$') + Math.abs(x).toFixed(2) : 'n/a';
const pct = (k, n) => n ? Math.round(100 * k / n) + '%' : '-';
const f1 = x => fin(x) ? (Math.round(x * 10) / 10).toString() : '-';
const isStop = c => /contract stop/i.test(String(c.how || ''));
const sideOf = c => c.side === 'yes' ? 'UP' : c.side === 'no' ? 'DOWN' : null;
// Figures at the buy from the saved market rows [t, spot, nowGap, kalshiGap, upBid, upAsk, downBid, downAsk, binance3s, ready].
function features(rec, side) {
  const out = { buyAtS: NaN, kGap: NaN, nGap: NaN, pre60: NaN, spread: NaN, after10: NaN };
  if (!rec || !Array.isArray(rec.rows) || !rec.rows.length) return out;
  const R = rec.rows.filter(r => fin(num(r[0]))), buy = num(rec.buyAtS); if (!R.length || !fin(buy)) return out;
  out.buyAtS = buy;
  const sg = side === 'UP' ? 1 : -1, bidI = side === 'UP' ? 4 : 6, askI = side === 'UP' ? 5 : 7;
  const at = R.filter(r => r[0] >= buy - 0.6 && r[0] <= buy + 2)[0]; // first row at or just after the buy
  if (!at) return out;
  if (fin(num(at[3]))) out.kGap = sg * num(at[3]); if (fin(num(at[2]))) out.nGap = sg * num(at[2]);
  if (fin(num(at[bidI])) && fin(num(at[askI])) && num(at[askI]) > 0 && num(at[bidI]) > 0) out.spread = num(at[askI]) - num(at[bidI]);
  const back = R.filter(r => r[0] <= at[0] - 55 && r[0] >= at[0] - 70).pop();
  if (back && fin(num(back[1])) && fin(num(at[1]))) out.pre60 = sg * (num(at[1]) - num(back[1]));
  const fw = R.filter(r => r[0] >= at[0] + 9.5 && r[0] <= at[0] + 12)[0];
  if (fw && fin(num(fw[bidI])) && fin(num(at[bidI])) && num(fw[bidI]) > 0 && num(at[bidI]) > 0) out.after10 = num(fw[bidI]) - num(at[bidI]);
  return out;
}
const FIG = [['entry', 'price paid (cents)'], ['buyAtS', 'seconds into market at buy'], ['kGap', 'Kalshi gap toward side at buy'], ['nGap', 'Now gap toward side at buy'],
  ['pre60', 'spot move toward side, 60 s before buy'], ['spread', 'spread of side bought (cents)'], ['after10', 'side bid 10 s after buy (cents)'], ['hold', 'seconds held']];
const vals = (T, k) => T.map(t => t[k]).filter(fin);
const cell = (T, k) => { const v = vals(T, k); return v.length ? `${f1(med(v))} (n ${v.length})` : '-'; };
function agg(T) { const w = T.filter(t => t.pnl > 0.005).length; return { n: T.length, w, net: T.reduce((s, t) => s + t.pnl, 0), stops: T.filter(t => isStop(t.c)).length }; }
const line = (label, a) => `  ${label.padEnd(30)} n ${String(a.n).padStart(3)}  won ${String(a.w).padStart(3)} (${pct(a.w, a.n).padStart(4)})  net ${$(a.net).padStart(8)}  per trade ${$(a.n ? a.net / a.n : NaN).padStart(7)}  stops ${a.stops}${a.n < 8 ? '  early' : ''}`;
function build(ledger, recs, o = {}, nobuy = []) {
  let closed = ledger.filter(r => r.type === 'closed' && r.mode === 'live' && (o.all || !EXCLUDED.includes(r.ts)) && fin(Date.parse(r.ts)));
  if (o.since) closed = closed.filter(r => Date.parse(r.ts) >= Date.parse(o.since));
  if (o.until) closed = closed.filter(r => Date.parse(r.ts) < Date.parse(o.until));
  const byId = new Map(recs.filter(r => r && r.type === 'marketrec').map(r => [r.tradeId, r]));
  const T = closed.map(c => { const side = sideOf(c), rec = byId.get(c.tradeId), ft = features(rec, side);
    return { c, side, pnl: num(c.pnl), entry: num(c.entry) * 100, hold: num(c.holdSeconds), has: !!rec, ...ft }; }).filter(t => t.side && fin(t.pnl));
  const D = T.filter(t => t.side === 'DOWN'), U = T.filter(t => t.side === 'UP');
  const out = [`DOWN ANATOMY REPORT  (${T.length} closed Live trades: ${U.length} UP, ${D.length} DOWN; ${T.filter(t => t.has).length} with a saved market record${o.since ? '; since ' + o.since : ''}${o.until ? '; before ' + o.until : ''})`];
  if (!T.length) { out.push('', '  none yet'); return out.join('\n'); }
  out.push('', 'RESULT BY SIDE'); out.push(line('UP', agg(U)), line('DOWN', agg(D)));
  out.push('', 'HOW DOWN TRADES ENDED (exit method)');
  const hows = [...new Set(D.map(t => String(t.c.how || 'unknown').replace(/\s*[(\d].*$/, '').slice(0, 30)))];
  for (const h of hows) { const G = D.filter(t => String(t.c.how || 'unknown').replace(/\s*[(\d].*$/, '').slice(0, 30) === h); out.push(line(h, agg(G))); }
  out.push('', 'MIDDLE (median) FIGURES AT THE BUY, winners against losers');
  const groups = [['UP won', U.filter(t => t.pnl > 0.005)], ['UP lost', U.filter(t => t.pnl <= 0.005)], ['DOWN won', D.filter(t => t.pnl > 0.005)], ['DOWN lost', D.filter(t => t.pnl <= 0.005)]];
  out.push('  ' + 'figure'.padEnd(42) + groups.map(g => g[0].padEnd(16)).join(''));
  for (const [k, lab] of FIG) out.push('  ' + lab.padEnd(42) + groups.map(g => cell(g[1], k).padEnd(16)).join(''));
  out.push('', 'DOWN TRADES SPLIT AT THEIR OWN MIDDLE (lead only; a split that also shows for UP is a general pattern, not a DOWN one)');
  for (const [k, lab] of FIG.slice(0, 7)) {
    const v = vals(D, k); if (v.length < 8) { out.push(`  ${lab}: fewer than 8 DOWN trades with this figure`); continue; }
    const m = med(v), lo = D.filter(t => fin(t[k]) && t[k] <= m), hi = D.filter(t => fin(t[k]) && t[k] > m);
    out.push(`  ${lab}, middle ${f1(m)}`); out.push(line('  at or below the middle', agg(lo)), line('  above the middle', agg(hi)));
    const uv = vals(U, k); if (uv.length >= 8) { const ulo = U.filter(t => fin(t[k]) && t[k] <= m), uhi = U.filter(t => fin(t[k]) && t[k] > m); out.push(line('  UP at or below same cut', agg(ulo)), line('  UP above same cut', agg(uhi))); }
  }
  // market direction of DOWN buys
  const M = D.map(t => ({ ...t, win: SS.marketWinner(byId.get(t.c.tradeId), 'DOWN') })).filter(t => t.win);
  out.push('', `DOWN BUYS BY HOW THE MARKET ENDED  (${M.length} of ${D.length} with a clear result)`);
  for (const w of ['UP', 'DOWN']) { const G = M.filter(t => t.win === w); if (G.length) out.push(line(`market ended ${w}`, agg(G))); }
  const lost = D.filter(t => t.pnl <= 0.005 && !isStop(t.c));
  out.push(`  DOWN losses that were not stops: ${lost.length} (net ${$(lost.reduce((s, t) => s + t.pnl, 0))})`);
  // skipped DOWN markets (Pause DOWN on)
  const paused = [...new Map(ledger.filter(r => r.type === 'event' && r.kind === 'down-paused' && r.ticker && (!o.since || Date.parse(r.ts) >= Date.parse(o.since)) && (!o.until || Date.parse(r.ts) < Date.parse(o.until))).map(r => [r.ticker, r])).values()];
  out.push('', `MARKETS WHERE A DOWN BUY WAS SKIPPED BY PAUSE DOWN  (${paused.length})`);
  if (!paused.length) out.push('  none in this range');
  else {
    const nb = new Map(nobuy.filter(r => r && r.type === 'nobuyrec').map(r => [r.ticker, r]));
    let down = 0, up = 0, unk = 0;
    for (const p of paused) { const w = SS.marketWinner(nb.get(p.ticker) || null, 'DOWN'); if (w === 'DOWN') down++; else if (w === 'UP') up++; else unk++; }
    out.push(`  ended DOWN ${down} (the skipped side would have been right), ended UP ${up} (the skip avoided the wrong side), unclear or not saved ${unk}`);
    out.push('  A market ending DOWN does not mean a DOWN buy would have made money (stops and exits decide that); this counts market direction only.');
  }
  out.push('', D.length < 40 ? 'Under 40 DOWN trades: every split here is a lead, not a rule.' : 'Check any DOWN split on a later batch, and on UP, before using it.');
  out.push('This report changes no rule.');
  return out.join('\n');
}
module.exports = { build, features };
if (require.main === module) {
  const a = process.argv.slice(2), arg = k => { const i = a.indexOf(k); return i >= 0 ? a[i + 1] : undefined; };
  console.log(build(readJsonl(arg('--ledger') || '/var/lib/spread-guard/trades-ledger.jsonl'), V.records(arg('--records') || MR.FILE), { since: arg('--since'), until: arg('--until'), all: a.includes('--all') }, readJsonl(arg('--nobuy') || MR.NOBUY_FILE || '/var/lib/spread-guard/nobuy-records.jsonl')));
}
