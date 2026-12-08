'use strict';
const test = require('node:test'), assert = require('node:assert'), R = require('../scripts/looser-trail-replay'), PS = require('../scripts/profit-step-replay');
const bidAt = x => x <= 20 ? 58 + x * 1.35 : x <= 36 ? 85 - (x - 20) * 0.7 : x <= 41 ? 73.8 : Math.min(99, 73.8 + (x - 41) * 0.5);
const led = [{ type: 'closed', mode: 'live', ts: '2026-12-06T10:00:00.000Z', tradeId: 'w', side: 'yes', count: 15, entry: 0.58, exit: 0.74, pnl: 1.9, fees: 0.5, how: 'contract profit trailing exit', holdSeconds: 41 },
  { type: 'closed', mode: 'live', ts: '2026-12-06T11:00:00.000Z', tradeId: 'l', side: 'yes', count: 15, entry: 0.58, exit: 0.5, pnl: -2, fees: 0.5, how: 'contract stop', holdSeconds: 10 }];
const pathRows = id => ({ type: 'path', tradeId: id, path: Array.from({ length: id === 'w' ? 42 : 11 }, (_, x) => [x, Math.round(id === 'w' ? bidAt(x) : 58 - x), 0, 30, null, null, null, 40]) });
const rec = (endUp = true) => ({ type: 'marketrec', tradeId: 'w', side: 'yes', buyAtS: 100, rows: [...Array.from({ length: 800 }, (_, i) => [100 + i, 0, 0, 5, Math.round(bidAt(i)), Math.round(bidAt(i)) + 1, 20, 21]), [900, 0, 0, endUp ? 5 : -5, endUp ? 99 : 1, 0, endUp ? 1 : 99, 0]] });
test('extension adds the market record bid after the real sale and settles at the result', () => {
  const T = PS.prepare(led, [pathRows('w'), pathRows('l')], [], {}), w = T.find(t => t.c.tradeId === 'w'), ex = R.extend(w, rec());
  assert.ok(ex.extended); assert.ok(ex.g.length > w.g.length + 100); assert.ok(ex.g[ex.g.length - 1][0] > 700);
  assert.ok(Math.abs(R.settleNet(w, true) - ((1 - 0.58) * 15 - w.entryFee)) < 1e-9); assert.ok(R.settleNet(w, false) < -8);
});
test('a looser trail rides a recovering dip to settlement while the real rule sells in it', () => {
  const T = PS.prepare(led, [pathRows('w'), pathRows('l')], [], {}), w = T.find(t => t.c.tradeId === 'w'), ex = R.extend(w, rec());
  const real = R.play(w, ex.g, true, { keep: PS.flat(0.70) }), loose = R.play(w, ex.g, true, { keep: PS.flat(0.50) });
  assert.ok(real.sold && real.x < 60); assert.equal(loose.sold, false); assert.ok(loose.net > real.net + 1);
  const bad = R.play(w, ex.g, false, { keep: PS.flat(0.50) }); assert.ok(bad.net < -8, 'a market that turns costs the full loss');
});
test('report counts used and left out trades and prints both views', () => {
  const out = R.build(led, [pathRows('w'), pathRows('l')], [], [rec()], {});
  assert.match(out, /LOOSER TRAIL REPLAY/); assert.match(out, /used 1; left out: not a profit exit or held trade 1/); assert.match(out, /ALL USED TRADES/); assert.match(out, /MATCHES THE REAL SALE/);
  assert.match(out, /keep 50% of the peak\s+result/); assert.match(out, /no profit trail, 10c contract stop only/); assert.match(out, /changes no rule/);
  assert.match(R.build(led, [pathRows('w')], [], [], {}), /no saved market record 1/);
});
