'use strict';
// v315. Read-only. Used by full-report.js (--moves) or alone:
//   node scripts/move-timing.js [--ledger FILE] [--paths FILE] [--book FILE] [--since ISO]
// For each closed Live trade: how far and how soon the held contract's bid moved for and against you after the buy,
// whether a dip from a peak followed and when, and how all that relates to the BTC spot gap at entry.
// Uses the real bid path (v311) when the trade has one, otherwise the recorded shown bid path. Only the time the trade was open is seen.
const fs = require('node:fs');
const readJsonl = f => { try { return fs.readFileSync(f, 'utf8').split('\n').filter(Boolean).map(l => { try { return JSON.parse(l); } catch { return null; } }).filter(Boolean); } catch { return []; } };
const EXCLUDED = ['2026-12-05T08:00:30.250Z'];
const med = a => { if (!a.length) return null; const s = [...a].sort((x, y) => x - y), m = s.length >> 1; return s.length % 2 ? s[m] : (s[m - 1] + s[m]) / 2; };
const avg = a => a.length ? a.reduce((x, y) => x + y, 0) / a.length : null;
const f = (x, d = 1) => x == null ? '-' : (Math.round(x * 10 ** d) / 10 ** d).toString();
const pct = (k, n) => n ? Math.round(100 * k / n) + '%' : '-';

