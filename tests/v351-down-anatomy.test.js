'use strict';
const test = require('node:test'), assert = require('node:assert'), R = require('../scripts/down-anatomy-report');
let k = 0;
const C = (side, pnl, entry = 0.62, how = 'x', id = 'i' + (k++)) => ({ type: 'closed', mode: 'live', ts: '2026-12-08T16:00:00Z', tradeId: id, side, pnl, entry, how, holdSeconds: 30 });
// rows: [t, spot, nowGap, kalshiGap, upBid, upAsk, downBid, downAsk]
const rec = (id, side, gapAtBuy, endUp) => ({ type: 'marketrec', tradeId: id, side, buyAtS: 100, rows: [[40, 100, 0, 0, 50, 51, 50, 51], [100, 90, -10, gapAtBuy, 40, 42, 60, 62], [110, 88, -12, gapAtBuy, 38, 40, 63, 64], [900, 0, 0, endUp ? 5 : -5, endUp ? 99 : 1, 0, endUp ? 1 : 99, 0]] });
test('features read the buy row, side-signed gaps and the 10 s follow-through', () => {
  const f = R.features(rec('a', 'DOWN', -8, false), 'DOWN');
  assert.equal(f.buyAtS, 100); assert.equal(f.kGap, 8); assert.equal(f.nGap, 10); assert.equal(f.spread, 2); assert.equal(f.after10, 3); assert.equal(f.pre60, 10);
  const u = R.features(rec('a', 'UP', -8, false), 'UP'); assert.equal(u.kGap, -8); assert.equal(u.after10, -2);
  assert.ok(Number.isNaN(R.features(null, 'UP').kGap));
});
test('report compares winners and losers, splits DOWN and lists skipped markets', () => {
  const L = [], recs = [];
  for (let i = 0; i < 10; i++) { const c = C('no', i < 4 ? 2 : -3, 0.6 + i / 100, i > 7 ? 'contract stop' : 'x', 'd' + i); L.push(c); recs.push(rec('d' + i, 'DOWN', -i, i % 2 === 0)); }
  for (let i = 0; i < 9; i++) { L.push(C('yes', i < 6 ? 2 : -3, 0.62, 'x', 'u' + i)); recs.push(rec('u' + i, 'UP', i, true)); }
  L.push({ type: 'event', kind: 'down-paused', ticker: 'T1', ts: '2026-12-08T17:00:00Z' }, { type: 'event', kind: 'down-paused', ticker: 'T2', ts: '2026-12-08T17:20:00Z' });
  const nb = [{ type: 'nobuyrec', ticker: 'T1', rows: [[900, 0, 0, -5, 1, 0, 99, 0]] }];
  const out = R.build(L, recs, {}, nb);
  assert.match(out, /19 closed Live trades: 9 UP, 10 DOWN/); assert.match(out, /DOWN won/); assert.match(out, /price paid/);
  assert.match(out, /DOWN TRADES SPLIT/); assert.match(out, /UP at or below same cut/); assert.match(out, /DOWN BUYS BY HOW THE MARKET ENDED/);
  assert.match(out, /SKIPPED BY PAUSE DOWN  \(2\)/); assert.match(out, /ended DOWN 1 .*unclear or not saved 1/); assert.match(out, /changes no rule/);
  assert.match(R.build([], [], {}, []), /none yet/);
  assert.match(R.build(L.slice(0, 3), recs, { since: '2027-01-01T00:00:00Z' }, []), /none yet/);
});
