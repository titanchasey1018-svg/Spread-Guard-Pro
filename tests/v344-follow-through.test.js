'use strict';
const test = require('node:test'), assert = require('node:assert'), R = require('../scripts/follow-through-report');
const rec = (id, side, g0, g10, b0, b10) => ({ type: 'marketrec', tradeId: id, side, buyAtS: 100, rows: [[100, 0, g0, 0, b0, 0, b0, 0, 0, 1], [110, 0, g10, 0, b10, 0, b10, 0, 0, 1]] });
const T = (id, pnl, hold, how = 'x') => ({ mode: 'live', type: 'closed', ts: '2026-12-06T15:00:00Z', tradeId: id, pnl, holdSeconds: hold, how });
test('signs follow-through by side and flags quick exits', () => {
  const a = R.measure(rec('a', 'UP', 10, 40, 60, 66), T('a', 1, 200), 10), b = R.measure(rec('b', 'DOWN', 10, 40, 60, 66), T('b', 1, 200), 10), c = R.measure(rec('c', 'UP', 10, 40, 60, 66), T('c', -2, 6), 10);
  assert.equal(a.spot, 30); assert.equal(b.spot, -30); assert.equal(a.bid, 6); assert.equal(c.early, true); assert.equal(R.measure(null, T('z', 1, 5), 10), null);
});
test('report keeps quick exits, splits the rest, and handles small samples', () => {
  const ledger = [], recs = [];
  for (let i = 0; i < 8; i++) { const win = i >= 4; ledger.push(T('t' + i, win ? 2 : -2, 100)); recs.push(rec('t' + i, 'UP', 0, win ? 60 + i : 5 + i, 50, win ? 58 : 48)); }
  ledger.push(T('q', -2.2, 6, 'contract stop')); recs.push(rec('q', 'UP', 0, 0, 50, 40));
  const out = R.build(ledger, recs, { at: [10] });
  assert.match(out, /sold or ended before 10s:\s+n\s+1\s+won 0/); assert.match(out, /still open at 10s: n 8/); assert.match(out, /won\s+4 \(100%\)/); assert.match(out, /not usable as an entry rule/);
  assert.match(R.build([T('x', 1, 50)], [], { at: [10] }), /AT 10 SECONDS/); assert.match(R.build([], []), /none yet/);
});
