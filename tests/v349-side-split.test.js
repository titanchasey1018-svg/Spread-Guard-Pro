'use strict';
const test = require('node:test'), assert = require('node:assert'), R = require('../scripts/side-split-report');
let k = 0;
const T = (side, pnl, mode = 'live', ts = '2026-12-07T16:00:00Z', how = 'x', id = 'i' + (k++)) => ({ type: 'closed', mode, ts, tradeId: id, side, pnl, how, profile: 'p' });
const rec = (id, side, bidUp, bidDown, gap) => ({ type: 'marketrec', tradeId: id, side, buyAtS: 100, rows: [[100, 0, 0, 0, 50, 51, 50, 51], [900, 0, 0, gap, bidUp, 0, bidDown, 0]] });
test('winner needs a late record, a clear bid and the gap to agree', () => {
  assert.equal(R.marketWinner(rec('a', 'UP', 99, 1, 5), 'UP'), 'UP');
  assert.equal(R.marketWinner(rec('a', 'DOWN', 1, 99, -5), 'DOWN'), 'DOWN');
  assert.equal(R.marketWinner(rec('a', 'DOWN', 99, 1, 5), 'DOWN'), 'UP');
  assert.equal(R.marketWinner(rec('a', 'UP', 99, 1, -5), 'UP'), null);
  assert.equal(R.marketWinner({ rows: [[100, 0, 0, 5, 99, 0, 1, 0]] }, 'UP'), null);
  assert.equal(R.marketWinner(null, 'UP'), null);
});
test('luck figure is small for a clear gap, absent for tiny groups', () => {
  assert.ok(R.luck({ n: 40, w: 14 }, { n: 39, w: 23 }) < 0.06); assert.equal(R.luck({ n: 3, w: 1 }, { n: 40, w: 20 }), null);
});
test('report splits live by side, day and market direction and shows paper', () => {
  const L = [], recs = [];
  for (let i = 0; i < 6; i++) { const t = T('no', i < 2 ? 2 : -3, 'live', '2026-12-07T16:00:00Z', i > 3 ? 'contract stop' : 'x', 'd' + i); L.push(t); recs.push(rec('d' + i, 'DOWN', 99, 1, 5)); }
  for (let i = 0; i < 4; i++) { L.push(T('yes', 2, 'live', '2026-12-08T16:00:00Z', 'x', 'u' + i)); recs.push(rec('u' + i, 'UP', 99, 1, 5)); }
  L.push(T('no', -1, 'paper'), T('yes', 1, 'paper'));
  const out = R.build(L, recs, {});
  assert.match(out, /6 closed Live trades|10 closed Live trades, 2 Paper/); assert.match(out, /DOWN\s+n\s+6\s+won\s+2/); assert.match(out, /12-07 DOWN/); assert.match(out, /bought DOWN, market ended UP/);
  assert.match(out, /PAPER BY SIDE/); assert.match(out, /changes no rule/);
  assert.match(R.build([], []), /none yet/);
});
