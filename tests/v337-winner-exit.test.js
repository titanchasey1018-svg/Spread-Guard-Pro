const test = require('node:test'), assert = require('node:assert');
const R = require('../scripts/winner-exit-report');
const rows = (bidEnd, gapEnd, endT = 899) => { const r = []; for (let t = 0; t <= endT; t += 1) r.push([t, 0, 0, t === endT ? gapEnd : 10, 50 + (t > 540 ? 20 : 0), 0, 0, 0, 0]); r[r.length - 1][4] = bidEnd; return r; };
const rec = (id, side, rs) => ({ type: 'marketrec', ts: '2026-12-06T20:15:00Z', ticker: 'M', tradeId: id, side, buyAtS: 500, rows: rs });
const cl = (id, pnl, hold = 40) => ({ type: 'closed', mode: 'live', ts: '2026-12-06T20:12:00Z', tradeId: id, pnl, how: 'profit', holdSeconds: hold, entry: 0.5, exit: 0.6, count: 10 });
const buy = (id, fee) => ({ type: 'buy', mode: 'live', tradeId: id, fee });
test('winner whose market won: hold pays more; numbers use the buy fee only', () => {
  const a = R.analyse(rec('a', 'UP', rows(100, 30)), cl('a', 0.8), 0.2);
  assert.equal(a.outcome, 'won'); assert.equal(a.sold, 540); assert.equal(Math.round(a.holdPnl * 100) / 100, 4.8); assert.ok(a.diff > 0); assert.equal(a.peakAfter, 100);
});
test('loser that went to zero; DOWN uses its own bid and flips the gap', () => {
  const rs = rows(2, 30).map(r => r.slice()); // DOWN contract bid is column 6
  const d = rs.map(r => { const x = r.slice(); x[6] = x[4]; return x; });
  const a = R.analyse(rec('d', 'DOWN', d), cl('d', -2), 0.2); assert.equal(a.outcome, 'lost'); assert.ok(a.holdPnl < -4.7);
});
test('unclear, early-ending and fee-less trades are left out, never guessed', () => {
  assert.ok(R.analyse(rec('a', 'UP', rows(60, 30)), cl('a', 1), 0.2).unclear);
  assert.ok(R.analyse(rec('a', 'UP', rows(100, -30)), cl('a', 1), 0.2).unclear);
  assert.ok(R.analyse(rec('a', 'UP', rows(100, 30, 600)), cl('a', 1), 0.2).unclear);
  assert.equal(R.analyse(rec('a', 'UP', rows(100, 30)), cl('a', 1), NaN).noFee, true);
  assert.ok(R.analyse(rec('a', 'UP', rows(100, 30)), { ...cl('a', 1), holdSeconds: null }, 0.2).skip);
});
test('report text: totals, counted trades, early warning, and empty case', () => {
  const t = R.build([rec('a', 'UP', rows(100, 30)), rec('b', 'UP', rows(60, 30))], [cl('a', 0.8), cl('b', 0.5), buy('a', 0.2)]);
  assert.match(t, /2 saved markets/); assert.match(t, /1 of 2 trades are clear enough/); assert.match(t, /fewer than 15/); assert.match(t, /not in totals/);
  assert.match(R.build([], []), /none yet/);
});
