'use strict';
// v301: permanent, append-only record of every buy fill, sell fill and closed trade.
// Never rotated, trimmed or cleared by the app (Reset results does not touch it).
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const FILE = '/var/lib/spread-guard/trades-ledger.jsonl';
const PATH_FILE = '/var/lib/spread-guard/trade-paths.jsonl';
const KEEP = ['tradeId','ticker','side','count','entry','exit','how','exitReason','pnl','fees','tradePnl','holdSeconds','entryMin','profile','cm150Peak','cm150Trough','completed','entryProfile','entryPrices','entryTally','entryFlow','entryVol','entryRegime','sellInfo','peakNetProfit','soldNow','soldNowAt'];
const num = x => Number.isFinite(Number(x)) ? Number(x) : null;
// App version = the git commit the Droplet is checked out at. Read once; null if it cannot be read.
function readVersion(dir = __dirname) {
  try {
    const head = fs.readFileSync(path.join(dir, '.git', 'HEAD'), 'utf8').trim();
    if (/^[0-9a-f]{40}$/.test(head)) return head.slice(0, 7);
    const ref = head.replace(/^ref:\s*/, '');
    return fs.readFileSync(path.join(dir, '.git', ref), 'utf8').trim().slice(0, 7);
  } catch { return null; }
}
const VERSION = readVersion();
function row(type, b, data) {
  return { type, ts: new Date().toISOString(), version: VERSION, mode: b?.settings?.mode || null,
    trial: b?.liveTrial?.on === true, ...data };
}
const pick = (o, keys) => { const d = {}; for (const k of keys) if (o && o[k] !== undefined) d[k] = o[k]; return d; };
// One row per order sent to Kalshi, filled or not (missed immediate-or-cancel buys show filled 0).
function orderRow(b, d) {
  return row('order', b, { ticker: b?.market?.ticker || null, tradeId: b?.open?.tradeId || null,
    action: d.action, side: d.side, count: num(d.count), askCents: num(d.askCents), bidCents: num(d.bidCents),
    limit: num(d.limit), clientOrderId: d.clientOrderId || null, orderId: d.orderId || null,
    filled: num(d.filled), avgPriceYes: num(d.avgPriceYes), ms: num(d.ms), quoteAgeMs: num(d.quoteAgeMs), quoteSource: d.quoteSource === 'book' || d.quoteSource === 'market' ? d.quoteSource : null, error: d.error || null });
}
// Kalshi's own fill records for an order (ids, YES price, count, real fee).
function fillsRow(b, orderId, fills) {
  return row('fills', b, { orderId: orderId || null, fills: (Array.isArray(fills) ? fills : []).map(f =>
    pick(f, ['fill_id', 'trade_id', 'order_id', 'count_fp', 'yes_price_dollars', 'fee_cost', 'created_time', 'ts'])) });
}
// Best asks for the side we tried to buy, from Kalshi's bid-only book. UP buys YES (ask = 100 - best NO bid);
// DOWN buys NO (ask = 100 - best YES bid). Prices in cents of the contract we hold. Top three levels.
function askLevels(book, side) {
  const rows = side === 'UP' ? book?.no_dollars : book?.yes_dollars;
  if (!Array.isArray(rows)) return null;
  const lv = rows.map(r => Array.isArray(r) ? [Number(r[0]), Number(r[1])] : null)
    .filter(r => r && Number.isFinite(r[0]) && Number.isFinite(r[1]) && r[0] > 0 && r[0] < 1)
    .sort((a, z) => z[0] - a[0]).slice(0, 3)
    .map(([p, q]) => ({ askCents: Math.round((1 - p) * 10000) / 100, size: q }));
  return lv.length ? lv : null;
}
// Best bids for the side we tried to sell, from Kalshi's bid-only book. UP sells YES (bids = yes_dollars); DOWN sells NO (bids = no_dollars).
// Prices in cents of the contract we hold. Top three levels.
function bidLevels(book, side) {
  const rows = side === 'UP' ? book?.yes_dollars : book?.no_dollars;
  if (!Array.isArray(rows)) return null;
  const lv = rows.map(r => Array.isArray(r) ? [Number(r[0]), Number(r[1])] : null)
    .filter(r => r && Number.isFinite(r[0]) && Number.isFinite(r[1]) && r[0] > 0 && r[0] < 1)
    .sort((a, z) => z[0] - a[0]).slice(0, 3)
    .map(([p, q]) => ({ bidCents: Math.round(p * 10000) / 100, size: q }));
  return lv.length ? lv : null;
}
// Read right after a missed buy: what the real book looked like against the price we sent.
function bookRow(b, d) {
  return row('book', b, { when: d.when || 'after-miss', ticker: d.ticker || null, orderId: d.orderId || null, clientOrderId: d.clientOrderId || null, action: d.action === 'sell' ? 'sell' : 'buy', side: d.side, quoteAgeMs: num(d.quoteAgeMs),
    limitCents: num(d.limitCents), fillCents: num(d.fillCents), quotedAskCents: num(d.quotedAskCents), quotedBidCents: num(d.quotedBidCents), delayMs: num(d.delayMs),
    levels: d.action === 'sell' ? bidLevels(d.book, d.side) : askLevels(d.book, d.side), error: d.error || null });
}
function transferRow(b, d) {
  return row('transfer', b, { ticker: b?.market?.ticker || null, fromShard: num(d.fromShard), toShard: num(d.toShard),
    amount: num(d.amount), shardCashBefore: num(d.before), need: num(d.need) });
}
// A cash reading: when = buy-check or after-close. shard cash is this market's balance; total is the account.
function cashRow(b, d) {
  return row('cash', b, { when: d.when, tradeId: d.tradeId || b?.open?.tradeId || null,
    shardCash: num(d.shardCash), totalCash: num(d.totalCash) });
}
function eventRow(b, kind, message) {
  return row('event', b, { ticker: b?.market?.ticker || null, kind, message: String(message || '').slice(0, 400) });
}
function pathRow(b, r, p) {
  return { type: 'path', ts: new Date().toISOString(), version: VERSION, mode: b?.settings?.mode || null,
    tradeId: r?.tradeId || null, ticker: r?.ticker || null, path: p };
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
function createLedger({ env = process.env, execArgv = process.execArgv, io = fs, tmpdir = os.tmpdir, target = FILE, testName = 'trades-ledger.test.jsonl' } = {}) {
  const isolated = env.NODE_ENV === 'test' || env.NODE_TEST_CONTEXT !== undefined || execArgv.includes('--test');
  let file = isolated ? null : target;
  return obj => {
    try {
      if (isolated && file === null) file = path.join(io.mkdtempSync(path.join(tmpdir(), 'spread-guard-ledger-')), testName);
      io.appendFileSync(file, JSON.stringify(obj) + '\n', { mode: 0o600 });
    } catch {} // a ledger write problem must never interrupt trading
  };
}
module.exports = { askLevels, bidLevels, bookRow, createLedger, buyRow, sellRow, closedRow, orderRow, fillsRow, transferRow, cashRow, eventRow, pathRow, readVersion, FILE, PATH_FILE };
