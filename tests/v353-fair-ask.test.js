'use strict';
const test = require('node:test'), assert = require('node:assert'), R = require('../scripts/fair-ask-report');
// rows: [t, spot, nowGap, kalshiGap, upBid, upAsk, downBid, downAsk]
const mk = (ticker, gap, endUp, upAsk = 60, downAsk = 42, strike = 100000) => ({ type: 'marketrec', ticker, tradeId: 'T' + ticker, side: 'yes', buyAtS: 600, strike, rows: [[300, 0, gap, 0, upAsk - 1, upAsk, downAsk - 1, downAsk], [600, 0, gap, 0, upAsk - 1, upAsk, downAsk - 1, downAsk], [780, 0, gap, 0, upAsk - 1, upAsk, downAsk - 1, downAsk], [900, 0, 0, endUp ? 5 : -5, endUp ? 99 : 1, 0, endUp ? 1 : 99, 0]] });
test('observations pair each side with its own ask and the result', () => {
  const O = R.obs([{ rec: mk('A', 40, true), win: 'UP' }]);
  assert.equal(O.length, 6); const u = O.find(o => o.side === 'UP' && o.t === 600), d = O.find(o => o.side === 'DOWN' && o.t === 600);
  assert.equal(u.ask, 60); assert.equal(u.win, true); assert.equal(d.ask, 42); assert.equal(d.win, false); assert.ok(u.fair > 50 && Math.abs(u.fair + d.fair - 100) < 0.2);
});
test('hold to the end is win share times 100 minus average ask', () => {
  const s = R.stat([{ ask: 60, win: true }, { ask: 60, win: false }, { ask: 60, win: true }, { ask: 60, win: true }]); assert.equal(s.n, 4); assert.equal(s.hold, 15);
});
test('report prints ask bands, edge bands, the ceiling view, the forecast check and trades', () => {
  const recs = []; for (let i = 0; i < 8; i++) recs.push(mk('M' + i, i % 2 ? 40 : -40, i % 2 === 1));
  const L = [{ type: 'closed', mode: 'live', tradeId: 'TM1', side: 'yes', pnl: 2, ts: '2026-12-08T16:00:00Z' }, { type: 'closed', mode: 'live', tradeId: 'none', side: 'no', pnl: -3, ts: '2026-12-08T16:10:00Z' }];
  const out = R.build(L, recs, [], {});
  assert.match(out, /FAIR AGAINST ASK REPORT  \(8 saved markets/); assert.match(out, /UP ask 56 to 69c/); assert.match(out, /hold to the end/); assert.match(out, /AT OR UNDER 69c ONLY/);
  assert.match(out, /WHICH PRICE FORECASTS UP BETTER/); assert.match(out, /1 trades with a saved market record and ask, 1 without/); assert.match(out, /changes no rule/);
  assert.match(R.build([], [], [], {}), /no saved markets/);
});
