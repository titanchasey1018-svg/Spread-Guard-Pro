'use strict';
// v316. Read-only. Tests the idea that the "All vs target" gap (all exchanges minus the Kalshi target, dollars) predicts direction:
// above +LEVEL the price keeps moving up, at or below +LEVEL it trends down.
//   node scripts/all-vs-target.js [--test-a] [--test-b] [--level 25] [--since ISO] [--ledger F] [--paths F] [--book F]
// Test A groups trades by the gap at entry. Test B looks at every moment the gap crosses LEVEL inside a trade and what the held contract's bid did next.
// Paths exist only while a trade was open, so skipped markets are not seen. Nothing here changes a bot rule.
const MT = require('./move-timing');
const { readJsonl, EXCLUDED, med, avg, f, pct } = MT;
const HORIZONS = [30, 60], COOLDOWN = 10;
const side = c => c.side === 'yes' ? 'UP' : 'DOWN';
const sig = x => x.map(Number).every(Number.isFinite);
function pathOf(c, paths) { const p = paths.find(r => r.type === 'path' && r.tradeId === c.tradeId); return p && Array.isArray(p.path) ? p.path : []; }
// [t, all vs target, Coinbase Now vs target] per recorded sample, nulls dropped
function gapSeries(path) { return path.filter(x => x[7] != null && Number.isFinite(Number(x[7]))).map(x => ({ t: Number(x[0]), all: Number(x[7]), now: x[3] == null ? null : Number(x[3]) })); }
function bidAt(series, t) { let v = null; for (const [ts, b] of series) { if (ts <= t) v = b; else break; } return v; }
function bidSeries(c, paths, books) { const s = MT.seriesFor(c, paths, books); return s ? s.s.filter(x => sig(x)).sort((a, z) => a[0] - z[0]) : []; }

