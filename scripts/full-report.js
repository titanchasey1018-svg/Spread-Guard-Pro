#!/usr/bin/env node
'use strict';
// v313. Read-only. One command, one compact report.
// Usage: node scripts/full-report.js [--no-moves] [--since ISO] [--trades N] [--all] [--ledger FILE] [--book FILE]
const fs = require('node:fs');
const EXCLUDED = ['2026-12-05T08:00:30.250Z'];
const readJsonl = f => { try { return fs.readFileSync(f, 'utf8').split('\n').filter(Boolean).map(l => { try { return JSON.parse(l); } catch { return null; } }).filter(Boolean); } catch { return []; } };
const t = r => Date.parse(r.ts);
const $ = x => (x < 0 ? '-$' : '$') + Math.abs(x).toFixed(2);
const pct = x => Math.round(x * 100) + '%';
const own = (side, yes) => side === 'UP' ? yes * 100 : 100 - yes * 100;
function stats(a) {
  const pnl = r => Number(r.pnl) || 0, w = a.filter(r => pnl(r) > 0.005), l = a.filter(r => pnl(r) <= 0.005);
  const net = a.reduce((x, r) => x + pnl(r), 0), aw = w.length ? w.reduce((x, r) => x + pnl(r), 0) / w.length : 0, al = l.length ? -l.reduce((x, r) => x + pnl(r), 0) / l.length : 0;
  return { n: a.length, wins: w.length, net, aw, al, rate: a.length ? w.length / a.length : 0, be: aw > 0 && al > 0 ? al / (aw + al) : null,
    fees: a.reduce((x, r) => x + (Number(r.fees) || 0), 0) };
}
const line = (label, a) => { const s = stats(a); return `${label.padEnd(34)} n ${String(s.n).padStart(3)}  wins ${String(s.wins).padStart(3)} (${pct(s.rate).padStart(4)})  net ${$(s.net).padStart(8)}  avg win ${$(s.aw)}  avg loss ${$(-s.al)}`; };
const group = (a, key) => { const m = new Map(); for (const r of a) { const k = key(r); (m.get(k) || m.set(k, []).get(k)).push(r); } return [...m.entries()].sort((x, y) => y[1].length - x[1].length); };

