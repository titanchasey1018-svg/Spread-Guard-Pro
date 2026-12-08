'use strict';
const test = require('node:test'), assert = require('node:assert'), fs = require('node:fs'), path = require('node:path'), LT = require('../live-trial'), { step } = require('../cm150-exit');
const feeFor = (c, p) => Math.ceil(0.07 * c * p * (1 - p) * 100) / 100, read = f => fs.readFileSync(path.join(__dirname, '..', f), 'utf8');
const trial = o => ({ settings: { mode: 'live' }, liveTrial: { on: true, realBook: true, ...o } });
test('no trail is off by default, needs the contract stop, and other saves keep it', () => {
  assert.equal(LT.parseOptions({}, {}).options.noTrail, false);
  assert.ok(LT.parseOptions({ noTrail: true }, { realBook: true }).error, 'refused without the contract stop');
  assert.equal(LT.parseOptions({ noTrail: true }, { realBook: true, contractStop: true }).options.noTrail, true);
  assert.equal(LT.parseOptions({ stopSize: 10 }, { realBook: true, contractStop: true, noTrail: true }).options.noTrail, true);
  assert.ok(LT.parseOptions({ contractStop: false }, { realBook: true, contractStop: true, noTrail: true }).error, 'stop cannot go off while no trail is on');
  assert.equal(LT.parseOptions({ contractStop: false, noTrail: false }, { realBook: true, contractStop: true, noTrail: true }).options.noTrail, false);
  assert.equal(LT.parseOptions({ noTrail: 'yes' }, { realBook: true, contractStop: true }).options.noTrail, false);
});
test('noTrailOn needs an active trial, real-book exits, the stop and the flag', () => {
  assert.equal(LT.noTrailOn(trial({ contractStop: true, noTrail: true })), true);
  assert.equal(LT.noTrailOn(trial({ contractStop: true })), false);
  assert.equal(LT.noTrailOn(trial({ noTrail: true })), false);
  assert.equal(LT.noTrailOn({ liveTrial: null }), false);
});
test('with noTrail the barrier never sells a winner that falls back, with it off the barrier still does', () => {
  const ticks = [[0, 90], [1000, 90], [2000, 80], [3000, 80], [4000, 80], [5500, 80], [7000, 80]];
  const run = noTrail => { const o = { count: 18, avg: 0.55, fee: 0 }; let hit = null; for (const [t, b] of ticks) hit = hit || step(o, { side: 'UP', bidCents: b, feeFn: feeFor, nowMs: 1e6 + t, breakEven: true, stop: false, noTrail }); return { hit, o }; };
  assert.ok(run(false).hit && /Barrier|Fast-Drop/.test(run(false).hit.reason));
  const r = run(true); assert.equal(r.hit, null); assert.ok(r.o.peakRealNet > 1.5, 'the peak is still recorded');
});
test('with noTrail spot reversal still sells', () => {
  const o = { count: 18, avg: 0.55, fee: 0 }; let hit = null;
  for (let t = 0; t <= 4; t++) hit = hit || step(o, { side: 'UP', bidCents: 60, feeFn: feeFor, nowMs: 1e6 + t * 1000, spotReversal: true, spotGap: -15, noTrail: true });
  assert.ok(hit && /Spot-Reversal/.test(hit.reason));
});
test('server, state and page carry the switch', () => {
  const s = read('server.js'), a = read('public/app.js'), h = read('public/index.html');
  assert.match(s, /noTrail: LiveTrial\.noTrailOn\(b\)/); assert.match(s, /noTrail: b\.liveTrial\.noTrail === true/);
  assert.match(h, /id="noTrailToggle"/); assert.match(a, /noTrailToggle/); assert.match(a, /contractStop: false, noTrail: false/);
});
