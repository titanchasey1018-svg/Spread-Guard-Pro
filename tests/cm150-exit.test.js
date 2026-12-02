'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const { step, paperFill } = require('../cm150-exit');
const feeFor = (count, p) => Math.ceil(0.07 * count * p * (1 - p) * 100) / 100;
// Real clocks are never 0 (the server treats a 0 timestamp as unset).
const T0 = 1_000_000;
const mk = (o = {}) => ({ count: 10, avg: 0.60, fee: 0, ...o });
const net = (bid, o = mk()) => ((bid / 100) - o.avg) * o.count - o.fee - feeFor(o.count, bid / 100);
// Feed [timeMs, bidCents] ticks; returns the first sell as { at, hit } or null.
function run(open, ticks, flags = {}) {
  for (const [t, bid] of ticks) {
    const hit = step(open, { side: 'UP', bidCents: bid, feeFn: feeFor, nowMs: T0 + t, ...flags });
    if (hit) return { at: t, hit };
  }
  return null;
}

test('prices used by these tests sit on the right side of each line', () => {
  assert.ok(net(80) > 1.5 && net(76) < 1.5 && net(76) > 0.75);
  assert.ok(net(68) <= 0.75 && net(70) > 0.75 && net(70) < 1.5);
  assert.ok(net(62) <= 0.10 && net(62) > -1.25 && net(48) <= -1.25 && net(52) > -1.25);
});
test('no bid means hold and no timers run', () => {
  const o = mk();
  assert.equal(run(o, [[0, NaN], [1000, 0], [2000, undefined]]), null);
  assert.equal(o.peakRealNet, undefined);
});
test('fees and entry fee are included in net', () => {
  const o = mk({ fee: 0.5 });
  step(o, { side: 'UP', bidCents: 80, feeFn: feeFor, nowMs: T0 });
  assert.equal(o.peakRealNet, net(80, o));
  assert.ok(o.peakRealNet < net(80, mk()));
});
test('barrier arms at +$1.50 peak and sells after 3.0s at or below the barrier', () => {
  const o = mk();
  const r = run(o, [[0, 80], [1000, 76], [2000, 76], [2900, 76], [3000, 76]], { fastDrop: false });
  assert.ok(o.cm150Armed);
  assert.equal(r.at, 3000);
  assert.match(r.hit.reason, /\+\$1\.50 Barrier/);
  assert.equal(r.hit.exitKind, 'contract-profit');
});
test('barrier does not sell before 3.0s', () => {
  const o = mk();
  assert.equal(run(o, [[0, 80], [1000, 76], [2000, 76], [2900, 76]], { fastDrop: false }), null);
});
test('barrier timer resets when the bid recovers above $1.50', () => {
  const o = mk();
  assert.equal(run(o, [[0, 80], [1000, 76], [2000, 76], [2500, 80], [3500, 76], [4500, 76], [5400, 76]], { fastDrop: false }), null);
  assert.equal(o.cm150BreachMs, 2900);
});
test('barrier never arms below a +$1.50 peak', () => {
  const o = mk();
  run(o, [[0, 70], [1000, 70]]);
  assert.ok(!o.cm150Armed);
});
test('fast-drop sells at once when armed and net falls to +$0.75 or less', () => {
  const o = mk();
  const r = run(o, [[0, 80], [100, 68]]);
  assert.equal(r.at, 100);
  assert.match(r.hit.reason, /Fast-Drop/);
});
test('fast-drop sells on a $0.50 drop within 1.2s of the peak', () => {
  const o = mk();
  const r = run(o, [[0, 80], [1000, 74]]);
  assert.match(r.hit.reason, /Fast-Drop/);
});
test('the same $0.50 drop more than 1.2s after the peak is not fast-drop', () => {
  const o = mk();
  const r = run(o, [[0, 80], [1000, 80], [2300, 74]]);
  assert.equal(r, null);
});
test('fast-drop off falls back to the 3s barrier timer', () => {
  const o = mk();
  assert.equal(run(o, [[0, 80], [100, 68], [1000, 68]], { fastDrop: false }), null);
  const r = run(o, [[2000, 68], [3000, 68], [4000, 68]], { fastDrop: false });
  assert.match(r.hit.reason, /\+\$1\.50 Barrier/);
});
test('break-even lock: after a +$0.75 peak, sells after 2.0s near zero', () => {
  const o = mk();
  const r = run(o, [[0, 70], [1000, 62], [2000, 62], [3000, 62]]);
  assert.ok(o.cm150BeArmed && !o.cm150Armed);
  assert.equal(r.at, 2000);
  assert.match(r.hit.reason, /Break-Even/);
});
test('break-even lock does nothing when switched off', () => {
  const o = mk();
  assert.equal(run(o, [[0, 70], [1000, 62], [2000, 62], [3000, 62], [4000, 62]], { breakEven: false }), null);
});
test('break-even lock does not arm without a +$0.75 peak', () => {
  const o = mk();
  assert.equal(run(o, [[0, 62], [1000, 62], [2000, 62], [3000, 62]]), null);
});
test('stop: sells after 3.0s at or below -$1.25', () => {
  const o = mk();
  const r = run(o, [[0, 48], [1000, 48], [2000, 48], [3000, 48]]);
  assert.equal(r.at, 3000);
  assert.match(r.hit.reason, /-\$1\.25 Stop/);
  assert.equal(r.hit.exitKind, 'contract-loss');
});
test('stop timer resets when the bid recovers', () => {
  const o = mk();
  assert.equal(run(o, [[0, 48], [1000, 48], [2000, 48], [2500, 52], [3500, 48], [4500, 48], [5400, 48]]), null);
});
test('stop does nothing when switched off', () => {
  const o = mk();
  assert.equal(run(o, [[0, 48], [1000, 48], [2000, 48], [3000, 48], [9000, 48]], { stop: false }), null);
});
test('a long gap between ticks counts as at most 1.0s', () => {
  const o = mk();
  assert.equal(run(o, [[0, 48], [60000, 48], [120000, 48]]), null);
  assert.equal(o.cm150StopMs, 2000);
});
test('paper slippage: buys fill higher, sells fill lower, default 1c', () => {
  assert.equal(paperFill(60, 'buy', undefined), 61);
  assert.equal(paperFill(60, 'sell', undefined), 59);
  assert.equal(paperFill(60, 'buy', 2), 62);
  assert.equal(paperFill(60, 'sell', 0), 60);
});
test('paper slippage is capped and stays a valid price', () => {
  assert.equal(paperFill(99, 'buy', 1), 99);
  assert.equal(paperFill(1, 'sell', 1), 1);
  assert.equal(paperFill(60, 'buy', 50), 65);
  assert.equal(paperFill(60, 'buy', -3), 60);
  assert.ok(Number.isNaN(paperFill(NaN, 'buy', 1)));
});

