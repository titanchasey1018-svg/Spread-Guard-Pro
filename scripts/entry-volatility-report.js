#!/usr/bin/env node
'use strict';
// v334. Read-only. Usage: node scripts/entry-volatility-report.js [--since ISO] [--all] [--ledger F] [--paths F]
// Does the size of the BTC move before a buy (or the Kalshi spread at the buy) go with how the trade ended?
// PART A uses the movement recorded just before the buy and the Kalshi spread at the buy. It exists only for trades opened on v334 or later.
// PART B uses the first 60 seconds AFTER the buy for every trade with a recorded path. It could not have been known at entry, so it cannot be a guard;
// it only shows whether losing trades happened in jumpy minutes. Groups are split at the middle value of the data (no assumed thresholds).
// Nothing here changes a bot rule or writes a file.
const MT = require('./move-timing');
const { readJsonl, EXCLUDED, med, avg, f, pct } = MT;
const $ = x => (x < 0 ? '-$' : '$') + Math.abs(x).toFixed(2);
const fin = Number.isFinite, num = x => (x === null || x === undefined || x === '' ? NaN : Number(x));
function trades(ledger, paths, opts = {}) {
  let closed = ledger.filter(r => r.mode === 'live' && r.type === 'closed' && (opts.all || !EXCLUDED.includes(r.ts)));
  if (opts.since) closed = closed.filter(r => Date.parse(r.ts) >= Date.parse(opts.since));
  return closed.map(c => {
    const p = paths.find(r => r.type === 'path' && r.tradeId === c.tradeId), path = p && Array.isArray(p.path) ? p.path : [];
    const spots = path.filter(x => x[0] <= 60 && fin(num(x[3]))).map(x => num(x[3]));
    const pnl = Number(c.pnl) || 0, v = c.entryVol || null;
    return { c, pnl, win: pnl > 0.005, how: String(c.how || 'unknown'), spot: /spot/i.test(String(c.how || '')), v,
      pre60: v && fin(num(v.range60)) ? num(v.range60) : NaN, pre30: v && fin(num(v.range30)) ? num(v.range30) : NaN, impl: v && fin(num(v.impliedSpreadC)) ? num(v.impliedSpreadC) : NaN,
      post60: spots.length >= 3 ? Math.max(...spots) - Math.min(...spots) : NaN };
  });
}
function split(T, key, label, unit) {
  const A = T.filter(t => fin(t[key])), out = [`  ${A.length} of ${T.length} trades have ${label}`];
  if (A.length < 6) { out.push('  too few to split; need at least 6, and 15 to 20 for a lead'); return out; }
  const m = med(A.map(t => t[key])), lo = A.filter(t => t[key] <= m), hi = A.filter(t => t[key] > m);
  out.push(`  middle value ${f(m)}${unit}`);
  for (const [l, a] of [[`at or below ${f(m)}${unit}`, lo], [`above ${f(m)}${unit}`, hi]]) {
    const w = a.filter(t => t.win).length, ls = a.filter(t => !t.win);
    out.push(`  ${l.padEnd(24)} n ${String(a.length).padStart(2)}  wins ${String(w).padStart(2)} (${pct(w, a.length).padStart(4)})  net ${$(a.reduce((x, t) => x + t.pnl, 0)).padStart(8)}  avg loss ${ls.length ? $(avg(ls.map(t => t.pnl))) : '-'}  spot-reversal exits ${a.filter(t => t.spot).length}`);
  }
  out.push(A.length < 15 ? '  early: a lead, not a rule' : '  check on a later batch before using it');
  return out;
}
function build(ledger, paths, opts = {}) {
  const T = trades(ledger, paths, opts), out = [`ENTRY VOLATILITY REPORT  (${T.length} Live trades)`];
  out.push('', 'PART A: BEFORE THE BUY (recorded from v334 on)');
  out.push(...split(T, 'pre60', 'a recorded Coinbase range over the 60 seconds before the buy', '$'));
  out.push(...split(T, 'impl', 'a recorded implied Kalshi spread (100 minus the two bids) at the buy', 'c'));
  out.push('', 'PART B: FIRST 60 SECONDS AFTER THE BUY (not known at entry, so not usable as a guard)');
  out.push(...split(T, 'post60', 'a Coinbase gap range over the first 60 seconds of the trade', '$'));
  const L = T.filter(t => fin(t.post60) && !t.win), W = T.filter(t => fin(t.post60) && t.win);
  if (L.length && W.length) out.push(`  median range: winners $${f(med(W.map(t => t.post60)))}, losers $${f(med(L.map(t => t.post60)))}`);
  out.push('', 'This report changes no rule. A guard is justified only if the jumpy group clearly loses more on a later batch.');
  return out.join('\n');
}
module.exports = { trades, build };
if (require.main === module) {
  const x = process.argv.slice(2), val = k => { const i = x.indexOf(k); return i >= 0 ? x[i + 1] : null; };
  console.log(build(readJsonl(val('--ledger') || '/var/lib/spread-guard/trades-ledger.jsonl'), readJsonl(val('--paths') || '/var/lib/spread-guard/trade-paths.jsonl'), { all: x.includes('--all'), since: val('--since') }));
}
