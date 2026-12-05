#!/usr/bin/env node
'use strict';
// Read-only. Usage: node scripts/exit-analysis.js [ledger-file] [--all]
// For each closed Live trade: how much of the loss was already there when the exit was decided,
// and how much more was lost between the first sell attempt and the actual fill.
const fs = require('node:fs');
const file = process.argv.slice(2).find(a => !a.startsWith('--')) || '/var/lib/spread-guard/trades-ledger.jsonl';
const showAll = process.argv.includes('--all');
const EXCLUDED = ['2026-12-05T08:00:30.250Z'];
const rows = fs.readFileSync(file, 'utf8').split('\n').filter(Boolean).map(l => { try { return JSON.parse(l); } catch { return null; } }).filter(Boolean);
const t = r => Date.parse(r.ts);
const live = rows.filter(r => r.mode === 'live');
const closed = live.filter(r => r.type === 'closed' && (showAll || !EXCLUDED.includes(r.ts)));
const sells = live.filter(r => r.type === 'order' && r.action === 'sell');
const books = live.filter(r => r.type === 'book' && r.action === 'sell' && r.when === 'at-send');
const own = (side, yes) => side === 'UP' ? yes * 100 : 100 - yes * 100;
const f1 = x => x == null ? '-' : (Math.round(x * 10) / 10).toString();
let totDecision = 0, totSlip = 0, totReal = 0, totRealDecision = 0, nReal = 0, nSold = 0;
for (const c of closed) {
  const side = c.side === 'yes' ? 'UP' : 'DOWN', end = t(c);
  const mine = sells.filter(o => (c.tradeId && o.tradeId === c.tradeId) || (o.ticker === c.ticker && o.side === side && t(o) <= end + 2000 && t(o) >= end - 90000))
    .sort((a, z) => t(a) - t(z));
  const fill = mine.find(o => o.filled > 0);
  const first = mine[0];
  const entry = Number(c.entry) * 100, exit = Number(c.exit) * 100, n = Number(c.count) || 0;
  console.log(`${c.ts}  ${side} ${n}x  in ${f1(entry)}c  out ${f1(exit)}c  net $${c.pnl}  hold ${c.holdSeconds ?? '-'}s  peak net $${c.peakNetProfit ?? '-'}`);
  console.log(`  how: ${String(c.exitReason || c.how || '').slice(0, 150)}`);
  totReal += Number(c.pnl) || 0;
  if (!first) { console.log('  no sell orders (held to settlement)'); continue; }
  nSold++;
  const fillOwn = fill ? own(side, Number(fill.avgPriceYes)) : null;
  const decisionLoss = (first.bidCents - entry) * n / 100, slip = fill ? (fillOwn - first.bidCents) * n / 100 : null;
  console.log(`  attempts ${mine.length}, first at displayed bid ${first.bidCents}c, last displayed bid ${mine[mine.length - 1].bidCents}c, filled ${fill ? f1(fillOwn) + 'c' : 'none'}, first-to-fill ${fill ? ((t(fill) - t(first)) / 1000).toFixed(1) + 's' : '-'}`);
  console.log(`  loss when exit was decided (before any sell): $${decisionLoss.toFixed(2)}; lost between first attempt and fill: $${slip == null ? '-' : slip.toFixed(2)}`);
  const bk = books.filter(b => b.ticker === c.ticker && t(b) >= t(first) - 1000 && t(b) <= end + 5000).sort((a, z) => t(a) - t(z));
  if (bk.length) console.log('  real best bid vs displayed bid at each attempt (v307): ' + bk.map(b => `${b.levels?.[0]?.bidCents ?? '?'} vs ${b.quotedBidCents ?? '?'}`).join(', '));
  totDecision += decisionLoss; if (slip != null) totSlip += slip;
  const rb = bk[0]?.levels?.[0]?.bidCents;
  if (rb != null && fill) { // loss against the REAL best bid at the first attempt, and what the wait itself cost
    const realDecision = (rb - entry) * n / 100, wait = (fillOwn - rb) * n / 100;
    console.log(`  using the real bid at the first attempt (${rb}c): loss at decision $${realDecision.toFixed(2)}; wait cost $${wait.toFixed(2)}`);
    totRealDecision += realDecision; nReal++;
  }
}
console.log(`\ntrades ${closed.length} (${nSold} sold, ${closed.length - nSold} held to settlement) | net $${totReal.toFixed(2)}\nsold trades, against the displayed bid: before the sell $${totDecision.toFixed(2)}, between first attempt and fill $${totSlip.toFixed(2)} (before fees)`);
if (nReal) console.log(`trades with real book rows (${nReal}): loss at decision against the real bid $${totRealDecision.toFixed(2)}`);