test('v273: the barrier trails the peak, so a big winner does not give back to +$1.50', () => {
  const o = mk({ count: 18, avg: 0.55 });
  // Climb high, then fall to a bid whose net is above $1.50 but below 85% of the peak.
  const hi = 90, mid = 80;
  assert.ok(net(hi, o) * 0.85 > net(mid, o) && net(mid, o) > 1.5);
  const hit = run(o, [[0, hi], [1000, hi], [2000, mid], [3000, mid], [4000, mid], [5500, mid]]);
  assert.ok(hit, 'should sell on the trailing floor');
  assert.equal(hit.hit.exitKind, 'contract-profit');
  assert.match(hit.hit.reason, /floor/);
});
test('v273: a small peak still uses the +$1.50 floor', () => {
  const o = mk();
  assert.equal(Math.max(1.5, Math.round(1.6 * 0.85 * 100) / 100), 1.5);
  assert.ok(net(78) > 1.5 && net(78) * 0.85 < 1.5);
  run(o, [[0, 78], [1000, 78]]);
  assert.equal(o.cm150Barrier, 1.5);
});
test('v279: trail keeps 85% of the peak', () => {
  const { TRAIL_KEEP } = require('../cm150-exit');
  assert.equal(TRAIL_KEEP, 0.85);
  const o = mk({ count: 18, avg: 0.55 });
  run(o, [[0, 90], [1000, 90]]);
  assert.equal(o.cm150Barrier, Math.round(o.peakRealNet * 0.85 * 100) / 100);
});
