const test = require('node:test'), assert = require('node:assert');
const P = require('../path-recorder'), R = require('../scripts/index-compare-report');
const closed = (id, side, pnl, how) => ({ type: 'closed', mode: 'live', ts: '2026-12-06T12:00:00.000Z', tradeId: id, side, pnl, how });
const path = (id, rows) => ({ type: 'path', tradeId: id, path: rows });
test('recorder stores the Binance change as the ninth value, null when absent', () => {
  const o = { startedAt: 0 }; assert.ok(P.sample(o, { nowMs: 0, bid: 60, net: 0, binance: -3.456 }));
  assert.equal(o.path[0][8], -3.46); const q = { startedAt: 0 }; P.sample(q, { nowMs: 0, bid: 60, net: 0 }); assert.equal(q.path[0][8], null);
});
test('DOWN flips signs and the index disagreement on a spot-reversal exit is reported', () => {
  const led = [closed('a', 'yes', -3, 'spot reversal'), closed('b', 'no', 1, 'profit')];
  const paths = [path('a', [[0, 60, 0, 10, 12, 62, null, null, null], [20, 50, -300, -12, 4, 52, null, null, 5]]), path('b', [[0, 60, 0, -10, -8, 62, null, null, null]])];
  const t = R.prepare(led, paths); assert.equal(t.length, 2); assert.equal(t[1].first.cb, 10);
  const txt = R.build(led, paths);
  assert.match(txt, /did NOT agree/); assert.match(txt, /1 of 2 trades have it/);
});
test('no paths gives a plain empty report, nothing guessed', () => {
  assert.match(R.build([closed('a', 'yes', 1, 'x')], []), /0 Live trades/);
});
