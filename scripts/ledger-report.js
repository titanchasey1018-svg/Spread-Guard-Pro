#!/usr/bin/env node
'use strict';
// Read-only. Usage: node scripts/ledger-report.js [file] [--mode live] [--csv] [--all]
const fs = require('node:fs');
const args = process.argv.slice(2);
const file = args.find(a => !a.startsWith('--') && (args.indexOf('--mode') < 0 || a !== args[args.indexOf('--mode') + 1])) || '/var/lib/spread-guard/trades-ledger.jsonl';
const mi = args.indexOf('--mode'), mode = mi >= 0 ? args[mi + 1] : null, csv = args.includes('--csv');
const rows = fs.readFileSync(file, 'utf8').split('\n').filter(Boolean).map(l => { try { return JSON.parse(l); } catch { return null; } })
  .filter(r => r && (!mode || r.mode === mode));
// Rows known to be booked in error. They stay in the ledger file; the report skips them unless --all is given.
const EXCLUDED = [{ ts: '2026-12-05T08:00:30.250Z', ticker: 'KXBTC15M-26DEC050300-00', why: 'phantom trade booked by position adoption (fixed in v304)' }];
const isExcluded = r => EXCLUDED.some(e => e.ts === r.ts && e.ticker === r.ticker);
const showAll = args.includes('--all');
const skipped = showAll ? [] : rows.filter(r => r.type === 'closed' && isExcluded(r));
const closed = rows.filter(r => r.type === 'closed' && (showAll || !isExcluded(r)));
if (csv) {
  console.log('time,mode,type,ticker,side,count,price_or_entry,exit,fee_or_fees,pnl,how');
  for (const r of rows) console.log([r.ts, r.mode, r.type, r.ticker, r.side, r.count, r.price ?? r.entry ?? '', r.exit ?? '', r.fee ?? r.fees ?? '', r.pnl ?? '', JSON.stringify(r.exitReason || r.how || '')].join(','));
} else {
  const sum = (a, k) => a.reduce((x, r) => x + (Number(r[k]) || 0), 0), wins = closed.filter(r => r.pnl > 0.005).length;
  console.log(`rows ${rows.length} | closed ${closed.length} | wins ${wins} | net $${sum(closed, 'pnl').toFixed(2)} | fees $${sum(closed, 'fees').toFixed(2)}`);
  if (skipped.length) console.log(`excluded ${skipped.length} row(s) booked in error ($${skipped.reduce((x, r) => x + (Number(r.pnl) || 0), 0).toFixed(2)}); use --all to include`);
  console.log('note: the first Live trade (+$4.13, UP 14 at 69c) predates the ledger and is not counted here');
  for (const r of closed.slice(-20)) console.log(`${r.ts} ${r.mode} ${r.side} ${r.count}x ${r.entry}->${r.exit} $${r.pnl} ${r.how || ''}`);
}
