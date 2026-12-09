#!/usr/bin/env node
'use strict';
// v358. Read-only. Usage: node scripts/bail-ladder-report.js [--ledger F] [--paths F] [--book F] [--records F] [--since ISO] [--all] [--up-only]
// Question: does the bot bail too fast? And would a "ball ladder" (steps of Coinbase Now vs target; leave once the gap falls 2 steps below the highest step reached) cut the bad trades without cutting the ones that recover?
// PART 1 TEST STATUS: trades closed since --since, net, the -$15-after-10-trades stop rule and the 15 to 20 trade batch.
// PART 2 BAIL ANATOMY: for each stop or loss exit, when it fired, where the ball stood against the target at the buy, at the peak and at the bail, and whether the bought side then won its market.
// PART 3 LADDER REPLAY: each trade is replayed on its saved whole-market record (shown bid and Coinbase gap, about once a second, held between samples). The real rule (70% trail + 10c stop) is replayed the same way as the baseline.
// A ladder variant replaces the 10c stop, or is added to it (whichever sells first). Nothing that has not sold settles at the market result with no exit fee. Shown bids can sit above the real bid, so a harsher 2c-cut run is shown too.
// This report changes no rule and does not recommend one.
const MT = require('./move-timing'), V = require('../market-record-view'), MR = require('../market-recorder'), SS = require('./side-split-report'), PS = require('./profit-step-replay'), L = require('./looser-trail-replay');
const { readJsonl } = MT;
const fin = Number.isFinite, num = x => (x === null || x === undefined || x === '' ? NaN : Number(x));
const $ = x => (x < 0 ? '-$' : '+$') + Math.abs(x).toFixed(2), sum = a => a.reduce((s, x) => s + x, 0), med = a => { const b = a.filter(fin).sort((x, y) => x - y); return b.length ? b[Math.floor((b.length - 1) / 2)] : NaN; };
const f1 = x => (fin(x) ? (Math.round(x * 10) / 10).toString() : '-'), STEP = 0.5, CONFIRM_S = 1.0;
const isBail = t => /stop|loss|reversal/i.test(t.how) && !PS.settled(t);
// Whole-market grid from the buy: [seconds since the buy, bought-side bid in cents, favorable Coinbase gap in dollars (positive = ball on your side of the target) or null]
function grid(rec, side) {
  const cols = rec.cols || [], ci = k => { const i = cols.indexOf(k); return i >= 0 ? i : -1; };
  const gi = ci('nowGap') >= 0 ? ci('nowGap') : 2, bi = side === 'UP' ? (ci('upBid') >= 0 ? ci('upBid') : 4) : (ci('downBid') >= 0 ? ci('downBid') : 6), buy = num(rec.buyAtS);
  if (!fin(buy) || !Array.isArray(rec.rows)) return null;
  const rows = rec.rows.map(r => ({ x: num(r[0]) - buy, bid: num(r[bi]), gap: num(r[gi]) })).filter(r => fin(r.x) && r.x >= -1).sort((a, b) => a.x - b.x);
  if (!rows.length) return null;
  const g = [], end = rows[rows.length - 1].x; let i = 0, bid = null, gap = null;
  for (let x = 0; x <= end + 1e-9; x += STEP) {
    while (i < rows.length && rows[i].x <= x + 1e-9) { if (fin(rows[i].bid) && rows[i].bid > 0) bid = rows[i].bid; gap = fin(rows[i].gap) ? rows[i].gap * (side === 'UP' ? 1 : -1) : gap; i++; }
    if (bid != null) g.push([Math.round(x * 10) / 10, bid, gap]);
  }
  return g.length ? g : null;
}
// Ladder: step = floor(favorable gap / S). Leave once the step is N or more below the highest step reached, for CONFIRM_S seconds. Returns { x, bid } or null.
function ladderSell(g, S, N, shave = 0) {
  let high = null, under = 0, prev = null;
  for (const [x, bid, gap] of g) {
    const dt = prev == null ? 0 : x - prev; prev = x;
    if (!fin(gap)) { under = 0; continue; }
    const step = Math.floor(gap / S); high = high == null ? step : Math.max(high, step);
    if (step <= high - N) { under += dt; if (under >= CONFIRM_S) return { x, bid: bid - shave }; } else under = 0;
  }
  return null;
}
// Result of a variant: the earliest sale among the trail, the 10c stop and the ladder, else settlement.
function play(t, g, win, v) {
  const shave = v.shave || 0, gg = shave ? g.map(([x, b, p]) => [x, b - shave, p]) : g, c = [];
  const tr = PS.run({ ...t, g: gg }, { keep: PS.flat(0.70) }); if (tr) c.push({ x: tr.x, net: tr.net, by: 'trail' });
  if (v.stop) { const s = L.play(t, gg, win, { stop: v.stop }); if (s.sold) c.push({ x: s.x, net: s.net, by: 'stop' }); }
  if (v.ladder) { const l = ladderSell(g, v.ladder[0], v.ladder[1], shave); if (l) c.push({ x: l.x, net: PS.netAt(t, l.bid), by: 'ladder' }); }
  if (!c.length) return { net: L.settleNet(t, win), x: null, by: 'settle' };
  return c.sort((a, b) => a.x - b.x)[0];
}
const BASE = { stop: 10 };
const VARS = [];
for (const S of [5, 10, 15, 20]) { VARS.push([`ladder ${S}$ steps, leave 2 below, replaces the 10c stop`, { ladder: [S, 2] }]); VARS.push([`ladder ${S}$ steps, leave 2 below, plus the 10c stop`, { stop: 10, ladder: [S, 2] }]); }
function view(label, U) {
  const out = [`${label}  (${U.length} trades; real result ${$(sum(U.map(u => u.t.pnl)))})`];
  if (!U.length) return [...out, '  none'];
  const base = U.map(u => play(u.t, u.g, u.win, BASE)), bs = sum(base.map(b => b.net));
  out.push(`  real rule replayed (70% trail + 10c stop): ${$(bs)} (${$(bs - sum(U.map(u => u.t.pnl)))} against the real result: the replay's own error); hold to the end ${$(sum(U.map(u => L.settleNet(u.t, u.win))))}`);
  for (const [lab, v] of VARS) {
    let net = 0, better = 0, worse = 0, gain = 0, cost = 0, bails = 0, bailsRecovered = 0, harsh = 0;
    U.forEach((u, i) => { const r = play(u.t, u.g, u.win, v), d = r.net - base[i].net; net += r.net; harsh += play(u.t, u.g, u.win, { ...v, shave: 2 }).net;
      if (r.by === 'ladder') { bails++; if (u.win) bailsRecovered++; } if (d > 0.005) { better++; gain += d; } else if (d < -0.005) { worse++; cost -= d; } });
    out.push(`  ${lab.padEnd(60)} ${$(net).padStart(8)} (${$(net - bs)} against the real rule); better ${better} (+$${gain.toFixed(2)}), worse ${worse} (-$${cost.toFixed(2)}); the ladder sold ${bails}, of which the bought side then won ${bailsRecovered}; harsher run ${$(harsh)}`);
  }
  return out;
}
function status(T, opts) {
  const A = T.filter(t => !opts.upOnly || t.side === 'UP').sort((a, b) => String(a.c.ts) < String(b.c.ts) ? -1 : 1), n = A.length, net = sum(A.map(t => t.pnl));
  const first10 = A.slice(0, 10), n10 = sum(first10.map(t => t.pnl)), stops = A.filter(t => /stop|loss|reversal/i.test(t.how)).length;
  const out = [`PART 1: TEST STATUS${opts.since ? ' since ' + opts.since : ''}${opts.upOnly ? ' (UP trades only)' : ''}`];
  out.push(`  closed trades ${n} (UP ${A.filter(t => t.side === 'UP').length}, DOWN ${A.filter(t => t.side === 'DOWN').length}); won ${A.filter(t => t.win).length}; stopped or loss exits ${stops}; net ${$(net)}`);
  out.push(n < 10 ? `  stop rule (down more than $15 after 10 trades): not yet, ${10 - n} more trades to reach 10` : n10 < -15 ? `  stop rule: TRIGGERED, the first 10 trades are ${$(n10)}, below -$15` : `  stop rule: not triggered, the first 10 trades are ${$(n10)}`);
  out.push(n < 15 ? `  batch: ${n} of 15 to 20; too early to judge` : `  batch: ${n} trades, in the 15 to 20 range or beyond: judge now`);
  return out;
}
function anatomy(U) {
  const B = U.filter(u => isBail(u.t)), out = [`PART 2: BAIL ANATOMY  (${B.length} stop or loss exits with a saved market record; "ball" is Coinbase Now vs target on your side, in dollars)`];
  if (!B.length) return [...out, '  none'];
  const rows = B.map(u => { const g = u.g, t = u.t, at = x => { let r = g[0]; for (const q of g) { if (q[0] <= x + 1e-9) r = q; else break; } return r; };
    const ex = at(t.hold), pk = Math.max(...g.filter(q => q[0] <= t.hold + 1e-9 && fin(q[2])).map(q => q[2]), -Infinity), l30 = at(t.hold + 30), l60 = at(t.hold + 60);
    return { u, ts: String(t.c.ts).slice(5, 16).replace('T', ' '), side: t.side, held: t.hold, e: t.entry, x: t.exit, g0: g[0][2], pk, gx: ex[2], b30: l30[1], b60: l60[1], win: u.win, how: t.how.replace('contract ', ''), pnl: t.pnl }; });
  const still = rows.filter(r => fin(r.gx) && r.gx > 0), gone = rows.filter(r => fin(r.gx) && r.gx <= 0), unk = rows.filter(r => !fin(r.gx));
  out.push(`  ended on the bought side after the bail: ${rows.filter(r => r.win).length} of ${rows.length}; median seconds held ${f1(med(rows.map(r => r.held)))}; median ball at the buy ${f1(med(rows.map(r => r.g0)))}, at the bail ${f1(med(rows.map(r => r.gx)))}`);
  out.push(`  bailed with the ball still on your side of the target: ${still.length} (the bought side then won ${still.filter(r => r.win).length}); ball already on the wrong side: ${gone.length} (won ${gone.filter(r => r.win).length})${unk.length ? '; no ball reading ' + unk.length : ''}`);
  out.push(`  those that went on to win would have paid about ${$(sum(rows.filter(r => r.win).map(r => L.settleNet(r.u.t, true) - r.pnl)))} more than the bail; those that did not would have cost about ${$(sum(rows.filter(r => !r.win).map(r => L.settleNet(r.u.t, false) - r.pnl)))} more`);
  out.push('  per bail (UTC stamps; held s; entry>exit c; ball at buy / peak / at bail; bid 30 s and 60 s after the bail; market ended on the bought side):');
  for (const r of rows.slice(-30)) out.push(`    ${r.ts}  ${r.side.padEnd(4)} ${String(f1(r.held)).padStart(5)}s  ${Math.round(r.e)}>${Math.round(r.x)}c  ball ${f1(r.g0)} / ${f1(r.pk)} / ${f1(r.gx)}  bid ${f1(r.b30)} then ${f1(r.b60)}c  ${r.win ? 'bought side won' : 'bought side lost'}  ${$(r.pnl)}  ${r.how}`);
  return out;
}
function build(ledger, paths, books, recs, opts = {}) {
  const T = PS.prepare(ledger, paths, books, opts), byId = new Map(recs.filter(r => r && r.type === 'marketrec').map(r => [r.tradeId, r]));
  const skip = { noRecord: 0, unclear: 0, noGrid: 0 }, U = [];
  for (const t of T) { if (opts.upOnly && t.side !== 'UP') continue; const rec = byId.get(t.c.tradeId); if (!rec) { skip.noRecord++; continue; } const w = SS.marketWinner(rec, t.side); if (!w) { skip.unclear++; continue; }
    const g = grid(rec, t.side); if (!g) { skip.noGrid++; continue; } U.push({ t, g, win: w === t.side, matched: false }); }
  for (const u of U) { const b = play(u.t, u.g, u.win, BASE); u.matched = !PS.settled(u.t) ? (b.by !== 'settle' && Math.abs(b.x - u.t.hold) <= 3) : b.by === 'settle'; }
  const out = [`BAIL AND LADDER REPORT  (${T.length} Live trades${opts.since ? '; since ' + opts.since : ''}${opts.upOnly ? '; UP only' : ''})`, `used ${U.length}; left out: no saved market record ${skip.noRecord}, unclear market result ${skip.unclear}, no usable bid series ${skip.noGrid}`, ''];
  out.push(...status(T, opts), '', ...anatomy(U), '', 'PART 3: LADDER REPLAY  (a ladder step is the Coinbase gap divided by the step size; it leaves when the step is 2 below the highest step reached, confirmed for 1.0 s)');
  out.push(...view('ALL USED TRADES', U), '', ...view('ONLY TRADES WHERE THE REAL-RULE REPLAY MATCHES THE REAL SALE (within 3 s, or both held)', U.filter(u => u.matched)), '');
  out.push('Read the matched view first. A ladder that sells trades the bought side then wins is cutting recoverers; compare its "bought side then won" count with how many it spared from a loss.', 'The bid series is the shown bid; the ladder step sizes are test values, not recommendations. Under 20 trades in a view is early. This report changes no rule.');
  return out.join('\n');
}
module.exports = { build, grid, ladderSell, play };
if (require.main === module) {
  const x = process.argv.slice(2), val = k => { const i = x.indexOf(k); return i >= 0 ? x[i + 1] : null; };
  console.log(build(readJsonl(val('--ledger') || '/var/lib/spread-guard/trades-ledger.jsonl'), readJsonl(val('--paths') || '/var/lib/spread-guard/trade-paths.jsonl'), readJsonl(val('--book') || '/var/lib/spread-guard/book-paths.jsonl'),
    V.records(val('--records') || MR.FILE), { all: x.includes('--all'), since: val('--since'), upOnly: x.includes('--up-only') }));
}
