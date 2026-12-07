'use strict';
const test = require('node:test'), assert = require('node:assert'), R = require('../scripts/stop-timing-report');
// rows: [t, spot, nowGap, kalshiGap, upBid, upAsk, downBid, downAsk, binance3s, ready]
const mk = (bids, gapEnd) => ({ type: 'marketrec', tradeId: 'a', side: 'UP', buyAtS: 100, rows: bids.map(([t, b], i) => [t, 0, 0, i === bids.length - 1 ? gapEnd : 0, b, b + 1, 0, 0, 0, 1]) });
const closed = { mode: 'live', type: 'closed', ts: '2026-12-07T10:00:00Z', tradeId: 'a', entry: 0.5, exit: 0.4, count: 10, pnl: -1.1, fees: 0.1, holdSeconds: 5, how: 'contract stop' };
const buy = { type: 'buy', tradeId: 'a', fee: 0.05 };
test('fire finds first crossing, grace delays it unless emergency', () => {
  const rec = mk([[100, 50], [103, 40], [110, 44], [900, 99]], 5);
  assert.equal(R.fire(rec, 50, { stop: 10, grace: 0 }).bid, 40);
  assert.equal(R.fire(rec, 50, { stop: 10, grace: 10, emergency: 20 }).fired, false);
  assert.equal(R.fire(mk([[100, 50], [103, 28]], 0), 50, { stop: 10, grace: 10, emergency: 20 }).bid, 28);
});
test('recovered trade is valued at the market result; wider stop beats actual', () => {
  const rec = mk([[100, 50], [103, 40], [110, 52], [900, 99]], 5);
  const r = R.replayOne(rec, closed, 0.05, { stop: 15, grace: 0 });
  assert.equal(r.fired, false); assert.equal(r.outcome, 'won'); assert.ok(Math.abs(r.pnl - (10 * 50 / 100 - 0.05)) < 1e-9);
  const out = R.build([closed, buy], [rec], { stops: [10, 15], grace: [10] });
  assert.match(out, /1 ended by the contract stop; 1 of those with a saved market record/); assert.match(out, /15c stop\s+n\s+1/); assert.match(out, /changes no rule/);
});
test('a lost market stays a bigger loss under a wider stop, and empty input is safe', () => {
  const rec = mk([[100, 50], [103, 40], [110, 20], [900, 1]], -5);
  const r = R.replayOne(rec, closed, 0.05, { stop: 15, grace: 0 });
  assert.equal(r.fired, true); assert.equal(r.bid, 20); assert.ok(r.pnl < -3);
  assert.match(R.build([], []), /none yet/);
});
