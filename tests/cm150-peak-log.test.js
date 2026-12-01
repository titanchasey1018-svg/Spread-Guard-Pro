'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { step } = require('../cm150-exit');
const T = require('../trade-log');
const feeFor = (count, p) => Math.ceil(0.07 * count * p * (1 - p) * 100) / 100;
const T0 = 1_000_000;
const tick = (o, t, bid) => step(o, { side: 'DOWN', bidCents: bid, feeFn: feeFor, nowMs: T0 + t });

test('each arming is noticed once, with the peak and time', () => {
  const o = { count: 10, avg: 0.60, fee: 0 };
  tick(o, 0, 62); assert.equal(o.cm150Notice, undefined);
  tick(o, 500, 70);
  assert.match(o.cm150Notice, /break-even lock armed \(DOWN\)/); assert.equal(o.cm150BeArmedAt, T0 + 500);
  o.cm150Notice = null;
  tick(o, 900, 71); assert.equal(o.cm150Notice, null);
  tick(o, 1400, 80);
  assert.match(o.cm150Notice, /\+\$1\.50 barrier armed \(DOWN\): peak \+\$/); assert.equal(o.cm150ArmedAt, T0 + 1400);
  o.cm150Notice = null;
  tick(o, 1900, 82); assert.equal(o.cm150Notice, null);
});
test('a jump straight past +$1.50 arms both and reports the barrier', () => {
  const o = { count: 10, avg: 0.60, fee: 0 };
  tick(o, 0, 85);
  assert.equal(o.cm150BeArmed, true); assert.equal(o.cm150Armed, true);
  assert.match(o.cm150Notice, /barrier armed/);
});
test('arming does not change any sell decision', () => {
  const o = { count: 10, avg: 0.60, fee: 0 };
  assert.equal(tick(o, 0, 80), null);
  assert.ok(tick(o, 600, 66)); // fast-drop: net below +0.75
});
test('trade log groups trades by profit peak, old rows are unknown', () => {
  const row = (o) => ({ mode: 'paper', pnl: 1, fees: 0.1, entry: 0.6, entryMin: 5.5, count: 10, how: 'x', exitReason: 'x', tradeId: Math.random() + '', ...o });
  const r = T.report([row({ cm150Peak: 0.3, pnl: -1.25 }), row({ cm150Peak: 1.2, pnl: -0.1 }), row({ cm150Peak: 2.2, pnl: 0.5 }), row({ cm150Peak: 3.4, pnl: 2.5 }), row({})]);
  const g = l => r.byPeak.find(x => x.label === l);
  assert.equal(g('peak <0.75').n, 1); assert.equal(g('peak 0.75-1.50').n, 1);
  assert.equal(g('peak 1.50-2.50').pnl, 0.5); assert.equal(g('peak 2.50+').n, 1); assert.equal(g('unknown').n, 1);
  assert.match(T.text(r), /BY PROFIT PEAK/);
});
test('partial sells keep the highest peak of the trade', () => {
  const a = { mode: 'paper', pnl: 1, fees: 0, entry: 0.6, entryMin: 5, count: 5, how: 'x', tradeId: 'z', cm150Peak: 1.1 };
  const r = T.report([a, { ...a, cm150Peak: 2.0 }]);
  assert.equal(r.byPeak.find(x => x.label === 'peak 1.50-2.50').n, 1);
});
test('server logs the notice and saves the peak on both kinds of trade row', () => {
  const src = fs.readFileSync(path.join(__dirname, '..', 'server.js'), 'utf8');
  assert.match(src, /if \(b\.open\.cm150Notice\) \{ addLog\(b, b\.open\.cm150Notice, 'info'\); b\.open\.cm150Notice = null; \}/);
  assert.equal((src.match(/cm150Peak:/g) || []).length, 2);
});
