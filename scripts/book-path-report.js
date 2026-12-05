#!/usr/bin/env node
'use strict';
// Read-only. Usage: node scripts/book-path-report.js [file] [--trades N]   (default: last 3 trades)
const fs = require('node:fs');
const a = process.argv.slice(2), ti = a.indexOf('--trades');
const N = ti >= 0 ? Number(a[ti + 1]) || 3 : 3;
const file = a.find((x, i) => !x.startsWith('--') && a[i - 1] !== '--trades') || '/var/lib/spread-guard/book-paths.jsonl';
const rows = fs.readFileSync(file, 'utf8').split('\n').filter(Boolean).map(l => { try { return JSON.parse(l); } catch { return null; } }).filter(r => r && r.type === 'bookpath');
const ids = [...new Set(rows.map(r => r.tradeId))].slice(-N);
for (const id of ids) {
  const s = rows.filter(r => r.tradeId === id).sort((x, y) => x.t - y.t), f = s[0];
  console.log(`${f.ts} ${f.side} ${f.ticker} trade ${String(id).slice(0, 8)}  samples ${s.length}`);
  console.log('  secs  real bid  shown bid  shown-real  spot vs target');
  let maxGap = 0;
  for (const r of s) {
    const gap = r.realBid != null && r.shownBid != null ? r.shownBid - r.realBid : null;
    if (gap != null && gap > maxGap) maxGap = gap;
    console.log(`  ${String(r.t).padStart(5)}  ${String(r.realBid ?? '-').padStart(8)}  ${String(r.shownBid ?? '-').padStart(9)}  ${String(gap == null ? '-' : Math.round(gap * 10) / 10).padStart(10)}  ${r.spot ?? '-'}${r.error ? '  ERR ' + r.error : ''}`);
  }
  console.log(`  largest gap between the shown bid and the real bid: ${Math.round(maxGap * 10) / 10}c\n`);
}
if (!ids.length) console.log('no book path rows yet');
