'use strict';
const test = require('node:test'), assert = require('node:assert'), R = require('../scripts/fair-value-report');
const mk = (ticker, gap300, endUp, strike = 100000) => ({ type: 'marketrec', ticker, strike, rows: [[300, 0, gap300, 0, 50, 51, 50, 51], [600, 0, gap300, 0, 50, 51, 50, 51], [900, 0, 0, endUp ? 5 : -5, endUp ? 99 : 1, 0, endUp ? 1 : 99, 0]] });
test('approximate fair rises with the gap and with less time left', () => {
  assert.ok(R.approxFair(30, 100000, 600) > 50); assert.ok(R.approxFair(-30, 100000, 600) < 50);
  assert.ok(R.approxFair(30, 100000, 120) > R.approxFair(30, 100000, 600)); assert.ok(Number.isNaN(R.approxFair(30, 100000, 3)));
  assert.ok(Math.abs(R.approxFair(0, 100000, 300) - 50) < 0.1);
});
test('markets keep clear results only and bought records win', () => {
  const M = R.markets([mk('A', 20, true)], [{ type: 'nobuyrec', ticker: 'A', rows: [[900, 0, 0, -5, 1, 0, 99, 0]] }, { type: 'nobuyrec', ticker: 'B', rows: [[100, 0, 0, 0, 50, 0, 50, 0]] }]);
  assert.equal(M.length, 1); assert.equal(M[0].win, 'UP');
});
test('report shows calibration, gap bands, trades with a journal reading and skips the rest', () => {
  const recs = []; for (let i = 0; i < 6; i++) recs.push(mk('U' + i, 40, true), mk('D' + i, -40, false));
  const L = [
    { type: 'buy', mode: 'live', tradeId: 't1', ticker: 'U0', ts: '2026-12-08T16:00:00Z' }, { type: 'closed', mode: 'live', tradeId: 't1', side: 'yes', pnl: 2, ts: '2026-12-08T16:01:00Z' },
    { type: 'buy', mode: 'live', tradeId: 't2', ticker: 'U1', ts: '2026-12-08T16:20:00Z' }, { type: 'closed', mode: 'live', tradeId: 't2', side: 'yes', pnl: -3, ts: '2026-12-08T16:21:00Z' }];
  const J = [{ ts: '2026-12-08T16:00:02Z', market: 'U0', fv: { upFair: 90, downFair: 10, upEdge: 20, downEdge: -5 } }];
  const out = R.build(L, recs, [], J, {});
  assert.match(out, /12 saved markets with a clear result; 50% ended UP/); assert.match(out, /FAIR UP PRICE \(APPROXIMATE/); assert.match(out, /15 and below is DOWN/);
  assert.match(out, /UP gap 40\+/); assert.match(out, /DOWN gap 40\+/);
  assert.match(out, /1 trades with a journal reading within 5 s of the buy, 1 without/); assert.match(out, /UP fair 85c and up\s+n\s+1\s+won\s+1/); assert.match(out, /UP edge 15c and up/);
  assert.match(out, /changes no rule/); assert.match(R.build([], [], [], [], {}), /no saved markets/);
});
