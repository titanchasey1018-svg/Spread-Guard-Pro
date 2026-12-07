#!/usr/bin/env node
'use strict';
// v344. Read-only. Usage: node scripts/follow-through-report.js [--ledger F] [--records F] [--since ISO] [--all] [--at 10,20,30]
// Question: does BTC moving your way in the first seconds after a buy go with how the trade ended?
// Every trade is measured at the SAME fixed seconds after the buy (10, 20, 30 by default), so a trade that was sold quickly does not get a smaller window.
// Follow-through = change in the Coinbase gap (Coinbase minus target) since the buy, signed so that positive is toward the side bought; also the change in the real bid of the bought side.
// A trade sold or ended before the checkpoint is NOT dropped: it is counted separately with its result, because quick exits are usually the losers.
// This is measured after the buy, so it cannot be used as an entry guard; it can only suggest an exit idea to test later. Splits are at the middle value of the data. Nothing here changes a rule.
const MT = require('./move-timing'), V = require('../market-record-view'), MR = require('../market-recorder');
const { readJsonl, EXCLUDED, med } = MT;
const fin = Number.isFinite, num = x => (x === null || x === undefined || x === '' ? NaN : Number(x));
const $ = x => fin(x) ? (x < 0 ? '-$' : '+$') + Math.abs(x).toFixed(2) : 'n/a';
const f1 = x => fin(x) ? (Math.round(x * 10) / 10).toString() : 'n/a';
const pnlOf = r => num(r.pnl ?? r.tradePnl);
function nearest(rows, col, t, tol = 2) {
  let best = null;
  for (const r of rows) { const rt = num(r[0]), v = num(r[col]); if (fin(rt) && fin(v) && Math.abs(rt - t) <= tol && (!best || Math.abs(rt - t) < Math.abs(best[0] - t))) best = [rt, v]; }
  return best ? best[1] : NaN;
}
function measure(rec, c, N) {
  if (!rec || !Array.isArray(rec.rows) || !fin(num(rec.buyAtS))) return null;
  const up = rec.side !== 'DOWN', sign = up ? 1 : -1, bidCol = up ? 4 : 6, t0 = num(rec.buyAtS), hold = num(c.holdSeconds);
  const g0 = nearest(rec.rows, 2, t0), g1 = nearest(rec.rows, 2, t0 + N), b0 = nearest(rec.rows, bidCol, t0), b1 = nearest(rec.rows, bidCol, t0 + N);
  const early = fin(hold) && hold < N;
  return { early, spot: fin(g0) && fin(g1) ? sign * (g1 - g0) : NaN, bid: fin(b0) && fin(b1) ? b1 - b0 : NaN };
}
function build(ledger, recs, o = {}) {
  let closed = ledger.filter(r => r.mode === 'live' && r.type === 'closed' && (o.all || !EXCLUDED.includes(r.ts)));
  if (o.since) closed = closed.filter(r => Date.parse(r.ts) >= Date.parse(o.since));
  const byId = new Map(recs.filter(r => r && r.type === 'marketrec').map(r => [r.tradeId, r])), at = o.at && o.at.length ? o.at : [10, 20, 30];
  const out = [`EARLY FOLLOW-THROUGH REPORT  (${closed.length} closed Live trades; ${closed.filter(c => byId.has(c.tradeId)).length} with a saved market record)`];
  if (!closed.length) { out.push('', '  none yet'); return out.join('\n'); }
  for (const N of at) {
    const M = closed.map(c => ({ c, pnl: pnlOf(c), win: pnlOf(c) > 0.005, m: measure(byId.get(c.tradeId), c, N) })).filter(x => x.m);
    const quick = M.filter(x => x.m.early), live = M.filter(x => !x.m.early && fin(x.m.spot));
    out.push('', `AT ${N} SECONDS AFTER THE BUY  (${M.length} trades with a record)`);
    const qt = quick.reduce((s, x) => s + (fin(x.pnl) ? x.pnl : 0), 0);
    out.push(`  sold or ended before ${N}s:  n ${String(quick.length).padStart(2)}  won ${quick.filter(x => x.win).length}  net ${$(qt)}`);
    if (live.length < 6) { out.push(`  still open at ${N}s: ${live.length} trades; too few to split (need at least 6, and 15 to 20 for a lead)`); continue; }
    const mid = med(live.map(x => x.m.spot)), lo = live.filter(x => x.m.spot <= mid), hi = live.filter(x => x.m.spot > mid);
    out.push(`  still open at ${N}s: n ${live.length}; middle Coinbase follow-through ${$(mid)} (positive is toward your side)`);
    for (const [l, a] of [[`at or below ${$(mid)}`, lo], [`above ${$(mid)}`, hi]]) {
      const w = a.filter(x => x.win).length, tot = a.reduce((s, x) => s + (fin(x.pnl) ? x.pnl : 0), 0), st = a.filter(x => /contract stop/i.test(x.c.how || '')).length;
      out.push(`    ${l.padEnd(22)} n ${String(a.length).padStart(2)}  won ${String(w).padStart(2)} (${a.length ? Math.round(w / a.length * 100) : 0}%)  net ${$(tot).padStart(8)}  stops ${st}`);
    }
    const bw = live.filter(x => x.win).map(x => x.m.bid).filter(fin), bl = live.filter(x => !x.win).map(x => x.m.bid).filter(fin);
    out.push(`  real bid change by ${N}s, median: winners ${bw.length ? f1(med(bw)) + 'c' : 'n/a'} (${bw.length}), losers ${bl.length ? f1(med(bl)) + 'c' : 'n/a'} (${bl.length})`);
    out.push(live.length < 15 ? '  early: a lead, not a rule' : '  check on a later batch before using it');
  }
  out.push('', 'Measured after the buy, so not usable as an entry rule. A leaving rule from this would need its own test on a later batch. This report changes no rule.');
  return out.join('\n');
}
module.exports = { build, measure };
if (require.main === module) {
  const a = process.argv.slice(2), arg = k => { const i = a.indexOf(k); return i >= 0 ? a[i + 1] : undefined; };
  const at = (arg('--at') || '').split(',').map(Number).filter(n => fin(n) && n > 0);
  console.log(build(readJsonl(arg('--ledger') || '/var/lib/spread-guard/trades-ledger.jsonl'), V.records(arg('--records') || MR.FILE), { since: arg('--since'), all: a.includes('--all'), at }));
}