function build(rows, bookRows, opts = {}) {
  const out = [], P = s => out.push(s);
  const live = rows.filter(r => r.mode === 'live');
  let closed = live.filter(r => r.type === 'closed' && (opts.all || !EXCLUDED.includes(r.ts)));
  if (opts.since) closed = closed.filter(r => t(r) >= Date.parse(opts.since));
  closed.sort((a, z) => t(a) - t(z));
  const sells = live.filter(r => r.type === 'order' && r.action === 'sell');
  const books = live.filter(r => r.type === 'book' && r.action === 'sell' && r.when === 'at-send');
  // Per trade: its sell orders, whether they were priced from the real book, decision loss and wait cost.
  for (const c of closed) {
    const side = c.side === 'yes' ? 'UP' : 'DOWN', end = t(c);
    c._sells = sells.filter(o => (c.tradeId && o.tradeId === c.tradeId) || (o.ticker === c.ticker && o.side === side && t(o) <= end + 2000 && t(o) >= end - 90000)).sort((a, z) => t(a) - t(z));
    c._src = !c._sells.length ? 'settlement' : c._sells.some(o => o.quoteSource === 'book') ? 'real-book' : c._sells.some(o => o.quoteSource === 'market') ? 'market' : 'unlabelled';
    c._entryC = Number(c.entry) * 100;
  }
  const s = stats(closed);
  P(`FULL REPORT  (Live trades in the ledger${opts.since ? ' since ' + opts.since : ''}; excludes the phantom row unless --all)`);
  P(line('ALL', closed));
  if (s.be != null) P(`break-even win rate at these averages: ${pct(s.be)} (actual ${pct(s.rate)}); fees paid $${s.fees.toFixed(2)}`);
  P('note: the first Live trade (+$4.13) predates the ledger and is not counted');
  P('');
  P('BY EXIT TYPE');
  for (const [k, a] of group(closed, r => String(r.how || '?'))) P(line(k, a));
  P('');
  P('BY EXIT PRICING (real-book = switch on for that sell; unlabelled = sold before orders recorded the source)');
  for (const [k, a] of group(closed, r => r._src)) P(line(k, a));
  P('');
  P('BY APP VERSION (commit at close)');
  for (const [k, a] of group(closed, r => r.version || '?').sort((x, y) => t(y[1][y[1].length - 1]) - t(x[1][x[1].length - 1])).slice(0, 6)) P(line(k, a));
  P('');
  P('BY SIDE AND ENTRY PRICE');
  for (const [k, a] of group(closed, r => r.side === 'yes' ? 'UP' : 'DOWN')) P(line(k, a));
  const bucket = r => r._entryC <= 60 ? 'entry 60c or less' : r._entryC <= 65 ? 'entry 61-65c' : 'entry 66c or more';
  for (const [k, a] of group(closed, bucket).sort()) P(line(k, a));
  P('');
  P('EXIT QUALITY (sold trades: loss when the exit was decided, then cost of waiting for the fill; negative = lost)');
  for (const src of ['unlabelled', 'market', 'real-book']) {
    const a = closed.filter(c => c._src === src && c._sells.length);
    let dec = 0, wait = 0, n = 0;
    for (const c of a) {
      const first = c._sells[0], fill = c._sells.find(o => o.filled > 0), n2 = Number(c.count) || 0;
      if (!fill) continue;
      const bk = books.filter(b => b.ticker === c.ticker && t(b) >= t(first) - 1000 && t(b) <= t(c) + 5000).sort((x, z) => t(x) - t(z));
      const startBid = bk[0]?.levels?.[0]?.bidCents ?? first.bidCents;
      if (startBid == null) continue;
      dec += (startBid - c._entryC) * n2 / 100; wait += (own(c.side === 'yes' ? 'UP' : 'DOWN', Number(fill.avgPriceYes)) - startBid) * n2 / 100; n++;
    }
    P(`${src.padEnd(10)} trades ${String(n).padStart(2)}  at decision ${$(dec).padStart(8)}  waiting for fill ${$(wait).padStart(8)}`);
  }
  P('');
  const ev = new Map(); for (const r of live.filter(r => r.type === 'event' && (!opts.since || t(r) >= Date.parse(opts.since)))) ev.set(r.kind, (ev.get(r.kind) || 0) + 1);
  P('EVENTS: ' + (ev.size ? [...ev.entries()].map(([k, v]) => `${k} ${v}`).join(', ') : 'none'));
  P('');
  P('LAST TRADES');
  for (const c of closed.slice(-(opts.last || 10))) P(`${c.ts.slice(5, 16)} ${(c.side === 'yes' ? 'UP' : 'DOWN').padEnd(4)} ${c.count}x ${String(c.entry)}->${String(c.exit)} ${$(Number(c.pnl)).padStart(7)} ${c._src.padEnd(10)} ${String(c.how || '')}`);
  P('');
  const bp = bookRows.filter(r => r.type === 'bookpath'), ids = [...new Set(bp.map(r => r.tradeId))].slice(-(opts.trades || 5));
  P(`BOOK PATH (last ${ids.length} trades: how far the shown bid sat above the real bid)`);
  for (const id of ids) {
    const sm = bp.filter(r => r.tradeId === id).sort((x, y) => x.t - y.t);
    const gaps = sm.filter(r => r.realBid != null && r.shownBid != null).map(r => r.shownBid - r.realBid);
    const peak = Math.max(...sm.map(r => r.realBid ?? -1));
    P(`${String(id).slice(0, 8)} ${sm[0].ts.slice(5, 16)} ${sm[0].side} samples ${sm.length}  peak real bid ${peak < 0 ? '-' : peak}  largest gap ${gaps.length ? Math.round(Math.max(...gaps.map(Math.abs)) * 10) / 10 : '-'}c  average gap ${gaps.length ? (Math.round(gaps.reduce((x, y) => x + y, 0) / gaps.length * 10) / 10) : '-'}c`);
  }
  if (!ids.length) P('no book path rows yet');
  return out.join('\n');
}
module.exports = { build, stats };
if (require.main === module) {
  const a = process.argv.slice(2), val = k => { const i = a.indexOf(k); return i >= 0 ? a[i + 1] : null; };
  console.log(build(readJsonl(val('--ledger') || '/var/lib/spread-guard/trades-ledger.jsonl'), readJsonl(val('--book') || '/var/lib/spread-guard/book-paths.jsonl'),
    { all: a.includes('--all'), since: val('--since'), trades: Number(val('--trades')) || 5, last: Number(val('--last')) || 10 }));
  if (!a.includes('--no-anatomy')) {
    const LA = require('./loss-anatomy');
    console.log('\n' + LA.build(readJsonl(val('--ledger') || '/var/lib/spread-guard/trades-ledger.jsonl'), readJsonl(val('--paths') || '/var/lib/spread-guard/trade-paths.jsonl'), readJsonl(val('--book') || '/var/lib/spread-guard/book-paths.jsonl'), { all: a.includes('--all'), since: val('--since') }));
  }
  if (!a.includes('--no-alltests')) {
    const AT = require('./all-vs-target');
    console.log('\n' + AT.build(readJsonl(val('--ledger') || '/var/lib/spread-guard/trades-ledger.jsonl'), readJsonl(val('--paths') || '/var/lib/spread-guard/trade-paths.jsonl'), readJsonl(val('--book') || '/var/lib/spread-guard/book-paths.jsonl'), { all: a.includes('--all'), since: val('--since') }));
  }
  if (!a.includes('--no-moves')) {
    const MT = require('./move-timing');
    console.log('\n' + MT.build(readJsonl(val('--ledger') || '/var/lib/spread-guard/trades-ledger.jsonl'), readJsonl(val('--paths') || '/var/lib/spread-guard/trade-paths.jsonl'), readJsonl(val('--book') || '/var/lib/spread-guard/book-paths.jsonl'), { all: a.includes('--all'), since: val('--since') }));
  }
}
