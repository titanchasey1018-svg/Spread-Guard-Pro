#!/usr/bin/env node
'use strict';
// v337. Read-only. Usage: node scripts/winner-exit-report.js [--since ISO] [--records F] [--ledger F]
// For every Live trade that has a saved whole-market record (v335 on) and was sold before expiry: what the sale got, where the contract went AFTER the sale,
// and what holding to the end of the market would have paid. Nothing here changes a bot rule or writes a file.
// Rules of evidence (nothing is guessed): the sale time is the buy time plus the hold time, so it is approximate. The market outcome is inferred from the last
// recorded bid of your contract and must agree with the sign of the Kalshi index gap at the end; if the record stops early or the two disagree, the trade is
// listed but left out of the hold-to-end totals. The hold-to-end result uses the buy fee from the ledger's buy row; with no buy fee on file the trade is skipped.
// Kalshi charges no fee at settlement, and the real settlement is the 60-second average of the index, which this report does not recompute.
const MT = require('./move-timing');
const V = require('../market-record-view');
const MR = require('../market-recorder');
const { readJsonl, EXCLUDED, med, avg, f, pct } = MT;
const $ = x => (x < 0 ? '-$' : '$') + Math.abs(x).toFixed(2);
const fin = Number.isFinite, num = x => (x === null || x === undefined || x === '' ? NaN : Number(x));
const MIN_END_S = 850, WIN_BID = 95, LOSE_BID = 5;
function analyse(rec, closed, buyFee) {
  const up = rec.side === 'UP', bi = up ? 4 : 6, rows = rec.rows, buyAt = num(rec.buyAtS), hold = num(closed.holdSeconds);
  const sold = fin(hold) && hold > 0 && fin(buyAt) ? buyAt + hold : NaN;
  const out = { sold, entryC: num(closed.entry) * 100, exitC: num(closed.exit) * 100, count: num(closed.count), pnl: num(closed.pnl), how: closed.how || '' };
  if (!fin(sold)) { out.skip = 'no hold time (held to expiry already)'; return out; }
  const after = rows.filter(r => r[0] > sold && fin(num(r[bi])));
  out.peakAfter = after.length ? Math.max(...after.map(r => num(r[bi]))) : NaN;
  const last = [...rows].reverse().find(r => fin(num(r[bi])) && fin(num(r[3])));
  out.endT = last ? last[0] : NaN; out.endBid = last ? num(last[bi]) : NaN; out.endGap = last ? num(last[3]) * (up ? 1 : -1) : NaN;
  if (!last || out.endT < MIN_END_S) { out.unclear = 'record ends before the market does'; return out; }
  if (out.endBid >= WIN_BID && out.endGap > 0) out.outcome = 'won';
  else if (out.endBid <= LOSE_BID && out.endGap < 0) out.outcome = 'lost';
  else { out.unclear = 'last bid and Kalshi gap do not give a clear result'; return out; }
  if (!fin(buyFee) || !fin(out.entryC) || !fin(out.count)) { out.noFee = true; return out; }
  out.holdPnl = out.count * ((out.outcome === 'won' ? 100 : 0) - out.entryC) / 100 - buyFee;
  out.diff = out.holdPnl - out.pnl;
  return out;
}
function build(recs, ledger, opts = {}) {
  let closed = ledger.filter(r => r.mode === 'live' && r.type === 'closed' && (opts.all || !EXCLUDED.includes(r.ts)));
  if (opts.since) closed = closed.filter(r => Date.parse(r.ts) >= Date.parse(opts.since));
  const byId = new Map(closed.map(c => [c.tradeId, c])), fee = new Map(); for (const r of ledger) if (r.type === 'buy' && r.tradeId) fee.set(r.tradeId, (fee.get(r.tradeId) || 0) + (num(r.fee) || 0));
  const A = []; for (const rec of recs) { const c = byId.get(rec.tradeId); if (c) A.push({ rec, c, a: analyse(rec, c, fee.has(rec.tradeId) ? fee.get(rec.tradeId) : NaN) }); }
  const out = [`WINNER EXIT VERSUS HOLD-TO-END REPORT  (${A.length} saved markets joined to a closed Live trade)`];
  if (!A.length) { out.push('', '  none yet: needs trades saved on v335 or later, with the market ended'); return out.join('\n'); }
  out.push('');
  for (const { rec, a } of A) {
    const head = `  ${String(rec.ts).slice(0, 16)}  ${rec.side}  bought ${f(a.entryC)}c  sold ${f(a.exitC)}c  ${$(a.pnl)}  (${a.how || '?'})`;
    if (a.skip) { out.push(`${head}\n      skipped: ${a.skip}`); continue; }
    const mid = `      best bid after the sale ${fin(a.peakAfter) ? f(a.peakAfter) + 'c' : 'none recorded'}`;
    if (a.unclear) out.push(`${head}\n${mid}; not in totals: ${a.unclear}`);
    else if (a.noFee) out.push(`${head}\n${mid}; market ${a.outcome}; not in totals: no buy fee on file`);
    else out.push(`${head}\n${mid}; market ${a.outcome}; holding would have paid ${$(a.holdPnl)} (${a.diff >= 0 ? '+' : ''}${$(a.diff)} against the sale)`);
  }
  const U = A.filter(x => fin(x.a.holdPnl)), W = U.filter(x => x.a.pnl > 0.005), L = U.filter(x => x.a.pnl <= 0.005);
  out.push('', `HOLD TO THE END AGAINST THE ACTUAL EXITS  (${U.length} of ${A.length} trades are clear enough to count)`);
  const row = (l, a) => out.push(`  ${l.padEnd(18)} n ${String(a.length).padStart(2)}  actual ${$(a.reduce((s, x) => s + x.a.pnl, 0)).padStart(8)}  hold ${$(a.reduce((s, x) => s + x.a.holdPnl, 0)).padStart(8)}  holding better in ${a.filter(x => x.a.diff > 0.005).length} of ${a.length}`);
  row('all counted', U); row('winners (sold)', W); row('losers (sold)', L);
  const wo = W.filter(x => x.a.outcome === 'won'); if (W.length) out.push(`  of ${W.length} winners, the market went on to win in ${wo.length}`);
  out.push(U.length < 15 ? '  fewer than 15 counted trades: early, a lead and not a rule' : '  check on a later batch before changing any rule');
  out.push('', 'Holding to the end carries the risk the exits remove: a loser can stay a loser to zero. This report changes no rule.');
  return out.join('\n');
}
module.exports = { analyse, build };
if (require.main === module) {
  const x = process.argv.slice(2), val = k => { const i = x.indexOf(k); return i >= 0 ? x[i + 1] : null; };
  console.log(build(V.records(val('--records') || MR.FILE), readJsonl(val('--ledger') || '/var/lib/spread-guard/trades-ledger.jsonl'), { all: x.includes('--all'), since: val('--since') }));
}
