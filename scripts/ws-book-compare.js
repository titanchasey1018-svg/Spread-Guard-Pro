#!/usr/bin/env node
'use strict';
// v321. Read-only. Usage: node scripts/ws-book-compare.js [--book FILE] [--since ISO]
// Compares the WebSocket book (wsBid) with the REST book (realBid) on the same row, for bookpath and bookpost rows.
const fs = require('node:fs');
const a = process.argv.slice(2), val = k => { const i = a.indexOf(k); return i >= 0 ? a[i + 1] : null; };
const rd = f => { try { return fs.readFileSync(f, 'utf8').split('\n').filter(Boolean).map(l => { try { return JSON.parse(l); } catch { return null; } }).filter(Boolean); } catch { return []; } };
const since = val('--since');
const rows = rd(val('--book') || '/var/lib/spread-guard/book-paths.jsonl').filter(r => (r.type === 'bookpath' || r.type === 'bookpost') && (!since || r.ts >= since));
const sizeAfter = rows.filter(r => 'wsBid' in r);
const both = sizeAfter.filter(r => r.wsBid != null && r.realBid != null);
const pct = (n, d) => d ? Math.round(1000 * n / d) / 10 + '%' : '-';
const med = xs => { const s = xs.filter(Number.isFinite).sort((p, q) => p - q); return s.length ? s[Math.floor(s.length / 2)] : null; };
console.log(`rows ${rows.length}, rows with WebSocket fields ${sizeAfter.length}, both books present ${both.length} (WebSocket missing on ${sizeAfter.length - both.length})`);
if (!both.length) { console.log('nothing to compare yet'); process.exit(0); }
const same = both.filter(r => r.wsBid === r.realBid), diff = both.filter(r => r.wsBid !== r.realBid);
console.log(`bid identical: ${same.length} (${pct(same.length, both.length)}); different: ${diff.length}`);
console.log(`median WebSocket age since last change: ${med(both.map(r => r.wsAgeMs))} ms; median REST read time: ${med(both.map(r => r.readMs))} ms`);
// Lead test: on a differing row, which book did the other one move to on the next row of the same trade and phase?
let wsLed = 0, restLed = 0, neither = 0, n = 0;
const groups = new Map(); for (const r of rows) { const k = r.type + '|' + r.tradeId; if (!groups.has(k)) groups.set(k, []); groups.get(k).push(r); }
for (const g of groups.values()) for (let i = 0; i + 1 < g.length; i++) {
  const r = g[i], nx = g[i + 1]; if (r.wsBid == null || r.realBid == null || r.wsBid === r.realBid || nx.realBid == null || nx.wsBid == null) continue;
  n++; if (nx.realBid === r.wsBid) wsLed++; else if (nx.wsBid === r.realBid) restLed++; else neither++;
}
console.log(`on ${n} differing rows with a following row: WebSocket value showed up on REST next (WebSocket led) ${wsLed}, REST value showed up on WebSocket next (REST led) ${restLed}, neither ${neither}`);
const ds = diff.map(r => r.wsBid - r.realBid);
console.log(`when different, WebSocket minus REST bid (cents): median ${med(ds)}, largest ${ds.length ? Math.max(...ds.map(Math.abs)) : '-'}`);
console.log('caution: a WebSocket bid of 0 or missing means no data, not a real quote');
