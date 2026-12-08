#!/usr/bin/env node
'use strict';
// v355. Read-only. Usage: node scripts/looser-trail-replay.js [--ledger F] [--paths F] [--book F] [--records F] [--since ISO] [--all]
// Question: would a looser profit trail (keeping less of the peak) have made more, because the v354 comparison showed trailing exits selling winners that then ran on to settlement?
// The v323 replay could not answer this: it sees the bid only until the real sale. Here each trade's path is EXTENDED past the real sale with the bought side's bid from the saved whole-market record, and a variant that
// has not sold by the end of the market settles at the market result (win pays 100c, loss 0c). The real rule (keep 70%) is replayed on the same extended path, so every variant is judged against it, not only against the real result.
// Only trades the bot sold by a profit exit, or held to expiry, and that have a real bid path, a saved market record and a clear market result are used; each other trade is left out and counted.
// The extension uses the SHOWN bid, which can differ from the real book by a cent or more and can lag; the real-rule replay is also not exact. So a second view keeps only trades where the real-rule replay sold within 3 s
// of the real sale (or both held to the end). Fees: the entry fee is the ledger's, sales use the same fee formula as the v323 replay, and settlement pays no exit fee. This report changes no rule.
const MT = require('./move-timing'), V = require('../market-record-view'), MR = require('../market-recorder'), SS = require('./side-split-report'), PS = require('./profit-step-replay');
const { readJsonl } = MT;
const fin = Number.isFinite, num = x => (x === null || x === undefined || x === '' ? NaN : Number(x));
const $ = x => (x < 0 ? '-$' : '+$') + Math.abs(x).toFixed(2);
const STEP = 0.5, fee = (c, p) => Math.ceil(0.07 * c * p * (1 - p) * 100) / 100;
function extend(t, rec, win) { // grid of [seconds since buy, bid cents] past the real sale, from the market record
  const g = t.g.slice(), buy = num(rec.buyAtS), bi = t.side === 'UP' ? 4 : 6;
  if (!fin(buy)) return null;
  const rows = rec.rows.filter(r => fin(num(r[0])) && fin(num(r[bi])) && num(r[bi]) > 0).map(r => [num(r[0]) - buy, num(r[bi])]).sort((a, b) => a[0] - b[0]);
  const lastX = g.length ? g[g.length - 1][0] : 0, endX = rows.length ? rows[rows.length - 1][0] : lastX;
  if (!rows.length || endX <= lastX) return { g, extended: false };
  let i = 0, last = g.length ? g[g.length - 1][1] : null;
  while (i < rows.length && rows[i][0] <= lastX + 1e-9) { last = rows[i][1]; i++; }
  for (let x = lastX + STEP; x <= endX + 1e-9; x += STEP) { while (i < rows.length && rows[i][0] <= x + 1e-9) last = rows[i++][1]; g.push([Math.round(x * 10) / 10, last]); }
  return { g, extended: true };
}
const settleNet = (t, win) => win ? (1 - t.entry / 100) * t.n - t.entryFee : -(t.entry / 100) * t.n - t.entryFee;
// result of a mode on the extended path: sale at the bid, or settlement. mode is { keep } for the trail or { stop: cents } for no trail with only the contract stop.
function play(t, g, win, mode) {
  if (mode.keep) { const r = PS.run({ ...t, g }, mode); return r ? { net: r.net, x: r.x, sold: true } : { net: settleNet(t, win), x: null, sold: false }; }
  let under = 0, prev = null;
  for (const [x, bid0] of g) { const bid = bid0 - (mode.shave || 0), dt = prev == null ? 0 : x - prev; prev = x; if (bid <= t.entry - mode.stop) { under += dt; if (under >= 1.0) return { net: PS.netAt(t, bid), x, sold: true }; } else under = 0; }
  return { net: settleNet(t, win), x: null, sold: false };
}
const MODES = [['keep 70% (the real rule, replayed)', { keep: PS.flat(0.70) }], ['keep 65% of the peak', { keep: PS.flat(0.65) }], ['keep 60% of the peak', { keep: PS.flat(0.60) }], ['keep 55% of the peak', { keep: PS.flat(0.55) }], ['keep 50% of the peak', { keep: PS.flat(0.50) }],
  ['keep 70%, but 50% once peak is $3+', { keep: PS.ladder({ base: 0.70, steps: [[3, 0.50]] }) }], ['keep 70%, but 60% once peak is $3+', { keep: PS.ladder({ base: 0.70, steps: [[3, 0.60]] }) }],
  ['no profit trail, 10c contract stop only', { stop: 10 }]];