const BUCKETS = (L) => [['against you (below 0)', x => x < 0], [`0 to ${L} in favor`, x => x >= 0 && x <= L], [`${L} to ${2 * L} in favor`, x => x > L && x <= 2 * L], [`over ${2 * L} in favor`, x => x > 2 * L]];
function testA(trades, L) {
  const out = [`TEST A: gap at entry (All vs target, on the side of your contract; level ${L})`];
  const rows = trades.filter(t => t.gap0 != null);
  out.push(`  ${rows.length} of ${trades.length} trades have a recorded All vs target at entry`);
  for (const [l, fn] of BUCKETS(L)) {
    const a = rows.filter(t => fn(t.fav0)), n = a.length, w = a.filter(t => t.pnl > 0.005).length;
    out.push(`  ${l.padEnd(26)} n ${String(n).padStart(2)}  wins ${String(w).padStart(2)} (${pct(w, n).padStart(4)})  net $${f(a.reduce((x, t) => x + t.pnl, 0), 2)}  avg best move ${n ? '+' + f(avg(a.map(t => t.mfe))) : '-'}c  avg worst move ${n ? f(avg(a.map(t => t.mae))) : '-'}c${n && n < 15 ? '  (early)' : ''}`);
  }
  return out;
}
// Direction of BTC: gap rising means BTC up. For an UP contract a rising bid agrees; for a DOWN contract a falling bid agrees.
function crossings(trades, L) {
  const ev = [];
  for (const t of trades) {
    if (!t.gaps.length || !t.bids.length) continue;
    const lastT = t.bids[t.bids.length - 1][0], lastCross = { up: -1e9, down: -1e9 };
    for (let i = 1; i < t.gaps.length; i++) {
      const p = t.gaps[i - 1], q = t.gaps[i], dir = p.all <= L && q.all > L ? 'up' : p.all > L && q.all <= L ? 'down' : null;
      if (!dir || q.t - lastCross[dir] < COOLDOWN) continue; lastCross[dir] = q.t;
      const b0 = bidAt(t.bids, q.t); if (b0 == null) continue;
      const r = { dir, side: t.side, t: q.t, d: {} };
      for (const h of HORIZONS) { if (q.t + h > lastT) continue; const b1 = bidAt(t.bids, q.t + h); if (b1 != null) r.d[h] = (t.side === 'UP' ? 1 : -1) * (b1 - b0); }
      ev.push(r);
    }
  }
  return ev;
}
function testB(trades, L) {
  const ev = crossings(trades, L), out = [`TEST B: what the bid did after the All vs target gap crossed ${L}  (change shown in the BTC-up direction: positive = bid moved the way BTC moved)`];
  out.push(`  ${ev.length} crossings in ${trades.length} trades; repeat crossings within ${COOLDOWN}s are ignored; a crossing is skipped for a horizon the trade did not last`);
  for (const dir of ['up', 'down']) for (const sd of ['UP', 'DOWN']) {
    const a = ev.filter(e => e.dir === dir && e.side === sd);
    const cell = h => { const v = a.map(e => e.d[h]).filter(x => x != null); const agree = v.filter(x => dir === 'up' ? x > 0 : x < 0).length, flat = v.filter(x => x === 0).length; return `${h}s: n ${v.length}, agrees with the idea ${pct(agree, v.length)}, flat ${flat}, median ${v.length ? (med(v) > 0 ? '+' : '') + f(med(v)) : '-'}c`; };
    out.push(`  crossed ${dir === 'up' ? 'above' : 'to or below'} ${L}, ${sd} contract: ${a.length} crossings; ${HORIZONS.map(cell).join(' | ')}`);
  }
  out.push('  idea says: after crossing above, the move is positive; after crossing to or below, it is negative');
  return out;
}
function compare(trades, L) {
  const out = ['COMPARE: the same trades grouped by All vs target at entry and by Coinbase Now vs target at entry (both on your side)'];
  const g = (label, key) => { out.push(`  by ${label}`); for (const [l, fn] of BUCKETS(L)) { const a = trades.filter(t => t[key] != null && fn(t[key])), w = a.filter(t => t.pnl > 0.005).length; out.push(`    ${l.padEnd(26)} n ${String(a.length).padStart(2)}  wins ${w}  avg pnl $${a.length ? f(avg(a.map(t => t.pnl)), 2) : '-'}`); } };
  g('All vs target', 'fav0'); g('Coinbase Now vs target', 'favNow0');
  return out;
}
function prepare(ledger, paths, books, opts = {}) {
  let closed = ledger.filter(r => r.mode === 'live' && r.type === 'closed' && (opts.all || !EXCLUDED.includes(r.ts)));
  if (opts.since) closed = closed.filter(r => Date.parse(r.ts) >= Date.parse(opts.since));
  const trades = [];
  for (const c of closed) {
    const a = MT.analyse(c, paths, books); if (!a) continue;
    const gaps = gapSeries(pathOf(c, paths)), s = side(c), sign = s === 'UP' ? 1 : -1, first = gaps[0];
    trades.push({ side: s, pnl: a.pnl, mfe: a.mfe, mae: a.mae, gaps, bids: bidSeries(c, paths, books), gap0: first ? first.all : null, fav0: first ? sign * first.all : null, favNow0: first && first.now != null ? sign * first.now : null });
  }
  return trades;
}
function build(ledger, paths, books, opts = {}) {
  const L = opts.level || 25, trades = prepare(ledger, paths, books, opts), a = opts.a !== false, b = opts.b !== false;
  const out = [`ALL VS TARGET TESTS  (${trades.length} Live trades with a recorded path; level ${L}; early = under 15 samples)`];
  if (a) out.push(...testA(trades, L));
  if (b) out.push(...testB(trades, L));
  if (a && b) out.push(...compare(trades, L));
  if (!trades.length) out.push('no recorded paths yet');
  return out.join('\n');
}
module.exports = { build, prepare, crossings, gapSeries };
if (require.main === module) {
  const x = process.argv.slice(2), val = k => { const i = x.indexOf(k); return i >= 0 ? x[i + 1] : null; };
  const only = x.includes('--test-a') !== x.includes('--test-b');
  console.log(build(readJsonl(val('--ledger') || '/var/lib/spread-guard/trades-ledger.jsonl'), readJsonl(val('--paths') || '/var/lib/spread-guard/trade-paths.jsonl'), readJsonl(val('--book') || '/var/lib/spread-guard/book-paths.jsonl'),
    { all: x.includes('--all'), since: val('--since'), level: Number(val('--level')) || 25, a: !only || x.includes('--test-a'), b: !only || x.includes('--test-b') }));
}
