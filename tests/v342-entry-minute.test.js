'use strict';
const test = require('node:test'), assert = require('node:assert'), R = require('../scripts/entry-minute-report');
const T = (m, pnl, extra = {}) => ({ mode: 'live', type: 'closed', ts: '2026-12-06T15:00:00Z', entryMin: m, pnl, entry: 0.62, ...extra });
test('groups by entry minute and flags small groups', () => {
  const out = R.build([T(1.2, 2), T(3.5, -2, { how: 'contract stop' }), T(6, 1), T(9.9, 1), T(11, -1), T(14.5, 3), T(null, 5)]);
  assert.match(out, /7 closed Live trades; 6 with a saved entry minute, 1 left out/);
  assert.match(out, /minutes 0 to 5\s+2 trades\s+1 won/); assert.match(out, /minutes 5 to 10\s+2 trades/); assert.match(out, /minutes 10 to 15\s+2 trades/);
  assert.match(out, /too early/); assert.match(out, /too thin/); assert.match(out, /stops 1/);
});
test('minute 15 and early buys land in the first and last groups, none yet message', () => {
  const out = R.build([T(-0.5, 1), T(15.5, 1)]);
  assert.match(out, /minutes 0 to 3\s+1 trades/); assert.match(out, /minutes 12 to 15\s+1 trades/);
  assert.match(R.build([]), /none yet/);
});
