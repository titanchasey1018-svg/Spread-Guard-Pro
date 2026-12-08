'use strict';
const test = require('node:test'), assert = require('node:assert'), LT = require('../live-trial');
const trial = o => ({ settings: { mode: 'live' }, liveTrial: { on: true, ...o } });
test('pause DOWN is off by default and only turns on when asked', () => {
  const d = LT.parseOptions({}, {}); assert.equal(d.options.pauseDown, false);
  assert.equal(LT.parseOptions({ pauseDown: true }, {}).options.pauseDown, true);
  assert.equal(LT.parseOptions({ pauseDown: 'yes' }, {}).options.pauseDown, false);
  assert.equal(LT.parseOptions({ stopSize: 10 }, { pauseDown: true }).options.pauseDown, true); // other saves keep it
  assert.equal(LT.parseOptions({ pauseDown: false }, { pauseDown: true }).options.pauseDown, false);
});
test('downPaused needs an active trial and the flag', () => {
  assert.equal(LT.downPaused(trial({ pauseDown: true })), true);
  assert.equal(LT.downPaused(trial({})), false);
  assert.equal(LT.downPaused({ liveTrial: null }), false);
  assert.equal(LT.downPaused({ settings: { mode: 'live' }, liveTrial: { on: false, pauseDown: true } }), false); assert.equal(LT.downPaused({ settings: { mode: 'paper' }, liveTrial: { on: true, pauseDown: true } }), false);
});
test('server blocks DOWN buys in the trial gate and exposes the option', () => {
  const src = require('node:fs').readFileSync(require('node:path').join(__dirname, '..', 'server.js'), 'utf8');
  assert.match(src, /side === 'DOWN' && LiveTrial\.downPaused\(b\)/); assert.match(src, /pauseDown: b\.liveTrial\.pauseDown === true/);
  const gate = src.indexOf("LiveTrial.downPaused(b)"), ceil = src.indexOf('LiveTrial.buyAllowed(Number(side'); assert.ok(gate > 0 && gate < ceil);
});