// Series of [seconds since buy, bid cents] for one trade.
function seriesFor(c, paths, books) {
  const bk = books.filter(r => r.type === 'bookpath' && r.tradeId === c.tradeId && Number.isFinite(r.realBid)).sort((a, z) => a.t - z.t);
  const p = paths.find(r => r.type === 'path' && r.tradeId === c.tradeId);
  if (bk.length >= 5) return { src: 'real', s: bk.map(r => [r.t, r.realBid]), spot0: p && Array.isArray(p.path) && p.path.length ? p.path[0][3] : null };
  if (p && Array.isArray(p.path) && p.path.length) return { src: 'shown', s: p.path.map(x => [x[0], x[1]]), spot0: p.path[0][3] };
  return null;
}
function analyse(c, paths, books, dipSize = 4) {
  const sr = seriesFor(c, paths, books); if (!sr || !sr.s.length) return null;
  const entry = Number(c.entry) * 100, s = sr.s.filter(x => Number.isFinite(x[0]) && Number.isFinite(x[1]));
  if (!s.length || !Number.isFinite(entry)) return null;
  const rel = s.map(([t, b]) => [t, b - entry]);
  let mfe = -Infinity, tMfe = 0, mae = Infinity, tMae = 0; const first = {};
  for (const [t, d] of rel) {
    if (d > mfe) { mfe = d; tMfe = t; } if (d < mae) { mae = d; tMae = t; }
    for (const k of [5, 10]) { if (first['+' + k] == null && d >= k) first['+' + k] = t; if (first['-' + k] == null && d <= -k) first['-' + k] = t; }
  }
  // first dip of dipSize cents or more below the running peak, once the peak was above the entry
  let peak = -Infinity, tPeak = 0, dip = null;
  for (const [t, b] of s) { if (b > peak) { peak = b; tPeak = t; } if (!dip && peak > entry && peak - b >= dipSize) dip = { t, peak, tPeak, bid: b, size: peak - b }; }
  const gap = sr.spot0 != null ? sr.spot0 : null, side = c.side === 'yes' ? 'UP' : 'DOWN';
  const favGap = gap == null ? null : side === 'UP' ? gap : -gap;
  return { side, src: sr.src, pnl: Number(c.pnl) || 0, entry, mfe, tMfe, mae, tMae, first, dip, favGap, peakBid: peak, n: s.length };
}
function cohort(label, a) {
  const n = a.length, early = n < 15 ? '  (n under 15: early)' : '';
  const out = [`${label}: ${n} trades${early}`]; if (!n) return out;
  const wins = a.filter(x => x.pnl > 0.005).length, tm = k => med(a.filter(x => x.first[k] != null).map(x => x.first[k]));
  out.push(`  wins ${wins}/${n}; best move for you: median +${f(med(a.map(x => x.mfe)))}c at ${f(med(a.map(x => x.tMfe)), 0)}s; worst move against: median ${f(med(a.map(x => x.mae)))}c at ${f(med(a.map(x => x.tMae)), 0)}s`);
  for (const k of ['+5', '+10', '-5', '-10']) {
    const hit = a.filter(x => x.first[k] != null).length;
    out.push(`  reached ${k}c: ${hit}/${n} (${pct(hit, n)}), median at ${f(tm(k), 0)}s; by 30s ${pct(a.filter(x => x.first[k] != null && x.first[k] <= 30).length, n)}, by 60s ${pct(a.filter(x => x.first[k] != null && x.first[k] <= 60).length, n)}, by 120s ${pct(a.filter(x => x.first[k] != null && x.first[k] <= 120).length, n)}`);
  }
  const d = a.filter(x => x.dip);
  out.push(`  dip of 4c+ from a peak: ${d.length}/${n} (${pct(d.length, n)})${d.length ? `, median at ${f(med(d.map(x => x.dip.t)), 0)}s, peak then ${f(med(d.map(x => x.dip.peak)))}c, bid at dip ${f(med(d.map(x => x.dip.bid)))}c` : ''}`);
  const hi = a.filter(x => x.peakBid >= 90);
  if (hi.length) out.push(`  peak bid reached 90c or more: ${hi.length}/${n}; of those, ${hi.filter(x => x.dip).length} then dipped 4c+ (pnl ${f(avg(hi.map(x => x.pnl)), 2)} average)`);
  return out;
}
function build(ledger, paths, books, opts = {}) {
  let closed = ledger.filter(r => r.mode === 'live' && r.type === 'closed' && (opts.all || !EXCLUDED.includes(r.ts)));
  if (opts.since) closed = closed.filter(r => Date.parse(r.ts) >= Date.parse(opts.since));
  const rows = closed.map(c => analyse(c, paths, books)).filter(Boolean);
  const out = [`MOVE TIMING  (${rows.length} of ${closed.length} trades have a recorded path; moves after the exit are not seen; real = real bid, shown = market snapshot bid)`];
  out.push(`path source: real ${rows.filter(x => x.src === 'real').length}, shown ${rows.filter(x => x.src === 'shown').length}`);
  for (const sd of ['UP', 'DOWN']) out.push(...cohort(sd, rows.filter(x => x.side === sd)));
  out.push('BY BTC GAP AT ENTRY (in your favor = spot on your side of the target; needs the recorded spot from the trade path)');
  const g = rows.filter(x => x.favGap != null);
  const B = [['against you (below 0)', x => x.favGap < 0], ['0 to $50 in favor', x => x.favGap >= 0 && x.favGap < 50], ['$50 to $100 in favor', x => x.favGap >= 50 && x.favGap < 100], ['$100 or more in favor', x => x.favGap >= 100]];
  for (const [l, fn] of B) { const a = g.filter(fn); out.push(`  ${l.padEnd(24)} n ${String(a.length).padStart(2)}  wins ${a.filter(x => x.pnl > 0.005).length}  avg best move +${f(avg(a.map(x => x.mfe)))}c  avg worst move ${f(avg(a.map(x => x.mae)))}c  avg pnl $${f(avg(a.map(x => x.pnl)), 2)}`); }
  if (!rows.length) out.push('no recorded paths yet');
  return out.join('\n');
}
module.exports = { build, analyse, seriesFor, readJsonl, EXCLUDED, med, avg, f, pct };
if (require.main === module) {
  const a = process.argv.slice(2), val = k => { const i = a.indexOf(k); return i >= 0 ? a[i + 1] : null; };
  console.log(build(readJsonl(val('--ledger') || '/var/lib/spread-guard/trades-ledger.jsonl'), readJsonl(val('--paths') || '/var/lib/spread-guard/trade-paths.jsonl'), readJsonl(val('--book') || '/var/lib/spread-guard/book-paths.jsonl'), { all: a.includes('--all'), since: val('--since') }));
}
