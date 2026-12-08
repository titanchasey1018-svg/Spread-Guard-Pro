#!/usr/bin/env node
'use strict';
// v349. Read-only. Usage: node scripts/side-split-report.js [--ledger F] [--records F] [--since ISO] [--until ISO] [--all]
// Question: is the weakness of DOWN buys (v348) a steady pattern, or does it come from one stretch of days, hours or market direction?
// Live trades are split by side, by day and by time of day (close time, New York), and, where a saved whole-market record shows a clear result, by which way the
// market actually ended. Paper closed trades in the ledger are shown by side and profile as a cross-check; Paper uses different exit rules, so read it as a direction check only.
// Evidence rule: the market result is taken from the last recorded bid and the Kalshi gap, as in the winner-exit report; if the record ends early or the two disagree, it is marked unclear.
// The "chance by luck" figure is a rough normal approximation for two win rates; it does not account for the many ways the data was cut, so it is a guide, not proof. Nothing here changes a rule.
const MT = require('./move-timing'), V = require('../market-record-view'), MR = require('../market-recorder');
const { readJsonl, EXCLUDED } = MT;
const fin = Number.isFinite, num = x => (x === null || x === undefined || x === '' ? NaN : Number(x));
const $ = x => fin(x) ? (x < 0 ? '-$' : '+$') + Math.abs(x).toFixed(2) : 'n/a';
const pct = (k, n) => n ? Math.round(100 * k / n) + '%' : '-';
const isStop = c => /contract stop/i.test(String(c.how || ''));
const sideOf = c => c.side === 'yes' ? 'UP' : c.side === 'no' ? 'DOWN' : null;
const MIN_END_S = 850, WIN_BID = 95, LOSE_BID = 5;
// 'UP' or 'DOWN' = the side that won the market, or null when the record does not show it clearly.
function marketWinner(rec, side) {
  if (!rec || !Array.isArray(rec.rows)) return null;
  const up = side === 'UP', bi = up ? 4 : 6, last = [...rec.rows].reverse().find(r => fin(num(r[bi])) && fin(num(r[3])));
  if (!last || num(last[0]) < MIN_END_S) return null;
  const bid = num(last[bi]), gap = num(last[3]) * (up ? 1 : -1);
  if (bid >= WIN_BID && gap > 0) return side;
  if (bid <= LOSE_BID && gap < 0) return up ? 'DOWN' : 'UP';
  return null;
}
function normP(z) { // two-sided p from z, Abramowitz-Stegun erf approximation
  const x = Math.abs(z) / Math.SQRT2, t = 1 / (1 + 0.3275911 * x);
  const y = 1 - (((((1.061405429 * t - 1.453152027) * t) + 1.421413741) * t - 0.284496736) * t + 0.254829592) * t * Math.exp(-x * x);
  return 1 - y;
}
function luck(a, b) { // a, b = { n, w }
  if (a.n < 5 || b.n < 5) return null;
  const p1 = a.w / a.n, p2 = b.w / b.n, p = (a.w + b.w) / (a.n + b.n), se = Math.sqrt(p * (1 - p) * (1 / a.n + 1 / b.n));
  return se > 0 ? normP((p1 - p2) / se) : null;
}
function agg(T) { const w = T.filter(t => t.pnl > 0.005).length; return { n: T.length, w, net: T.reduce((s, t) => s + t.pnl, 0), stops: T.filter(t => isStop(t.c)).length }; }
const line = (label, a) => `  ${label.padEnd(26)} n ${String(a.n).padStart(3)}  won ${String(a.w).padStart(3)} (${pct(a.w, a.n).padStart(4)})  net ${$(a.net).padStart(8)}  per trade ${$(a.n ? a.net / a.n : NaN).padStart(7)}  stops ${a.stops}${a.n < 10 ? '  early' : ''}`;
const nyParts = ms => { const f = new Intl.DateTimeFormat('en-US', { timeZone: 'America/New_York', year: 'numeric', month: '2-digit', day: '2-digit', hour: '2-digit', hourCycle: 'h23' }).formatToParts(new Date(ms)), g = k => f.find(p => p.type === k).value; return { day: `${g('month')}-${g('day')}`, hour: Number(g('hour')) }; };
function sideRows(T) { return [['UP', T.filter(t => t.side === 'UP')], ['DOWN', T.filter(t => t.side === 'DOWN')]]; }
function build(ledger, recs, o = {}) {
  let closed = ledger.filter(r => r.type === 'closed' && (o.all || !EXCLUDED.includes(r.ts)) && fin(Date.parse(r.ts)));
  if (o.since) closed = closed.filter(r => Date.parse(r.ts) >= Date.parse(o.since));
  if (o.until) closed = closed.filter(r => Date.parse(r.ts) < Date.parse(o.until));
  const byId = new Map(recs.filter(r => r && r.type === 'marketrec').map(r => [r.tradeId, r]));
  const all = closed.map(c => ({ c, mode: c.mode, side: sideOf(c), pnl: num(c.pnl), ms: Date.parse(c.ts), profile: String(c.profile || c.entryProfile || '') })).filter(t => t.side && fin(t.pnl));
  const L = all.filter(t => t.mode === 'live'), P = all.filter(t => t.mode === 'paper');
  const out = [`SIDE SPLIT REPORT  (${L.length} closed Live trades, ${P.length} Paper${o.since ? ', since ' + o.since : ''}${o.until ? ', before ' + o.until : ''})`];
  if (!L.length && !P.length) { out.push('', '  none yet'); return out.join('\n'); }
  const lk = (T) => { const [u, d] = sideRows(T).map(x => agg(x[1])), p = luck(u, d); return p == null ? '' : `  UP ${pct(u.w, u.n)} against DOWN ${pct(d.w, d.n)}: roughly ${Math.round(p * 100)} in 100 by luck alone (rough guide)`; };
  out.push('', 'LIVE BY SIDE'); for (const [l, T] of sideRows(L)) if (T.length) out.push(line(l, agg(T))); const lt = lk(L); if (lt) out.push(lt);
  const days = [...new Set(L.map(t => nyParts(t.ms).day))].sort();
  out.push('', 'LIVE BY DAY OF CLOSE (New York)');
  for (const d of days) for (const [s, T] of sideRows(L.filter(t => nyParts(t.ms).day === d))) if (T.length) out.push(line(`${d} ${s}`, agg(T)));
  const blocks = [['00 to 06 NY', 0, 6], ['06 to 12 NY', 6, 12], ['12 to 18 NY', 12, 18], ['18 to 24 NY', 18, 24]];
  out.push('', 'LIVE BY TIME OF DAY OF CLOSE (New York)');
  for (const [b, lo, hi] of blocks) for (const [s, T] of sideRows(L.filter(t => { const h = nyParts(t.ms).hour; return h >= lo && h < hi; }))) if (T.length) out.push(line(`${b} ${s}`, agg(T)));
  const half = Math.floor(L.length / 2), sorted = [...L].sort((a, b) => a.ms - b.ms);
  out.push('', 'LIVE FIRST HALF AGAINST SECOND HALF (by close time)');
  for (const [l, T] of [['first half', sorted.slice(0, half)], ['second half', sorted.slice(half)]]) for (const [s, X] of sideRows(T)) if (X.length) out.push(line(`${l} ${s}`, agg(X)));
  // market direction
  const M = L.map(t => ({ ...t, win: marketWinner(byId.get(t.c.tradeId), t.side) })), clear = M.filter(t => t.win);
  out.push('', `MARKET DIRECTION  (${clear.length} of ${L.length} Live trades have a saved market with a clear result)`);
  if (clear.length) {
    const upMk = clear.filter(t => t.win === 'UP').length;
    out.push(`  markets that ended UP ${upMk}, ended DOWN ${clear.length - upMk} (${pct(upMk, clear.length)} up)`);
    for (const s of ['UP', 'DOWN']) for (const w of ['UP', 'DOWN']) { const T = clear.filter(t => t.side === s && t.win === w); if (T.length) out.push(line(`bought ${s}, market ended ${w}`, agg(T))); }
    out.push('  A buy on the side that then won the market is not always a winning trade (stops and early exits), and a buy against it is not always a loss.');
  }
  const ps = [...new Set(P.map(t => t.profile))];
  out.push('', 'PAPER BY SIDE (ledger closed rows; different exit rules from Live, a direction check only)');
  if (!P.length) out.push('  none in the ledger');
  else {
    for (const [l, T] of sideRows(P)) if (T.length) out.push(line(l, agg(T))); const pt = lk(P); if (pt) out.push(pt);
    if (ps.length > 1) for (const pr of ps) for (const [s, T] of sideRows(P.filter(t => t.profile === pr))) if (T.length) out.push(line(`${(pr || 'no profile').slice(0, 16)} ${s}`.slice(0, 26), agg(T)));
  }
  out.push('', L.length < 40 ? 'Under 40 Live trades: a lead, not a rule.' : 'A side gap that shows in both halves, most days and the Paper check is worth a single test; a gap in only one stretch is not.');
  out.push('This report changes no rule and does not say why one side is weaker.');
  return out.join('\n');
}
module.exports = { build, marketWinner, luck, agg };
if (require.main === module) {
  const a = process.argv.slice(2), arg = k => { const i = a.indexOf(k); return i >= 0 ? a[i + 1] : undefined; };
  console.log(build(readJsonl(arg('--ledger') || '/var/lib/spread-guard/trades-ledger.jsonl'), V.records(arg('--records') || MR.FILE), { since: arg('--since'), until: arg('--until'), all: a.includes('--all') }));
}
