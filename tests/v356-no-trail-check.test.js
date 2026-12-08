'use strict';
const test = require('node:test'), assert = require('node:assert'), C = require('../scripts/no-trail-check'), L = require('../scripts/looser-trail-replay'), PS = require('../scripts/profit-step-replay');
const bidAt = x => x <= 20 ? 58 + x * 1.35 : x <= 36 ? 85 - (x - 20) * 0.7 : x <= 41 ? 73.8 : Math.min(99, 73.8 + (x - 41) * 0.5);
const led = [{ type: 'closed', mode: 'live', ts: '2026-12-06T10:00:00.000Z', tradeId: 'w', side: 'yes', count: 15, entry: 0.58, exit: 0.74, pnl: 1.9, fees: 0.5, how: 'contract profit trailing exit', holdSeconds: 41 }];
const path = { type: 'path', tradeId: 'w', path: Array.from({ length: 42 }, (_, x) => [x, Math.round(bidAt(x)), 0, 30, null, null, null, 40]) };
const rec = { type: 'marketrec', tradeId: 'w', side: 'yes', buyAtS: 100, rows: [...Array.from({ length: 800 }, (_, i) => [100 + i, 0, 0, 5, Math.round(bidAt(i)), Math.round(bidAt(i)) + 1, 20, 21]), [900, 0, 0, 5, 99, 0, 1, 0]] };
test('collect exposes the used trades and a shaved bid makes the stop run harsher', () => {
  const c = L.collect(led, [path], [], [rec], {}); assert.equal(c.U.length, 1);
  const u = c.U[0], a = L.play(u.t, u.g, u.win, { stop: 10 }), b = L.play(u.t, u.g, u.win, { stop: 10, shave: 30 });
  assert.equal(a.sold, false); assert.ok(b.sold, 'a 30c shave trips the stop'); assert.ok(b.net < a.net);
});
test('report prints side, halves, concentration, harsher run and per-trade lines', () => {
  const out = C.build(led, [path], [], [rec], {});
  for (const re of [/NO-TRAIL CHECK/, /UP\s+1 trades/, /earlier half/, /later half/, /without the biggest 3/, /harsher run/, /per trade/, /held to the end, won/, /changes no rule/]) assert.match(out, re);
  assert.match(C.build(led, [path], [], [], {}), /no saved market record 1/);
});
