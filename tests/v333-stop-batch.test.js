const test = require('node:test'), assert = require('node:assert');
const R = require('../scripts/stop-batch-report');
const cl = (id, ts, side, entry, exit, pnl, how, hold) => ({ type: 'closed', mode: 'live', ts, tradeId: id, side, entry, exit, pnl, how, holdSeconds: hold, count: 10, fees: 0.1 });
const path = (id, s) => ({ type: 'path', tradeId: id, path: s.map(([t, b]) => [t, b, 0, 0, 0, null, null, null]) });
test('needs a Start time', () => { assert.match(R.build([], [], [], {}), /--since/); });
test('before and after, exits, stop exits, winners that touched the stop line', () => {
  const led = [cl('a', '2026-12-06T10:00:00Z', 'yes', 0.6, 0.5, -3, 'spot-reversal exit', 30),
    cl('b', '2026-12-06T15:00:00Z', 'yes', 0.6, 0.5, -1.2, 'contract stop', 20), cl('c', '2026-12-06T15:30:00Z', 'yes', 0.6, 0.7, 1, 'profit', 40)];
  const paths = [path('b', [[0, 60], [5, 50]]), path('c', [[0, 60], [5, 49], [5.4, 62], [30, 70]])];
  const t = R.build(led, paths, [], { since: '2026-12-06T14:00:00Z' });
  assert.match(t, /before .*trades +1/); assert.match(t, /since .*trades +2/); assert.match(t, /contract stop +n +1/);
  assert.match(t, /bought 60c +sold 50c/); assert.match(t, /1 winner\(s\) dipped/); assert.match(t, /about 0.4s/); assert.match(t, /too early/);
});
test('belowSeconds', () => { assert.equal(R.belowSeconds([[0, 60], [2, 50], [5, 60]], 50), 3); assert.equal(R.belowSeconds([[0, 60]], 50), null); });
