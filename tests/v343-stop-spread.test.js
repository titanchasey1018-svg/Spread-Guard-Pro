'use strict';
const test = require('node:test'), assert = require('node:assert'), R = require('../scripts/stop-spread-report');
const rec = (id, side, buyAtS, upBid, downBid) => ({ type: 'marketrec', tradeId: id, side, buyAtS, rows: [[buyAtS - 1, 0, 0, 0, upBid, upBid + 5, downBid, downBid + 5, 0, 1], [buyAtS, 0, 0, 0, upBid, upBid + 5, downBid, downBid + 5, 0, 1]] });
const T = (id, how, pnl, entry, extra = {}) => ({ mode: 'live', type: 'closed', ts: '2026-12-06T15:00:00Z', tradeId: id, how, pnl, entry, exit: entry - 0.12, side: 'UP', holdSeconds: 8, ...extra });
test('bid gap uses the bought side and the nearest second', () => {
  assert.equal(R.bidGap(rec('a', 'UP', 100, 55, 40), { entry: 0.62 }), 7); assert.ok(Math.abs(R.bidGap(rec('b', 'DOWN', 100, 55, 40), { entry: 0.45 }) - 5) < 1e-9);
  assert.ok(Number.isNaN(R.bidGap(null, { entry: 0.6 }))); assert.ok(Number.isNaN(R.bidGap({ rows: [[300, 0, 0, 0, 50]], buyAtS: 100, side: 'UP' }, { entry: 0.6 })));
});
test('report splits at the middle, lists stops, and leaves out missing values', () => {
  const ledger = [], recs = [];
  for (let i = 0; i < 8; i++) { const stop = i >= 4; ledger.push(T('t' + i, stop ? 'contract stop' : 'won', stop ? -2 : 2, 0.62, { entryVol: { impliedSpreadC: 2 + i } })); recs.push(rec('t' + i, 'UP', 100, stop ? 52 : 59, 40)); }
  ledger.push(T('nogap', 'won', 1, 0.6));
  const out = R.build(ledger, recs);
  assert.match(out, /9 closed Live trades, 4 contract stops/); assert.match(out, /8 of 9 trades have a bid gap/); assert.match(out, /EVERY CONTRACT STOP/); assert.match(out, /Stops within 10 seconds of the buy: 4 of 4/);
  assert.match(out, /stops\s+4 \(100%\)/); assert.match(R.build([], []), /none yet/);
});
test('too few trades are not split', () => { assert.match(R.build([T('x', 'won', 1, 0.6)], []), /too few to split/); });
