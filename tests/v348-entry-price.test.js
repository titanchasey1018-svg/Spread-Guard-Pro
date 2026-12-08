'use strict';
const test = require('node:test'), assert = require('node:assert'), R = require('../scripts/entry-price-report');
const T = (entry, pnl, side = 'yes', how = 'contract profit trailing exit', ts = '2026-12-07T16:00:00Z') => ({ mode: 'live', type: 'closed', ts, tradeId: 'x' + Math.random(), entry: entry / 100, pnl, side, how });
test('groups by entry price and side with break-even win rate', () => {
  const L = [T(58, 2), T(58, -2, 'no', 'contract stop'), T(64, 1.5), T(64, -3, 'no', 'contract stop'), T(64, -3, 'yes', 'contract stop'), T(68, -3, 'no', 'contract stop')];
  const out = R.build(L, { edges: [59, 62, 65] });
  assert.match(out, /up to 59c\s+n\s+2\s+won\s+1 \(\s*50%\)/); assert.match(out, /63 to 65c\s+n\s+3/); assert.match(out, /66c and up\s+n\s+1/);
  assert.match(out, /DOWN\s+n\s+3/); assert.match(out, /break-even win rate 50%/); assert.match(out, /changes no rule/);
  const s = R.stats([T(60, 3), T(60, -1)].map(c => ({ c, pnl: c.pnl }))); assert.ok(Math.abs(s.be - 0.25) < 1e-9);
});
test('since and until select trades; excluded and empty are safe', () => {
  const L = [T(60, 1, 'yes', 'x', '2026-12-07T10:00:00Z'), T(60, -1, 'yes', 'x', '2026-12-07T20:00:00Z')];
  assert.match(R.build(L, { since: '2026-12-07T15:00:00Z' }), /\(1 closed Live trades/); assert.match(R.build(L, { until: '2026-12-07T15:00:00Z' }), /\(1 closed Live trades/);
  assert.match(R.build([], {}), /none yet/); assert.match(R.build([T(60, 1), { ...T(60, 1), mode: 'paper' }], {}), /\(1 closed/);
});
