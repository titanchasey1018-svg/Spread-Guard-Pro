#!/usr/bin/env node
'use strict';
// v340. Read-only. Usage: node scripts/streak-report.js [--ledger F] [--records F] [--since ISO] [--all]
// Part 1: for each closed Live trade, what came just before it (wins or losses in a row, wins in the last 5, the day's result so far, New York date),
//         then how trades did after each kind of run. Streaks happen by chance in short samples, so groups under 20 trades are marked too early.
// Part 2: every contract-stop exit with what the market did afterwards (only when the market was seen to the end), to count stops that were followed by a win.
// Nothing here changes a rule.
const MT = require('./move-timing'), V = require('../market-record-view'), MR = require('../market-recorder'), WER = require('./winner-exit-report');
const { readJsonl, EXCLUDED } = MT;
const fin = Number.isFinite, num = x => (x === null || x === undefined || x === '' ? NaN : Number(x));
const MIN = 20, $ = x => fin(x) ? (x < 0 ? '-$' : '+$') + Math.abs(x).toFixed(2) : 'n/a';
const nyDay = ts => new Date(ts).toLocaleDateString('en-CA', { timeZone: 'America/New_York' });
const pnlOf = r => num(r.pnl ?? r.tradePnl);
function context(trades) {
  const out = []; let streak = 0, day = null, dayPnl = 0; const last = [];
  for (const t of trades) {
    const d = nyDay(t.ts); if (d !== day) { day = d; dayPnl = 0; }
    out.push({ t, streak, last5Wins: last.slice(-5).filter(x => x > 0).length, last5N: Math.min(5, last.length), dayPnlBefore: dayPnl });
    const p = pnlOf(t); if (!fin(p)) continue;
    const s = p > 0 ? 1 : -1; streak = streak !== 0 && Math.sign(streak) === s ? streak + s : s;
    last.push(p); dayPnl += p;
  }
  return out;
}
function kind(c) { return c.streak >= 2 ? 'after 2+ wins in a row' : c.streak <= -2 ? 'after 2+ losses in a row' : c.streak === 1 ? 'after 1 win' : c.streak === -1 ? 'after 1 loss' : 'first trade'; }
function line(name, rs) {
  const p = rs.map(c => pnlOf(c.t)).filter(fin), n = p.length, w = p.filter(x => x > 0).length, tot = p.reduce((a, b) => a + b, 0);
  return `  ${name.padEnd(28)} ${String(n).padStart(3)} trades  ${w} won  total ${$(tot)}  avg ${n ? $(tot / n) : 'n/a'}${n < MIN ? '   (too early: under ' + MIN + ')' : ''}`;
}
function build(ledger, recs, o = {}) {
  let closed = ledger.filter(r => r.mode === 'live' && r.type === 'closed' && (o.all || !EXCLUDED.includes(r.ts)));
  if (o.since) closed = closed.filter(r => Date.parse(r.ts) >= Date.parse(o.since));
  closed.sort((a, b) => Date.parse(a.ts) - Date.parse(b.ts));
  const out = [`STREAK AND STOP-OUTCOME REPORT  (${closed.length} closed Live trades)`];
  if (!closed.length) { out.push('', '  none yet'); return out.join('\n'); }
  const C = context(closed);
  out.push('', 'How trades did after each kind of run (a streak is the run just before the trade):');
  const g = new Map(); for (const c of C) { const k = kind(c); if (!g.has(k)) g.set(k, []); g.get(k).push(c); }
  for (const k of ['after 2+ wins in a row', 'after 1 win', 'after 1 loss', 'after 2+ losses in a row', 'first trade']) if (g.has(k)) out.push(line(k, g.get(k)));
  out.push('', 'By wins in the previous 5 trades (only trades with 5 before them):');
  const f5 = C.filter(c => c.last5N === 5);
  for (const [name, test] of [['4 or 5 wins of last 5', c => c.last5Wins >= 4], ['2 or 3 wins of last 5', c => c.last5Wins === 2 || c.last5Wins === 3], ['0 or 1 wins of last 5', c => c.last5Wins <= 1]]) { const rs = f5.filter(test); if (rs.length) out.push(line(name, rs)); }
  out.push('', 'By the day result so far (New York date) before the trade:');
  for (const [name, test] of [['day was up', c => c.dayPnlBefore > 0.005], ['day was flat (first trade)', c => Math.abs(c.dayPnlBefore) <= 0.005], ['day was down', c => c.dayPnlBefore < -0.005]]) { const rs = C.filter(test); if (rs.length) out.push(line(name, rs)); }
  const fee = new Map(); for (const r of ledger) if (r.type === 'buy' && r.tradeId) fee.set(r.tradeId, (fee.get(r.tradeId) || 0) + (num(r.fee) || 0));
  const byId = new Map(recs.filter(r => r && r.type === 'marketrec').map(r => [r.tradeId, r]));
  const stops = closed.filter(c => /contract stop/i.test(c.how || ''));
  out.push('', `CONTRACT-STOP EXITS AND WHAT THE MARKET DID  (${stops.length} stops)`);
  let known = 0, won = 0, holdSum = 0, actSum = 0;
  for (const c of stops) {
    const rec = byId.get(c.tradeId); const head = `  ${String(c.ts).slice(0, 16)}  ${c.side}  bought ${(num(c.entry) * 100).toFixed(0)}c  sold ${(num(c.exit) * 100).toFixed(0)}c  ${$(pnlOf(c))}`;
    if (!rec) { out.push(head + '   no market record'); continue; }
    const a = WER.analyse(rec, c, fee.has(c.tradeId) ? fee.get(c.tradeId) : NaN);
    if (!a.outcome) { out.push(head + `   outcome not clear (${a.unclear || a.skip || 'n/a'})`); continue; }
    out.push(head + `   market ${a.outcome}` + (fin(a.holdPnl) ? `; holding would have paid ${$(a.holdPnl)}` : ''));
    if (fin(a.holdPnl)) { known++; if (a.outcome === 'won') won++; holdSum += a.holdPnl; actSum += pnlOf(c); }
  }
  out.push(known ? `  stops with a clear result: ${known}; market went on to win in ${won}; actual ${$(actSum)} against holding ${$(holdSum)}${known < 15 ? '   (early: a lead and not a rule)' : ''}` : '  no clear stop results yet');
  out.push('', 'Holding to the end carries the risk the stop removes: a stop that fell further would have lost the full price. This report changes no rule.');
  return out.join('\n');
}
module.exports = { build, context };
if (require.main === module) {
  const a = process.argv.slice(2), arg = k => { const i = a.indexOf(k); return i >= 0 ? a[i + 1] : undefined; };
  console.log(build(readJsonl(arg('--ledger') || '/var/lib/spread-guard/trades-ledger.jsonl'), V.records(arg('--records') || MR.FILE), { since: arg('--since'), all: a.includes('--all') }));
}
