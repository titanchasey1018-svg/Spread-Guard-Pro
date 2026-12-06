#!/usr/bin/env node
'use strict';
// v319. Read-only. Usage: node scripts/loss-anatomy.js [--since ISO] [--stops 8,10,12,15] [--ledger F] [--paths F] [--book F]
// Part 1: winners against losers (how deep each dipped, how fast, how much of each loss came after the first -10c).
// Part 2: fixed-stop replay. For each stop size, sell at the first recorded bid at or below (entry - stop). The replay sells at the recorded bid with
// no extra slippage and keeps each trade's actual fees. Only the time the trade was open is recorded. Nothing here changes a bot rule.
const MT = require('./move-timing');
const { readJsonl, EXCLUDED, med, avg, f, pct } = MT;
const $ = x => (x < 0 ? '-$' : '$') + Math.abs(x).toFixed(2);
function prepare(ledger, paths, books, opts = {}) {
  let closed = ledger.filter(r => r.mode === 'live' && r.type === 'closed' && (opts.all || !EXCLUDED.includes(r.ts)));
  if (opts.since) closed = closed.filter(r => Date.parse(r.ts) >= Date.parse(opts.since));
  const out = [];
  for (const c of closed) {
    const sr = MT.seriesFor(c, paths, books), a = MT.analyse(c, paths, books); if (!sr || !a) continue;
    const entry = Number(c.entry) * 100, exit = Number(c.exit) * 100, n = Number(c.count) || 0, pnl = Number(c.pnl) || 0;
    const s = sr.s.filter(x => Number.isFinite(x[0]) && Number.isFinite(x[1])).sort((x, y) => x[0] - y[0]);
    out.push({ c, s, a, entry, exit, n, pnl, fees: Number(c.fees) || 0, src: sr.src, hold: Number(c.holdSeconds), how: String(c.how || '?'), win: pnl > 0.005, side: a.side });
  }
  return out;
}
function anatomy(T) {
  const out = ['PART 1: WINNERS AGAINST LOSERS'];
  for (const [label, a] of [['winners', T.filter(t => t.win)], ['losers', T.filter(t => !t.win)]]) {
    const n = a.length; out.push(`${label}: ${n}${n && n < 15 ? ' (early)' : ''}`); if (!n) continue;
    const hit = k => a.filter(t => t.a.first[k] != null).length;
    out.push(`  entry price median ${f(med(a.map(t => t.entry)))}c; hold median ${f(med(a.map(t => t.hold)), 0)}s; best move median +${f(med(a.map(t => t.a.mfe)))}c at ${f(med(a.map(t => t.a.tMfe)), 0)}s; worst move median ${f(med(a.map(t => t.a.mae)))}c at ${f(med(a.map(t => t.a.tMae)), 0)}s`);
    out.push(`  ever -5c: ${hit('-5')}/${n} (${pct(hit('-5'), n)}); ever -10c: ${hit('-10')}/${n} (${pct(hit('-10'), n)}); ever +5c: ${hit('+5')}/${n}; ever +10c: ${hit('+10')}/${n}`);
  }
  const L = T.filter(t => !t.win && t.a.first['-10'] != null);
  if (L.length) {
    const after = L.map(t => { const total = t.entry - t.exit; return total > 10 ? (total - 10) / total : 0; });
    out.push(`losers that reached -10c: ${L.length} of ${T.filter(t => !t.win).length}; on average ${pct(avg(after), 1)} of the final loss came after the first -10c; median time to -10c ${f(med(L.map(t => t.a.first['-10'])), 0)}s, median exit at ${f(med(L.map(t => t.hold)), 0)}s`);
  }
  out.push('losers one by one (entry -> exit, deepest dip, seconds to -10c, seconds held, how it ended):');
  for (const t of T.filter(t => !t.win).slice(-12)) out.push(`  ${t.c.ts.slice(5, 16)} ${t.side.padEnd(4)} ${f(t.entry, 0)}->${f(t.exit, 0)}c ${$(t.pnl).padStart(7)}  dip ${f(t.a.mae, 0)}c  -10c at ${t.a.first['-10'] == null ? '-' : f(t.a.first['-10'], 0) + 's'}  held ${f(t.hold, 0)}s  ${t.how}  [${t.src}]`);
  return out;
}
function replay(T, stops) {
  const out = ['PART 2: FIXED-STOP REPLAY (sell at the first recorded bid at or below entry minus the stop; compare with what really happened)'];
  const real = T.reduce((x, t) => x + t.pnl, 0);
  out.push(`actual result on these ${T.length} trades: ${$(real)} (${T.filter(t => t.win).length} wins)`);
  for (const X of stops) {
    let net = 0, hit = 0, helped = 0, hurt = 0, saved = 0, cost = 0, wonThenStopped = 0;
    for (const t of T) {
      const lim = t.entry - X, k = t.s.find(x => x[1] <= lim);
      if (!k) { net += t.pnl; continue; }
      const rp = (k[1] - t.entry) * t.n / 100 - t.fees, d = rp - t.pnl; hit++; net += rp;
      if (d > 0.005) { helped++; saved += d; } else if (d < -0.005) { hurt++; cost += -d; if (t.win) wonThenStopped++; }
    }
    out.push(`  stop ${String(X).padStart(2)}c: stops fire on ${hit}/${T.length}; replay result ${$(net)} (${net - real >= 0 ? '+' : ''}${$(net - real)} against actual); helped ${helped} (saved ${$(saved)}), hurt ${hurt} (cost ${$(cost)}), of which ${wonThenStopped} were real winners`);
  }
  const rs = T.filter(t => t.src === 'real').length;
  out.push(`bid paths: real ${rs}, shown ${T.length - rs} (the shown bid can lag by several seconds, so older trades overstate how late a stop would fire)`);
  out.push(T.length < 15 ? 'fewer than 15 trades: early, a lead and not a rule' : 'check each stop on a later batch before using it');
  return out;
}
function build(ledger, paths, books, opts = {}) {
  const T = prepare(ledger, paths, books, opts), stops = opts.stops || [8, 10, 12, 15];
  const out = [`LOSS ANATOMY AND FIXED-STOP REPLAY  (${T.length} Live trades with a recorded path)`];
  if (T.length) out.push(...anatomy(T), ...replay(T, stops)); else out.push('no recorded paths yet');
  return out.join('\n');
}
module.exports = { build, prepare, replay };
if (require.main === module) {
  const x = process.argv.slice(2), val = k => { const i = x.indexOf(k); return i >= 0 ? x[i + 1] : null; };
  console.log(build(readJsonl(val('--ledger') || '/var/lib/spread-guard/trades-ledger.jsonl'), readJsonl(val('--paths') || '/var/lib/spread-guard/trade-paths.jsonl'), readJsonl(val('--book') || '/var/lib/spread-guard/book-paths.jsonl'),
    { all: x.includes('--all'), since: val('--since'), stops: (val('--stops') || '8,10,12,15').split(',').map(Number).filter(n => n > 0 && n < 60) }));
}
