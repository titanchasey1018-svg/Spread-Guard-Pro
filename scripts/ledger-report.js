#!/usr/bin/env node
'use strict';
// Read-only. Usage: node scripts/ledger-report.js [file] [--mode live] [--csv]
const fs = require('node:fs');
const args = process.argv.slice(2);
const file = args.find(a => !a.startsWith('--') && a !== args[args.indexOf('--mode') + 1]) || '/var/lib/spread-guard/trades-ledger.jsonl';
const mi = args.indexOf('--mode'), mode = mi >= 0 ? args[mi + 1] : null, csv = args.includes('--csv');
const rows = fs.readFileSync(file, 'utf8').split('\n').filter(Boolean).map(l => { try { return JSON.parse(l); } catch { return null; } })
  .filter(r => r && (!mode || r.mode === mode));
const closed = rows.filter(r => r.type === 'closed');
if (csv) {
  console.log('time,mode,type,ticker,side,count,price_or_entry,exit,fee_or_fees,pnl,how');
  for (const r of rows) console.log([r.ts, r.mode, r.type, r.ticker, r.side, r.count, r.price ?? r.entry ?? '', r.exit ?? '', r.fee ?? r.fees ?? '', r.pnl ?? '', JSON.stringify(r.exitReason || r.how || '')].join(','));
} else {
  const sum = (a, k) => a.reduce((x, r) => x + (Number(r[k]) || 0), 0), wins = closed.filter(r => r.pnl > 0.005).length;
  console.log(`rows ${rows.length} | closed ${closed.length} | wins ${wins} | net $${sum(closed, 'pnl').toFixed(2)} | fees $${sum(closed, 'fees').toFixed(2)}`);
  for (const r of closed.slice(-20)) console.log(`${r.ts} ${r.mode} ${r.side} ${r.count}x ${r.entry}->${r.exit} $${r.pnl} ${r.how || ''}`);
}