function view(label, U) {
  const out = [`${label}  (${U.length} trades; real result ${$(U.reduce((s, u) => s + u.t.pnl, 0))})`];
  if (!U.length) return [...out, '  none'];
  const base = U.map(u => play(u.t, u.g, u.win, MODES[0][1])), bSum = base.reduce((s, b) => s + b.net, 0);
  out.push(`  real rule replayed on the extended paths: ${$(bSum)} (${$(bSum - U.reduce((s, u) => s + u.t.pnl, 0))} against the real result: the replay's own error)`);
  for (const [lab, mode] of MODES.slice(1)) {
    let net = 0, better = 0, worse = 0, gain = 0, cost = 0, settled = 0, settledWin = 0, cutWin = 0;
    U.forEach((u, i) => { const r = play(u.t, u.g, u.win, mode), d = r.net - base[i].net; net += r.net; if (!r.sold) { settled++; if (u.win) settledWin++; } if (d > 0.005) { better++; gain += d; } else if (d < -0.005) { worse++; cost -= d; if (base[i].net > 0) cutWin++; } });
    out.push(`  ${lab.padEnd(42)} result ${$(net).padStart(8)} (${$(net - bSum)} against the real-rule replay); better ${better} (+$${gain.toFixed(2)}), worse ${worse} (-$${cost.toFixed(2)}, ${cutWin} were winners); ran to settlement ${settled}, of which won ${settledWin}`);
  }
  return out;
}
function collect(ledger, paths, books, recs, opts = {}) {
  const T = PS.prepare(ledger, paths, books, opts), byId = new Map(recs.filter(r => r && r.type === 'marketrec').map(r => [r.tradeId, r]));
  const skip = { notProfit: 0, noRecord: 0, unclear: 0, noPath: 0 }, U = [];
  for (const t of T) {
    const profitExit = /profit|trail/i.test(t.how), settledTrade = PS.settled(t) || /^won$/i.test(t.how.trim());
    if (!profitExit && !settledTrade) { skip.notProfit++; continue; }
    if (!t.g.length) { skip.noPath++; continue; }
    const rec = byId.get(t.c.tradeId); if (!rec) { skip.noRecord++; continue; }
    const w = SS.marketWinner(rec, t.side); if (!w) { skip.unclear++; continue; }
    const ex = extend(t, rec); if (!ex) { skip.noPath++; continue; }
    const base = play(t, ex.g, w === t.side, MODES[0][1]);
    const matched = !PS.settled(t) ? (base.sold && Math.abs(base.x - t.hold) <= 3) : !base.sold;
    U.push({ t, g: ex.g, win: w === t.side, matched });
  }
  return { T, U, skip };
}
function build(ledger, paths, books, recs, opts = {}) {
  const { T, U, skip } = collect(ledger, paths, books, recs, opts);
  const out = [`LOOSER TRAIL REPLAY  (${T.length} Live trades with a recorded path${opts.since ? '; since ' + opts.since : ''})`];
  out.push(`used ${U.length}; left out: not a profit exit or held trade ${skip.notProfit}, no saved market record ${skip.noRecord}, unclear market result ${skip.unclear}, no usable path ${skip.noPath}`);
  out.push('', ...view('ALL USED TRADES', U), '', ...view('ONLY TRADES WHERE THE REAL-RULE REPLAY MATCHES THE REAL SALE (within 3 s, or both held to the end)', U.filter(u => u.matched)));
  out.push('', 'Read the matched view first; the first view carries the replay error. A variant that "ran to settlement" is valued at the market result with no exit fee, so it carries the full loss when the market turns.');
  out.push('Part of each extension is the shown bid, not the real book. Under 20 trades in a view is early. This report changes no rule and does not recommend one.');
  return out.join('\n');
}
module.exports = { build, collect, extend, play, settleNet, MODES };
if (require.main === module) {
  const x = process.argv.slice(2), val = k => { const i = x.indexOf(k); return i >= 0 ? x[i + 1] : null; };
  console.log(build(readJsonl(val('--ledger') || '/var/lib/spread-guard/trades-ledger.jsonl'), readJsonl(val('--paths') || '/var/lib/spread-guard/trade-paths.jsonl'), readJsonl(val('--book') || '/var/lib/spread-guard/book-paths.jsonl'),
    V.records(val('--records') || MR.FILE), { all: x.includes('--all'), since: val('--since') }));
}
