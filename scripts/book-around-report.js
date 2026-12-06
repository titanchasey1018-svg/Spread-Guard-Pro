#!/usr/bin/env node
'use strict';
// v317. Read-only. Usage: node scripts/book-around-report.js [--trades N] [--book FILE] [--ledger FILE]
// Per trade: the held side's real bid 10 seconds to 0 before the buy, and 0 to 60 seconds after the exit, against the sell price.
const fs = require('node:fs');
const a = process.argv.slice(2), val = k => { const i = a.indexOf(k); return i >= 0 ? a[i + 1] : null; };
const rd = f => { try { return fs.readFileSync(f, 'utf8').split('\n').filter(Boolean).map(l => { try { return JSON.parse(l); } catch { return null; } }).filter(Boolean); } catch { return []; } };
const rows = rd(val('--book') || '/var/lib/spread-guard/book-paths.jsonl'), led = rd(val('--ledger') || '/var/lib/spread-guard/trades-ledger.jsonl').filter(r => r.type === 'closed' && r.mode === 'live');
const N = Number(val('--trades')) || 3, ids = [...new Set(rows.filter(r => r.type === 'bookpre' || r.type === 'bookpost').map(r => r.tradeId))].slice(-N);
const near = (arr, t, tol, key) => { let best = null; for (const r of arr) if (r[key] != null && Math.abs(r.t - t) <= tol && (!best || Math.abs(r.t - t) < Math.abs(best.t - t))) best = r; return best ? best[key] : null; };
for (const id of ids) {
  const c = led.find(r => r.tradeId === id), side = c ? (c.side === 'yes' ? 'UP' : 'DOWN') : (rows.find(r => r.tradeId === id && r.side) || {}).side;
  const pre = rows.filter(r => r.type === 'bookpre' && r.tradeId === id), post = rows.filter(r => r.type === 'bookpost' && r.tradeId === id);
  const k = side === 'UP' ? 'upBid' : 'downBid', exit = c ? Math.round(Number(c.exit) * 1000) / 10 : null;
  console.log(`trade ${String(id).slice(0, 8)} ${side || '?'}  bought ${c ? Math.round(Number(c.entry) * 1000) / 10 : '-'}c  sold ${exit ?? '-'}c  net $${c ? c.pnl : '-'}`);
  console.log('  before the buy (seconds, bid, gap All vs target):  ' + ([-10, -7, -5, -3, -1].map(t => { const r = pre.reduce((m, x) => (!m || Math.abs(x.t - t) < Math.abs(m.t - t) ? x : m), null); return r && Math.abs(r.t - t) <= 1.5 ? `${t}s ${r[k] ?? '-'}c ${r.all == null ? '-' : '$' + Math.round(r.all)}` : `${t}s -`; }).join(' | ')));
  console.log('  after the exit (seconds, real bid, change from the sell price):  ' + ([5, 10, 20, 30, 45, 60].map(t => { const v = near(post, t, 2, 'realBid'); return v == null ? `+${t}s -` : `+${t}s ${v}c (${exit == null ? '-' : (v - exit >= 0 ? '+' : '') + Math.round((v - exit) * 10) / 10})`; }).join(' | ')));
  const best = post.length ? Math.max(...post.map(r => r.realBid ?? -1)) : null;
  console.log(`  best real bid in the 60s after the exit: ${best == null || best < 0 ? '-' : best + 'c'}  samples before ${pre.length}, after ${post.length}\n`);
}
if (!ids.length) console.log('no before-buy or after-exit rows yet');
