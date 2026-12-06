#!/usr/bin/env node
'use strict';
// v332. Read-only. Usage: node scripts/index-compare-report.js [--since ISO] [--all] [--ledger F] [--paths F]
// Compares, on every closed Live trade with a recorded path, the Coinbase gap to the target ("Now") with the Kalshi index gap to the target
// (Kalshi's pass-through of the index that settles the market), and shows the Binance 3-second price change where it was recorded (v332 and later only).
// Gaps are shown on the side of your contract: positive means the market is on your side of the target. Blank or "none" means not recorded; nothing is guessed.
// Nothing here changes a bot rule or writes a file.
const MT = require('./move-timing');
const { readJsonl, EXCLUDED, med, avg, f, pct } = MT;
const num = x => (x === null || x === undefined || x === '' ? NaN : Number(x));
const fin = Number.isFinite;
const isSpot = c => /spot/i.test(String(c.how || ''));
const pathOf = (c, paths) => { const p = paths.find(r => r.type === 'path' && r.tradeId === c.tradeId); return p && Array.isArray(p.path) ? p.path : []; };
function prepare(ledger, paths, opts = {}) {
  let closed = ledger.filter(r => r.mode === 'live' && r.type === 'closed' && (opts.all || !EXCLUDED.includes(r.ts)));
  if (opts.since) closed = closed.filter(r => Date.parse(r.ts) >= Date.parse(opts.since));
  return closed.map(c => {
    const path = pathOf(c, paths), sg = c.side === 'yes' ? 1 : -1;
    const rows = path.map(x => ({ t: num(x[0]), cb: num(x[3]) * sg, kx: num(x[4]) * sg, bn: num(x[8]) * sg }));
    const both = rows.filter(r => fin(r.cb) && fin(r.kx));
    const last = [...both].reverse()[0] || null, first = both[0] || null;
    const bnRows = rows.filter(r => fin(r.bn));
    return { c, pnl: Number(c.pnl) || 0, spot: isSpot(c), n: rows.length, both, first, last, bnRows, how: c.how || '' };
  }).filter(t => t.n > 0);
}
const sgn = x => (x > 0 ? 1 : x < 0 ? -1 : 0);
function build(ledger, paths, opts = {}) {
  const T = prepare(ledger, paths, opts), out = [`COINBASE VS KALSHI INDEX AND BINANCE  (${T.length} Live trades with a recorded path)`];
  const diffs = T.flatMap(t => t.both.map(r => Math.abs(r.cb - r.kx)));
  out.push('', 'HOW CLOSE THE TWO GAPS ARE (every recorded sample, dollars)');
  out.push(diffs.length ? `  ${diffs.length} samples with both readings; median difference $${f(med(diffs))}, average $${f(avg(diffs))}, largest $${f(Math.max(...diffs))}` : '  no samples with both readings');
  const sameSide = T.flatMap(t => t.both).filter(r => r.cb !== 0 && r.kx !== 0);
  out.push(sameSide.length ? `  on opposite sides of the target in ${pct(sameSide.filter(r => sgn(r.cb) !== sgn(r.kx)).length, sameSide.length)} of those samples` : '');
  const S = T.filter(t => t.spot && t.last);
  out.push('', `SPOT-REVERSAL EXITS  (${S.length} trades whose exit text mentions spot, with both readings at the last sample)`);
  for (const t of S) {
    const { cb, kx } = t.last;
    out.push(`  ${t.c.ts.slice(0, 16)}  pnl $${f(t.pnl, 2)}  Coinbase ${f(cb)}  Kalshi index ${f(kx)}  ${kx < 0 ? 'index agreed (also against you)' : 'index did NOT agree (on your side)'}`);
  }
  if (S.length) { const k = S.filter(t => t.last.kx >= 0).length; out.push(`  index did not confirm the reversal in ${k} of ${S.length} (${pct(k, S.length)}); those cost $${f(S.filter(t => t.last.kx >= 0).reduce((a, t) => a + t.pnl, 0), 2)} in total`); }
  out.push('', 'ENTRY GAP, SIDE OF YOUR CONTRACT (first sample with both readings)');
  for (const [l, fn] of [['Coinbase and index both in favor', t => t.first.cb > 0 && t.first.kx > 0], ['one in favor, one against', t => (t.first.cb > 0) !== (t.first.kx > 0)], ['both against', t => t.first.cb <= 0 && t.first.kx <= 0]]) {
    const a = T.filter(t => t.first && fn(t)), w = a.filter(t => t.pnl > 0.005).length;
    out.push(`  ${l.padEnd(34)} n ${String(a.length).padStart(2)}  wins ${String(w).padStart(2)} (${pct(w, a.length).padStart(4)})  net $${f(a.reduce((x, t) => x + t.pnl, 0), 2)}`);
  }
  const B = T.filter(t => t.bnRows.length);
  out.push('', `BINANCE 3-SECOND CHANGE, SIDE OF YOUR CONTRACT  (${B.length} of ${T.length} trades have it; recorded only from v332 on)`);
  if (!B.length) out.push('  none recorded yet: run trades on v332 or later');
  else {
    out.push('  first recorded value vs result, then the value at the last sample vs exit type');
    for (const [l, fn] of [['rising for you (> +2)', x => x > 2], ['flat (-2 to +2)', x => x >= -2 && x <= 2], ['falling against you (< -2)', x => x < -2]]) {
      const a = B.filter(t => fn(t.bnRows[0].bn)), w = a.filter(t => t.pnl > 0.005).length;
      out.push(`  entry ${l.padEnd(28)} n ${String(a.length).padStart(2)}  wins ${String(w).padStart(2)} (${pct(w, a.length).padStart(4)})  net $${f(a.reduce((x, t) => x + t.pnl, 0), 2)}`);
    }
    for (const t of B.filter(t => t.spot)) out.push(`  spot-reversal exit ${t.c.ts.slice(0, 16)}  Binance at last sample ${f(t.bnRows[t.bnRows.length - 1].bn)}  (pnl $${f(t.pnl, 2)})`);
  }
  out.push('', 'Small samples prove nothing: wait for 15 to 20 trades per group. This report changes no rule.');
  return out.filter((l, i, a) => !(l === '' && a[i - 1] === '' )).join('\n');
}
module.exports = { prepare, build };
if (require.main === module) {
  const x = process.argv.slice(2), val = k => { const i = x.indexOf(k); return i >= 0 ? x[i + 1] : null; };
  console.log(build(readJsonl(val('--ledger') || '/var/lib/spread-guard/trades-ledger.jsonl'), readJsonl(val('--paths') || '/var/lib/spread-guard/trade-paths.jsonl'), { all: x.includes('--all'), since: val('--since') }));
}
