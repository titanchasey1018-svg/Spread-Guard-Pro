#!/usr/bin/env node
'use strict';
// v335. Read-only. Usage: node scripts/market-record-check.js [--records F] [--summaries F]
// Checks the whole-market recording: how many markets were seen, how many had a buy (saved in full), how many started partway, and how long sampling and writing took.
const MT = require('./move-timing');
const MR = require('../market-recorder');
const { readJsonl, med, f } = MT;
function build(recs, sums) {
  const out = [`MARKET RECORDING CHECK  (${sums.length} markets seen, ${recs.length} saved in full because a buy happened)`];
  if (!sums.length) { out.push('  nothing recorded yet: run on v335 or later'); return out.join('\n'); }
  const part = sums.filter(s => s.partialStart).length, trunc = sums.filter(s => s.truncated).length;
  out.push(`  started partway through the market (restart or late start): ${part}; hit the row limit: ${trunc}`);
  const sm = sums.map(s => s.sampleMsMax).filter(Number.isFinite), wm = sums.map(s => s.writeMs).filter(Number.isFinite);
  out.push(`  slowest sample in a market: median ${f(med(sm), 2)} ms, worst ${sm.length ? f(Math.max(...sm), 2) : '-'} ms`);
  out.push(wm.length ? `  time to write a saved market: median ${f(med(wm))} ms, worst ${f(Math.max(...wm))} ms` : '  no saved market written yet');
  for (const r of recs.slice(-10)) {
    const rows = Array.isArray(r.rows) ? r.rows : [], before = rows.filter(x => x[0] <= r.buyAtS).length;
    out.push(`  ${String(r.ts).slice(0, 16)}  ${r.ticker}  ${r.side || '?'}  buy at ${f(r.buyAtS)}s  ${rows.length} rows (${before} before the buy)${r.partialStart ? '  PARTIAL START' : ''}${r.truncated ? '  TRUNCATED' : ''}`);
  }
  return out.join('\n');
}
module.exports = { build };
if (require.main === module) {
  const x = process.argv.slice(2), val = k => { const i = x.indexOf(k); return i >= 0 ? x[i + 1] : null; };
  console.log(build(readJsonl(val('--records') || MR.FILE), readJsonl(val('--summaries') || MR.SUM_FILE)));
}
