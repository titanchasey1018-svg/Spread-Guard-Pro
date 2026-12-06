#!/usr/bin/env node
'use strict';
// v333. Read-only. Usage: node scripts/stop-batch-report.js --since ISO [--stop 10] [--ledger F] [--paths F] [--book F]
// Judges the contract-stop test. --since is the time you pressed Start with the stop on. Trades from then on are compared with the Live trades before it.
// Question answered: did the stop make losses smaller without cutting winners? Nothing is guessed: a trade without a recorded path is counted in the money
// totals but cannot be checked for dips. Only the time a trade was open is recorded. Nothing here changes a bot rule or writes a file.
const MT = require('./move-timing');
const LA = require('./loss-anatomy');
const { readJsonl, EXCLUDED, med, avg, f, pct } = MT;
const $ = x => (x < 0 ? '-$' : '$') + Math.abs(x).toFixed(2);
const win = t => t.pnl > 0.005;
function closedTrades(ledger, opts) {
  return ledger.filter(r => r.mode === 'live' && r.type === 'closed' && (opts.all || !EXCLUDED.includes(r.ts)) && Number.isFinite(Date.parse(r.ts)))
    .map(c => ({ c, pnl: Number(c.pnl) || 0, how: String(c.how || 'unknown'), ts: Date.parse(c.ts) }));
}
function stats(T) {
  const W = T.filter(win), L = T.filter(t => !win(t)), net = T.reduce((a, t) => a + t.pnl, 0);
  return { n: T.length, w: W.length, net, perTrade: T.length ? net / T.length : null, avgWin: W.length ? avg(W.map(t => t.pnl)) : null, avgLoss: L.length ? avg(L.map(t => t.pnl)) : null,
    worst: L.length ? Math.min(...L.map(t => t.pnl)) : null, lossTotal: L.reduce((a, t) => a + t.pnl, 0) };
}
const line = (l, s) => `  ${l.padEnd(8)} trades ${String(s.n).padStart(3)}  wins ${String(s.w).padStart(3)} (${pct(s.w, s.n).padStart(4)})  net ${$(s.net).padStart(8)}  per trade ${s.perTrade == null ? '-' : $(s.perTrade)}  avg win ${s.avgWin == null ? '-' : $(s.avgWin)}  avg loss ${s.avgLoss == null ? '-' : $(s.avgLoss)}  worst ${s.worst == null ? '-' : $(s.worst)}`;
// seconds a series stays at or below the limit once it first touches it (to the next sample at or above it, or the last sample)
function belowSeconds(s, lim) { const i = s.findIndex(x => x[1] <= lim); if (i < 0) return null; let j = i; while (j < s.length && s[j][1] <= lim) j++; return (j < s.length ? s[j][0] : s[s.length - 1][0]) - s[i][0]; }
function build(ledger, paths, books, opts = {}) {
  const stop = opts.stop || 10, since = Date.parse(opts.since);
  if (!Number.isFinite(since)) return 'Give the time you pressed Start with the stop on, for example: --since 2026-12-06T14:00:00Z';
  const all = closedTrades(ledger, opts), A = all.filter(t => t.ts >= since), B = all.filter(t => t.ts < since);
  const out = [`CONTRACT-STOP BATCH REPORT  (stop ${stop}c, trades since ${new Date(since).toISOString()})`, '', 'BEFORE AND AFTER'];
  out.push(line('before', stats(B)), line('since', stats(A)));
  out.push('', 'EXITS SINCE THE START');
  const by = {}; for (const t of A) (by[t.how] = by[t.how] || []).push(t);
  for (const [h, a] of Object.entries(by).sort((x, y) => y[1].length - x[1].length)) out.push(`  ${h.padEnd(26)} n ${String(a.length).padStart(2)}  net ${$(a.reduce((x, t) => x + t.pnl, 0)).padStart(8)}  avg ${$(avg(a.map(t => t.pnl)))}`);
  const S = A.filter(t => /contract stop/i.test(t.how));
  out.push('', `CONTRACT-STOP EXITS  (${S.length})`);
  for (const t of S) out.push(`  ${t.c.ts.slice(0, 16)}  ${t.c.side === 'yes' ? 'UP' : 'DOWN'}  bought ${f(Number(t.c.entry) * 100)}c  sold ${f(Number(t.c.exit) * 100)}c  pnl ${$(t.pnl)}  held ${f(Number(t.c.holdSeconds))}s`);
  const P = LA.prepare(ledger, paths, books, { since: opts.since, all: opts.all }), lim = t => t.entry - stop;
  const W = P.filter(t => t.win), touched = W.filter(t => t.s.some(x => x[1] <= lim(t)));
  out.push('', `WINNERS THE STOP MIGHT HAVE CUT  (${W.length} winners since the start with a recorded path)`);
  out.push(`  ${touched.length} winner(s) dipped to ${stop}c or more below the buy price at some moment`);
  for (const t of touched) { const sec = belowSeconds(t.s, lim(t)); out.push(`  ${t.c.ts.slice(0, 16)}  pnl ${$(t.pnl)}  stayed at or below the stop line about ${f(sec)}s (the stop needs 1.0s)${t.src === 'shown' ? '  [shown bid, can lag]' : ''}`); }
  const nPath = P.length;
  out.push('', `COVERAGE: ${nPath} of ${A.length} trades since the start have a recorded path (the rest cannot be checked for dips; held to expiry has none).`);
  const sa = stats(A), sb = stats(B), n = A.length;
  out.push('', 'READ');
  if (n < 10) out.push(`  ${n} trades since the start: too early. Wait for 10 to 15 before judging.`);
  else {
    if (sa.avgLoss != null && sb.avgLoss != null) out.push(`  average loss ${$(sb.avgLoss)} before, ${$(sa.avgLoss)} since: ${sa.avgLoss > sb.avgLoss ? 'losses are smaller' : 'losses are not smaller'}`);
    if (sa.n && sb.n) out.push(`  win rate ${pct(sb.w, sb.n)} before, ${pct(sa.w, sa.n)} since; net per trade ${$(sb.perTrade)} before, ${$(sa.perTrade)} since`);
    out.push(`  contract stop fired on ${S.length} of ${n}; ${touched.length} winner(s) touched the stop line`);
    out.push('  If losses did not shrink or winners were cut, the entry is the next thing to examine, not the stop size.');
  }
  out.push('  This report changes no rule.');
  return out.join('\n');
}
module.exports = { build, stats, belowSeconds, closedTrades };
if (require.main === module) {
  const x = process.argv.slice(2), val = k => { const i = x.indexOf(k); return i >= 0 ? x[i + 1] : null; };
  console.log(build(readJsonl(val('--ledger') || '/var/lib/spread-guard/trades-ledger.jsonl'), readJsonl(val('--paths') || '/var/lib/spread-guard/trade-paths.jsonl'), readJsonl(val('--book') || '/var/lib/spread-guard/book-paths.jsonl'),
    { since: val('--since'), stop: Number(val('--stop')) || 10, all: x.includes('--all') }));
}
