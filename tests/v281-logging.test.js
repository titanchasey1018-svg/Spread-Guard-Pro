'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs'); const path = require('path');
const read = f => fs.readFileSync(path.join(__dirname, '..', f), 'utf8');
const { step } = require('../cm150-exit');
const { parseTrades } = require('../contract-volume');
const { ContractCounter } = require('../contract-counter');
const EntryFlow = require('../entry-flow');
const TradeLog = require('../trade-log');
const feeFor = (c, p) => Math.ceil(0.07 * c * p * (1 - p) * 100) / 100;

test('worst dip is the lowest net seen and never feeds a decision', () => {
  const o = { count: 10, avg: 0.60, fee: 0 };
  for (const [t, bid] of [[0, 62], [1000, 55], [2000, 58], [3000, 66]])
    step(o, { side: 'UP', bidCents: bid, feeFn: feeFor, nowMs: 1e6 + t, breakEven: false, stop: false });
  const low = (0.55 - 0.60) * 10 - feeFor(10, 0.55);
  assert.ok(Math.abs(o.troughRealNet - low) < 1e-9);
  const src = read('cm150-exit.js');
  assert.equal((src.match(/troughRealNet/g) || []).length, 3, 'only the assignment reads or writes it');
});
test('both trade rows save the worst dip and the entry flow', () => {
  const s = read('server.js');
  assert.match(s, /cm150Trough: Number\.isFinite\(o\.troughRealNet\)/);
  assert.match(s, /cm150Trough: Number\.isFinite\(it\.troughRealNet\)/);
  assert.match(s, /\.\.\.\(o\.entryFlow\?\{entryFlow:o\.entryFlow\}:\{\}\)/);
  assert.match(s, /\.\.\.\(it\.entryFlow\?\{entryFlow:it\.entryFlow\}:\{\}\)/);
});
test('parseTrades keeps the taker-side price, or null when it is missing', () => {
  const base = { ticker: 'T', count_fp: '2.00', created_time: '2026-12-01T00:00:00Z' };
  const rows = parseTrades([{ ...base, trade_id: 'a', taker_outcome_side: 'yes', yes_price_dollars: '0.5600', no_price_dollars: '0.4400' },
    { ...base, trade_id: 'b', taker_outcome_side: 'no', yes_price_dollars: '0.5600', no_price_dollars: '0.4400' },
    { ...base, trade_id: 'c', taker_outcome_side: 'yes' }], 'T');
  assert.deepEqual(rows.map(r => r.px), [5600, 4400, null]);
});
const OPEN = Date.parse('2026-11-30T23:00:00Z'), M = { ticker: 'T', openTime: OPEN, closeTime: OPEN + 900000 };
function api(rows) { return async () => ({ trades: rows, cursor: '' }); }
const row = (id, ms, side, px, n = '10.00') => ({ ticker: 'T', trade_id: id, count_fp: n, taker_outcome_side: side,
  yes_price_dollars: px, no_price_dollars: px, created_time: new Date(OPEN + ms).toISOString() });
test('counter adds dollars and a last-60s window without changing contract counts', async () => {
  const clock = { t: OPEN + 300000 };
  const rows = [row('1', 10000, 'yes', '0.50'), row('2', 20000, 'no', '0.20'), row('3', 250000, 'yes', '0.60', '5.00')];
  const c = new ContractCounter(api(rows), { clock: () => clock.t });
  await c.kick('d', M);
  const s = c.snapshot('d', M);
  assert.equal(s.up, 15); assert.equal(s.down, 10);
  assert.ok(s.flow.usdOk);
  assert.ok(Math.abs(s.flow.upUsd - (10 * 0.5 + 5 * 0.6)) < 1e-9);
  assert.ok(Math.abs(s.flow.downUsd - 2) < 1e-9);
  assert.equal(s.flow.recent.n, 1);
  assert.ok(Math.abs(s.flow.recent.upUsd - 3) < 1e-9);
  assert.equal(s.flow.recent.downUsd, 0);
});
test('a fill without a price makes dollar figures unavailable, not guessed', async () => {
  const clock = { t: OPEN + 300000 };
  const bad = row('1', 10000, 'yes', undefined);
  const c = new ContractCounter(api([bad]), { clock: () => clock.t });
  await c.kick('d', M);
  const s = c.snapshot('d', M);
  assert.equal(s.up, 10); assert.equal(s.flow.usdOk, false);
  const f = EntryFlow.build('yes', s, clock.t);
  assert.equal(f.ownWholeDollarsPct, null);
  assert.equal(f.ownWholeContractsPct, 100);
});
test('entry flow reports the share toward the bought side', () => {
  const snap = { status: 'ready', asOf: 1000, up: 30, down: 10, flow: { usdOk: true, upUsd: 10, downUsd: 30,
    recent: { n: 4, up: 1, down: 3, usdOk: true, upUsd: 1, downUsd: 1 } } };
  const up = EntryFlow.build('yes', snap, 2000), dn = EntryFlow.build('no', snap, 2000);
  assert.equal(up.ownWholeContractsPct, 75); assert.equal(up.ownWholeDollarsPct, 25); assert.equal(up.ownRecentDollarsPct, 50);
  assert.equal(dn.ownWholeContractsPct, 25); assert.equal(dn.ownWholeDollarsPct, 75);
  assert.equal(EntryFlow.build('yes', snap, 1000 + EntryFlow.MAX_AGE + 1), null);
  assert.equal(EntryFlow.build('yes', { status: 'loading' }, 2000), null);
  assert.match(EntryFlow.label(up), /whole market 75% of contracts, 25% of dollars/);
});
test('trade log shows worst-dip, what-if and flow sections', () => {
  const mk = (id, pnl, trough, own) => ({ tradeId: id, pnl, fees: 0.3, count: 10, entry: 0.6, mode: 'paper', profile: 'Crowd', how: 'x', exitReason: '', cm150Trough: trough,
    entryFlow: own == null ? undefined : { ownWholeDollarsPct: own, ownRecentDollarsPct: own } });
  const h = [mk('a', 2, -0.6, 70), mk('b', -9, -9, 30), mk('c', 3, -4.5, 50), mk('d', 1, null, null)];
  const rep = TradeLog.report(h, {});
  const t = TradeLog.text(rep);
  assert.match(t, /BY WORST DIP BEFORE THE EXIT/);
  assert.match(t, /trades with a worst dip recorded: 3/);
  assert.match(t, /stop at -\$4: touched in 2 trades, 1 of them ended as wins, 1 ended as losses/);
  assert.match(t, /BY WHOLE-MARKET DOLLAR FLOW TOWARD YOUR SIDE/);
  assert.match(t, /over 60% toward you/);
});
