#!/usr/bin/env node
'use strict';
// v356. Read-only. Usage: node scripts/no-trail-check.js [--ledger F] [--paths F] [--book F] [--records F] [--since ISO] [--all]
// Question: the v355 replay showed "no profit trail, 10c contract stop only" ahead of the real rule. Is that a broad gain, or a few trades, one side, or an artifact of the shown bid?
// Same trades and the same extended paths as v355 (profit exits and held trades with a path, a saved market record and a clear result). Each trade: the real-rule replay versus no trail.
// Checks: (1) per trade table, (2) split by side, (3) earlier half versus later half, (4) how much of the gain comes from the biggest trades and what is left without them,
// (5) a harsher no-trail run where every shown bid is cut by 2c before the stop test and the sale (the shown bid may flatter), (6) how many trades the no-trail run lost on that the real rule won.
// Settlement pays the market result with no exit fee. This report changes no rule and does not recommend one.
const MT = require('./move-timing'), V = require('../market-record-view'), MR = require('../market-recorder'), L = require('./looser-trail-replay');
const { readJsonl } = MT;
const $ = x => (x < 0 ? '-$' : '+$') + Math.abs(x).toFixed(2), sum = a => a.reduce((s, x) => s + x, 0);
const REAL = L.MODES[0][1], NOTRAIL = { stop: 10 }, HARSH = { stop: 10, shave: 2 };
function rows(U) { return U.map(u => { const b = L.play(u.t, u.g, u.win, REAL), n = L.play(u.t, u.g, u.win, NOTRAIL), h = L.play(u.t, u.g, u.win, HARSH);
  return { ts: String(u.t.c.ts || '').slice(5, 16).replace('T', ' '), side: u.t.side, real: u.t.pnl, base: b.net, no: n.net, harsh: h.net, held: !n.sold, win: u.win, d: n.net - b.net, dh: h.net - b.net }; }); }
function view(label, U) {
  const R = rows(U).sort((a, b) => a.ts < b.ts ? -1 : 1), out = [`${label}  (${R.length} trades)`];
  if (!R.length) return [...out, '  none'];
  const tot = (a, k) => sum(a.map(r => r[k])), line = (name, a) => `  ${name.padEnd(26)} ${String(a.length).padStart(3)} trades  real-rule replay ${$(tot(a, 'base')).padStart(8)}  no trail ${$(tot(a, 'no')).padStart(8)}  difference ${$(tot(a, 'd')).padStart(8)}  harsher ${$(tot(a, 'dh')).padStart(8)}`;
  out.push(line('all', R), line('UP', R.filter(r => r.side === 'UP')), line('DOWN', R.filter(r => r.side === 'DOWN')));
  const h = Math.floor(R.length / 2); out.push(line('earlier half', R.slice(0, h)), line('later half', R.slice(h)));
  const ds = R.map(r => r.d).sort((a, b) => b - a), top = k => sum(ds.slice(0, k)), all = sum(ds);
  out.push(`  gain without the biggest 1: ${$(all - top(1))}; without the biggest 3: ${$(all - top(3))}; the biggest 3 gains were ${ds.slice(0, 3).map($).join(', ')}`);
  const better = R.filter(r => r.d > 0.005), worse = R.filter(r => r.d < -0.005), lostWhereRealWon = worse.filter(r => r.base > 0);
  out.push(`  no trail did better on ${better.length} (${$(sum(better.map(r => r.d)))}), worse on ${worse.length} (${$(sum(worse.map(r => r.d)))}); of the worse, ${lostWhereRealWon.length} were trades the real rule won; ran to settlement ${R.filter(r => r.held).length}, ended on the bought side ${R.filter(r => r.held && r.win).length}`);
  out.push(`  harsher run (every shown bid cut by 2c): no trail ${$(tot(R, 'harsh'))} against the real-rule replay ${$(tot(R, 'base'))}`);
  out.push('  per trade (NY time is 5 h behind these UTC stamps): time  side  real  real-rule replay  no trail  ended');
  for (const r of R) out.push(`    ${r.ts}  ${r.side.padEnd(4)} ${$(r.real).padStart(7)} ${$(r.base).padStart(7)} ${$(r.no).padStart(7)}  ${r.held ? 'held to the end, ' + (r.win ? 'won' : 'lost') : 'sold by stop'}`);
  return out;
}
function build(ledger, paths, books, recs, opts = {}) {
  const { T, U, skip } = L.collect(ledger, paths, books, recs, opts);
  const out = [`NO-TRAIL CHECK  (${T.length} Live trades with a recorded path${opts.since ? '; since ' + opts.since : ''})`, `used ${U.length}; left out: not a profit exit or held trade ${skip.notProfit}, no saved market record ${skip.noRecord}, unclear market result ${skip.unclear}, no usable path ${skip.noPath}`, ''];
  out.push(...view('MATCHED TRADES (real-rule replay sold within 3 s of the real sale, or both held)', U.filter(u => u.matched)), '', ...view('ALL USED TRADES', U), '');
  out.push('Stopped trades are not in this set (they never reached a profit exit), so this shows only what dropping the trail does to trades that got into profit. Under 20 trades in a view is early.', 'This report changes no rule and does not recommend one.');
  return out.join('\n');
}
module.exports = { build };
if (require.main === module) {
  const x = process.argv.slice(2), val = k => { const i = x.indexOf(k); return i >= 0 ? x[i + 1] : null; };
  console.log(build(readJsonl(val('--ledger') || '/var/lib/spread-guard/trades-ledger.jsonl'), readJsonl(val('--paths') || '/var/lib/spread-guard/trade-paths.jsonl'), readJsonl(val('--book') || '/var/lib/spread-guard/book-paths.jsonl'),
    V.records(val('--records') || MR.FILE), { all: x.includes('--all'), since: val('--since') }));
}
