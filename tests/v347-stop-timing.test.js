'use strict';
const test = require('node:test'), assert = require('node:assert'), R = require('../scripts/stop-timing-report');
// rows: [t, spot, nowGap, kalshiGap, upBid, upAsk, downBid, downAsk, binance3s, ready]
const mk = (bids, gapEnd, id = 'a') => ({ type: 'marketrec', tradeId: id, side: 'UP', buyAtS: 100, rows: bids.map(([t, b], i) => [t, 0, 0, i === bids.length - 1 ? gapEnd : 0, b, b + 1, 0, 0, 0, 1]) });
const closed = (id = 'a') => ({ mode: 'live', type: 'closed', ts: '2026-12-07T10:00:00Z', tradeId: id, entry: 0.5, exit: 0.4, count: 10, pnl: -1.1, fees: 0.1, holdSeconds: 5, how: 'contract stop' });
const buy = (id = 'a') => ({ type: 'buy', tradeId: id, fee: 0.05 });
const pathFor = (id, s) => ({ type: 'path', tradeId: id, path: s.map(([t, b]) => [t, b, 0, 0]) });
test('fire uses the real path first, then the market record after the sale; grace delays unless emergency', () => {
  const rec = mk([[100, 50], [103, 40], [110, 44], [900, 99]], 5), real = [[0, 50], [3, 40]];
  assert.equal(R.fire(rec, 50, { stop: 10, grace: 0 }, real).src, 'real');
  assert.equal(R.fire(rec, 50, { stop: 10, grace: 10, emergency: 20 }, real).fired, false);
  assert.equal(R.fire(mk([[100, 50], [103, 28]], 0), 50, { stop: 10, grace: 10, emergency: 20 }, [[0, 50]]).src, 'record');
  assert.equal(R.fire(rec, 50, { stop: 10, grace: 0 }, [[0, 50], [3, 46]]).fired, false);
});
test('recovered trade is valued at the market result', () => {
  const rec = mk([[100, 50], [103, 40], [110, 52], [900, 99]], 5), real = [[0, 50], [3, 40]];
  const r = R.replayOne(rec, closed(), 0.05, { stop: 15, grace: 0 }, [[0, 50], [3, 40], [8, 52]]);
  assert.equal(r.fired, false); assert.equal(r.outcome, 'won'); assert.ok(Math.abs(r.pnl - (10 * 50 / 100 - 0.05)) < 1e-9); assert.ok(real);
});
test('calibration trusts a replay that matches the real stops and rejects one that does not', () => {
  const ledger = [], recs = [], paths = [];
  for (let i = 0; i < 6; i++) { const id = 't' + i; ledger.push(closed(id), buy(id)); recs.push(mk([[100, 50], [103, 40], [900, 99]], 5, id)); paths.push(pathFor(id, [[0, 50], [3, 40]])); }
  const ok = R.build(ledger, recs, { stops: [10, 15], grace: [10] }, paths, []);
  assert.match(ok, /6 stopped trades|6 of those with a saved market record/); assert.match(ok, /replay trusted/); assert.match(ok, /changes no rule/);
  const bad = R.build(ledger, recs, { stops: [10, 15], grace: [10] }, paths.map(p => pathFor(p.tradeId, [[0, 50], [3, 49]])), []);
  assert.match(bad, /REPLAY NOT TRUSTED/);
});
test('empty input and missing paths are safe', () => {
  assert.match(R.build([], []), /none yet/);
  assert.match(R.build([closed(), buy()], [mk([[100, 50]], 0)], {}, [], []), /none yet|no saved real bid path/);
});
test('live-stop option calibrates against the stop size really used', () => {
  const ledger = [], recs = [], paths = [];
  for (let i = 0; i < 6; i++) { const id = 'u' + i, c = { ...closed(id), exit: 0.35, pnl: -1.6 }; ledger.push(c, buy(id)); recs.push(mk([[100, 50], [103, 35], [900, 99]], 5, id)); paths.push(pathFor(id, [[0, 50], [3, 35]])); }
  const out = R.build(ledger, recs, { liveStop: 15, stops: [10], grace: [] }, paths, []);
  assert.match(out, /CALIBRATION: the 15c replay fires on 6 of 6/); assert.match(out, /replay trusted/); assert.match(out, /15c stop\s+n\s+6/);
});
