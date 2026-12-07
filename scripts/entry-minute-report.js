#!/usr/bin/env node
'use strict';
// v342. Read-only. Usage: node scripts/entry-minute-report.js [--ledger F] [--since ISO] [--all]
// Closed Live trades grouped by how many minutes into the 15-minute market the buy happened (entryMin saved with each trade), net of fees as saved in pnl.
// Shows three windows (0-5, 5-10, 10-15) and a finer 3-minute split. Windows under 20 trades and splits under 10 are marked too early or too thin.
// Trades without a saved entry minute are counted and left out. Nothing here changes a rule.
const MT = require('./move-timing');
const { readJsonl, EXCLUDED } = MT;
const fin = Number.isFinite, num = x => (x === null || x === undefined || x === '' ? NaN : Number(x));
const $ = x => fin(x) ? (x < 0 ? '-$' : '+$') + Math.abs(x).toFixed(2) : 'n/a';
const pnlOf = r => num(r.pnl ?? r.tradePnl);
function stats(rs) {
  const p = rs.map(pnlOf).filter(fin), n = p.length, w = p.filter(x => x > 0).length, tot = p.reduce((a, b) => a + b, 0);
  const ent = rs.map(r => num(r.entry) * 100).filter(fin), stops = rs.filter(r => /contract stop/i.test(r.how || '')).length;
  return { n, w, tot, avg: n ? tot / n : NaN, ent: ent.length ? ent.reduce((a, b) => a + b, 0) / ent.length : NaN, stops };
}
function row(name, rs, min) {
  const s = stats(rs);
  return `  ${name.padEnd(16)} ${String(s.n).padStart(3)} trades  ${String(s.w).padStart(2)} won (${s.n ? Math.round(s.w / s.n * 100) : 0}%)  total ${$(s.tot).padStart(8)}  avg ${$(s.avg).padStart(7)}  avg buy ${fin(s.ent) ? s.ent.toFixed(0) + 'c' : 'n/a'}  stops ${s.stops}${s.n < min ? '   (' + (min >= 20 ? 'too early' : 'too thin') + ': under ' + min + ')' : ''}`;
}
function build(ledger, o = {}) {
  let closed = ledger.filter(r => r.mode === 'live' && r.type === 'closed' && (o.all || !EXCLUDED.includes(r.ts)));
  if (o.since) closed = closed.filter(r => Date.parse(r.ts) >= Date.parse(o.since));
  const has = closed.filter(r => fin(num(r.entryMin))), missing = closed.length - has.length;
  const out = [`ENTRY MINUTE REPORT  (${closed.length} closed Live trades; ${has.length} with a saved entry minute${missing ? `, ${missing} left out` : ''}; minutes are into the 15-minute market)`];
  if (!has.length) { out.push('', '  none yet'); return out.join('\n'); }
  out.push('', 'Three windows:');
  for (const [name, lo, hi] of [['minutes 0 to 5', -Infinity, 5], ['minutes 5 to 10', 5, 10], ['minutes 10 to 15', 10, Infinity]]) out.push(row(name, has.filter(r => num(r.entryMin) >= lo && num(r.entryMin) < hi), 20));
  out.push('', 'Three-minute split:');
  for (let lo = 0; lo < 15; lo += 3) out.push(row(`minutes ${lo} to ${lo + 3}`, has.filter(r => num(r.entryMin) >= (lo === 0 ? -Infinity : lo) && num(r.entryMin) < (lo === 12 ? Infinity : lo + 3)), 10));
  const mn = has.map(r => num(r.entryMin)).sort((a, b) => a - b);
  out.push('', `Earliest buy at minute ${mn[0].toFixed(1)}, latest at minute ${mn[mn.length - 1].toFixed(1)}.`, 'Different settings over time and a few trades per group mean this is a lead, not a rule. This report changes no rule.');
  return out.join('\n');
}
module.exports = { build };
if (require.main === module) {
  const a = process.argv.slice(2), arg = k => { const i = a.indexOf(k); return i >= 0 ? a[i + 1] : undefined; };
  console.log(build(readJsonl(arg('--ledger') || '/var/lib/spread-guard/trades-ledger.jsonl'), { since: arg('--since'), all: a.includes('--all') }));
}
