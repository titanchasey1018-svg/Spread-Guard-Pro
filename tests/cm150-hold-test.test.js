const test = require('node:test'); const assert = require('node:assert/strict'); const fs = require('fs'); const path = require('path');
const { step } = require('../cm150-exit');
const src = fs.readFileSync(path.join(__dirname, '..', 'server.js'), 'utf8');
const feeFor = (c, p) => Math.ceil(0.07 * c * p * (1 - p) * 100) / 100;
test('v280: server leaves stop and break-even lock off unless a setting is true', () => {
  assert.match(src, /breakEven: b\.settings\?\.cm150BreakEvenEnabled === true/);
  assert.match(src, /stop: b\.settings\?\.cm150StopEnabled === true/);
});
test('v280: with stop and break-even off, a deep loss is held, not sold', () => {
  const o = { count: 13, avg: 0.70, fee: 0 };
  let hit = null;
  for (let t = 1; t <= 12 && !hit; t++) hit = step(o, { side: 'UP', bidCents: 55, feeFn: feeFor, nowMs: 1e6 + t * 1000, breakEven: false, stop: false });
  assert.equal(hit, null);
});
test('v280: the barrier still sells a winner with the others off', () => {
  const o = { count: 18, avg: 0.55, fee: 0 };
  let hit = null; const ticks = [[0, 90], [1000, 90], [2000, 80], [3000, 80], [4000, 80], [5500, 80]];
  for (const [t, b] of ticks) { hit = hit || step(o, { side: 'UP', bidCents: b, feeFn: feeFor, nowMs: 1e6 + t, breakEven: false, stop: false }); }
  assert.ok(hit && /Barrier/.test(hit.reason));
});
