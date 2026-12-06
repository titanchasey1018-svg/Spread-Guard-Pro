#!/usr/bin/env node
'use strict';
// v338. Read-only. Usage: node scripts/nobuy-report.js [--file F] [--ceiling 69] [--since ISO]
// Looks at markets the bot was running in but did not buy (thin copy, one row about every 5 s). For each, the outcome is inferred only when the market was seen to the end:
// last bid of a side >= 95 and the Kalshi gap on that side positive means that side won (mirror for <= 5). Anything else is counted as unclear and left out.
// Counts how often the winning side was offered at or under the ask ceiling at some sampled moment. Before fees and with no claim that the bot would have filled or exited well.
// The bot does not record why it skipped, so no skip reason is shown.
const MT = require('./move-timing'), MR = require('../market-recorder');
const { readJsonl, f } = MT;
const fin = Number.isFinite, num = x => (x === null || x === undefined || x === '' ? NaN : Number(x));
const MIN_END_S = 850;
function outcome(rows) {
  const last = [...rows].reverse().find(r => fin(num(r[3])) && (fin(num(r[4])) || fin(num(r[6]))));
  if (!last || last[0] < MIN_END_S) return null;
  if (num(last[4]) >= 95 && num(last[3]) > 0) return 'UP';
  if (num(last[6]) >= 95 && num(last[3]) < 0) return 'DOWN';
  return null;
}
function analyse(rec, ceiling) {
  const rows = Array.isArray(rec.rows) ? rec.rows : [], w = outcome(rows);
  if (!w) return { unclear: true };
  const ai = w === 'UP' ? 5 : 7, asks = rows.map(r => num(r[ai])).filter(fin), low = asks.length ? Math.min(...asks) : NaN;
  const first = rows.find(r => fin(num(r[ai])) && num(r[ai]) <= ceiling);
  return { winner: w, low, offered: fin(low) && low <= ceiling, firstAtS: first ? first[0] : NaN, partial: !!rec.partialStart };
}
function build(recs, o = {}) {
  const ceiling = fin(o.ceiling) ? o.ceiling : 69, R = recs.filter(r => r && r.type === 'nobuyrec' && (!o.since || r.ts >= o.since));
  const out = [`NO-BUY MARKETS  (${R.length} saved, bot was running, no buy; ask ceiling ${ceiling}c; gross, before fees)`];
  if (!R.length) { out.push('  nothing recorded yet: run on v338 or later'); return out.join('\n'); }
  const A = R.map(r => analyse(r, ceiling)), clear = A.filter(a => !a.unclear);
  out.push(`  outcome clear in ${clear.length} of ${R.length}; unclear or cut short: ${R.length - clear.length} (left out below)`);
  if (clear.length) {
    const off = clear.filter(a => a.offered), full = clear.filter(a => !a.partial);
    out.push(`  winning side was offered at or under ${ceiling}c at some sampled moment: ${off.length} of ${clear.length}`);
    const t = off.map(a => a.firstAtS).filter(fin), lows = clear.map(a => a.low).filter(fin);
    out.push(`  first such moment (seconds into the market): median ${f(MT.med(t))}; lowest winning-side ask seen: median ${f(MT.med(lows))}c`);
    out.push(`  UP won ${clear.filter(a => a.winner === 'UP').length}, DOWN won ${clear.filter(a => a.winner === 'DOWN').length}; started partway: ${clear.length - full.length}`);
  }
  out.push('  Reading it: a high share means skipped markets often paid for the winning side, but it says nothing about what the entry rules could have known at the time. Judge it only against what the bot bought in the same period.');
  return out.join('\n');
}
module.exports = { build, outcome, analyse };
if (require.main === module) {
  const x = process.argv.slice(2), val = k => { const i = x.indexOf(k); return i >= 0 ? x[i + 1] : null; };
  console.log(build(readJsonl(val('--file') || MR.NOBUY_FILE), { ceiling: val('--ceiling') ? Number(val('--ceiling')) : 69, since: val('--since') }));
}
