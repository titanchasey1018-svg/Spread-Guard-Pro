#!/usr/bin/env node
'use strict';
// v343. Read-only. Usage: node scripts/stop-spread-report.js [--ledger F] [--records F] [--since ISO] [--all] [--stop 10]
// Question: do contract stops come from buys where the real bid was already well under the price paid? The stop sells when the real bid falls to (price paid - stop size),
// so a buy made with the bid 5c under the ask leaves only 5c of room. For each closed Live trade this shows two numbers recorded at the buy:
//   - bid gap: price paid minus the real bid of the bought side in the saved market record, nearest second to the buy (v335 or later)
//   - Kalshi spread: 100 - upBid - downBid saved with the trade as entryVol.impliedSpreadC (v334 or later)
// Splits are at the middle value of the data, not at a guessed number. A trade with no value is counted and left out. Nothing here changes a rule.
const MT = require('./move-timing'), V = require('../market-record-view'), MR = require('../market-recorder');
const { readJsonl, EXCLUDED, med } = MT;
const fin = Number.isFinite, num = x => (x === null || x === undefined || x === '' ? NaN : Number(x));
const $ = x => fin(x) ? (x < 0 ? '-$' : '+$') + Math.abs(x).toFixed(2) : 'n/a';
const c1 = x => fin(x) ? (Math.round(x * 10) / 10).toString() : 'n/a';
const pnlOf = r => num(r.pnl ?? r.tradePnl);
function bidGap(rec, c) {
  if (!rec || !Array.isArray(rec.rows) || !fin(num(rec.buyAtS))) return NaN;
  const col = rec.side === 'DOWN' ? 6 : 4, near = rec.rows.filter(r => fin(num(r[0])) && fin(num(r[col])) && Math.abs(num(r[0]) - num(rec.buyAtS)) <= 3);
  if (!near.length) return NaN;
  const row = near.reduce((a, b) => Math.abs(num(b[0]) - num(rec.buyAtS)) < Math.abs(num(a[0]) - num(rec.buyAtS)) ? b : a);
  return num(c.entry) * 100 - num(row[col]);
}
function prep(ledger, recs, o) {
  let closed = ledger.filter(r => r.mode === 'live' && r.type === 'closed' && (o.all || !EXCLUDED.includes(r.ts)));
  if (o.since) closed = closed.filter(r => Date.parse(r.ts) >= Date.parse(o.since));
  const byId = new Map(recs.filter(r => r && r.type === 'marketrec').map(r => [r.tradeId, r]));
  return closed.map(c => ({ c, pnl: pnlOf(c), stop: /contract stop/i.test(c.how || ''), hold: num(c.holdSeconds), gap: bidGap(byId.get(c.tradeId), c), spread: num(c.entryVol?.impliedSpreadC) }));
}
function split(T, key, label, size) {
  const A = T.filter(t => fin(t[key])), out = [`  ${A.length} of ${T.length} trades have ${label}`];
  if (A.length < 6) { out.push('  too few to split; need at least 6, and 15 to 20 for a lead'); return out; }
  const m = med(A.map(t => t[key])), lo = A.filter(t => t[key] <= m), hi = A.filter(t => t[key] > m);
  out.push(`  middle value ${c1(m)}c (room left before the ${size}c stop is about ${c1(size - m)}c at that gap)`);
  for (const [l, a] of [[`at or below ${c1(m)}c`, lo], [`above ${c1(m)}c`, hi]]) {
    const st = a.filter(t => t.stop).length, tot = a.reduce((s, t) => s + (fin(t.pnl) ? t.pnl : 0), 0), w = a.filter(t => t.pnl > 0.005).length;
    out.push(`  ${l.padEnd(18)} n ${String(a.length).padStart(3)}  stops ${String(st).padStart(2)} (${a.length ? Math.round(st / a.length * 100) : 0}%)  won ${String(w).padStart(2)}  net ${$(tot).padStart(8)}  avg ${$(a.length ? tot / a.length : NaN)}`);
  }
  out.push(A.length < 15 ? '  early: a lead, not a rule' : '  check on a later batch before using it');
  return out;
}
function build(ledger, recs, o = {}) {
  const size = fin(o.stop) ? o.stop : 10, T = prep(ledger, recs, o), S = T.filter(t => t.stop);
  const out = [`STOP BY ENTRY SPREAD REPORT  (${T.length} closed Live trades, ${S.length} contract stops, stop size ${size}c)`];
  if (!T.length) { out.push('', '  none yet'); return out.join('\n'); }
  out.push('', 'BID GAP AT THE BUY (price paid minus the real bid, saved market record):', ...split(T, 'gap', 'a bid gap', size));
  out.push('', 'KALSHI SPREAD AT THE BUY (saved with the trade):', ...split(T, 'spread', 'a saved spread', size));
  out.push('', 'EVERY CONTRACT STOP:');
  for (const t of S) out.push(`  ${String(t.c.ts).slice(0, 16)}  ${t.c.side}  bought ${Math.round(num(t.c.entry) * 100)}c  sold ${Math.round(num(t.c.exit) * 100)}c  ${$(t.pnl)}  held ${fin(t.hold) ? t.hold + 's' : 'n/a'}  bid gap ${c1(t.gap)}c  spread ${c1(t.spread)}c`);
  if (!S.length) out.push('  none');
  const q = S.filter(t => fin(t.hold) && t.hold <= 10), g = q.map(t => t.gap).filter(fin), gAll = S.filter(t => !(fin(t.hold) && t.hold <= 10)).map(t => t.gap).filter(fin);
  out.push('', `Stops within 10 seconds of the buy: ${q.length} of ${S.length}; their middle bid gap ${g.length ? c1(med(g)) + 'c' : 'n/a'} against ${gAll.length ? c1(med(gAll)) + 'c' : 'n/a'} for the slower stops.`,
    'Groups are small and settings changed over time, so this is a lead, not a rule. This report changes no rule.');
  return out.join('\n');
}
module.exports = { build, bidGap };
if (require.main === module) {
  const a = process.argv.slice(2), arg = k => { const i = a.indexOf(k); return i >= 0 ? a[i + 1] : undefined; };
  console.log(build(readJsonl(arg('--ledger') || '/var/lib/spread-guard/trades-ledger.jsonl'), V.records(arg('--records') || MR.FILE), { since: arg('--since'), all: a.includes('--all'), stop: Number(arg('--stop')) || 10 }));
}
