'use strict';
// v301: permanent, append-only record of every buy fill, sell fill and closed trade.
// Never rotated, trimmed or cleared by the app (Reset results does not touch it).
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const FILE = '/var/lib/spread-guard/trades-ledger.jsonl';
const KEEP = ['tradeId','ticker','side','count','entry','exit','how','exitReason','pnl','fees','tradePnl','holdSeconds','entryMin','profile','cm150Peak','cm150Trough','completed'];
const num = x => Number.isFinite(Number(x)) ? Number(x) : null;
function row(type, b, data) {
  return { type, ts: new Date().toISOString(), mode: b?.settings?.mode || null,
    trial: b?.liveTrial?.on === true, ...data };
}
function buyRow(b, f) {
  return row('buy', b, { ticker: b?.market?.ticker || null, tradeId: b?.open?.tradeId || null, side: f.side || null,
    count: num(f.filled), price: num(f.px), fee: num(f.fee) });
}
function sellRow(b, f, how, pnl) {
  const o = b?.open || {};
  return row('sell', b, { ticker: o.ticker || null, tradeId: o.tradeId || null, side: o.side || null,
    count: num(f.filled), price: num(f.px), fee: num(f.fee), how: how || null, pnl: num(pnl) });
}
function closedRow(b, r) {
  const d = {};
  for (const k of KEEP) if (r[k] !== undefined) d[k] = r[k];
  return row('closed', b, d);
}
function createLedger({ env = process.env, execArgv = process.execArgv, io = fs, tmpdir = os.tmpdir } = {}) {
  const isolated = env.NODE_ENV === 'test' || env.NODE_TEST_CONTEXT !== undefined || execArgv.includes('--test');
  let file = isolated ? null : FILE;
  return obj => {
    try {
      if (isolated && file === null) file = path.join(io.mkdtempSync(path.join(tmpdir(), 'spread-guard-ledger-')), 'trades-ledger.test.jsonl');
      io.appendFileSync(file, JSON.stringify(obj) + '\n', { mode: 0o600 });
    } catch {} // a ledger write problem must never interrupt trading
  };
}
module.exports = { createLedger, buyRow, sellRow, closedRow, FILE };
