'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const { smoothStep, entrySide } = require('../cm150');

test('smoothing does not depend on how often it is called', () => {
  const run = calls => {
    let s = smoothStep(null, 'T', 50, 50, 0);
    for (let i = 1; i <= calls; i++) s = smoothStep(s, 'T', 80, 20, 1000 * (i / calls));
    return s;
  };
  const a = run(1), b = run(10), c = run(50);
  assert.ok(Math.abs(a.up - b.up) < 1e-9 && Math.abs(b.up - c.up) < 1e-9);
});
test('repeated reads in the same millisecond change nothing', () => {
  let s = smoothStep(null, 'T', 50, 50, 1000);
  const once = smoothStep(s, 'T', 90, 10, 1000);
  assert.equal(once.up, 50);
});
test('smoothing moves toward the raw value but does not jump', () => {
  let s = smoothStep(null, 'T', 50, 50, 0);
  s = smoothStep(s, 'T', 100, 0, 1000);
  assert.ok(s.up > 50 && s.up < 100);
  assert.ok(s.upSlow > 50 && s.upSlow < s.up);
});
test('new market resets the score', () => {
  let s = smoothStep(null, 'A', 90, 10, 0);
  s = smoothStep(s, 'B', 40, 60, 5000);
  assert.equal(s.up, 40);
});
const base = { upPct: 66, dnPct: 30, upRise: 2.5, dnRise: -2.5, upAsk: 62, downAsk: 38, nowDiff: 20 };
test('UP buys on a real rise with spot agreeing', () => assert.equal(entrySide(base), 'UP'));
test('no buy at high scores with no rise (the v256 chase)', () => {
  assert.equal(entrySide({ ...base, upPct: 80, upRise: 0 }), null);
  assert.equal(entrySide({ ...base, upPct: 100, upRise: 0 }), null);
});
test('no buy at a saturated score even if still rising', () => assert.equal(entrySide({ ...base, upPct: 99, upRise: 3 }), null));
test('no buy below 60 or on a small rise', () => {
  assert.equal(entrySide({ ...base, upPct: 58 }), null);
  assert.equal(entrySide({ ...base, upRise: 1.9 }), null);
});
test('price range is enforced', () => {
  assert.equal(entrySide({ ...base, upAsk: 47 }), null);
  assert.equal(entrySide({ ...base, upAsk: 79 }), null);
  assert.equal(entrySide({ ...base, upAsk: NaN }), null);
});
test('spot must agree unless turned off', () => {
  assert.equal(entrySide({ ...base, nowDiff: 3 }), null);
  assert.equal(entrySide({ ...base, nowDiff: -20 }), null);
  assert.equal(entrySide({ ...base, nowDiff: 3, spotAgree: false }), 'UP');
});
test('DOWN mirrors UP', () => {
  const d = { upPct: 30, dnPct: 66, upRise: -2.5, dnRise: 2.5, upAsk: 38, downAsk: 62, nowDiff: -20 };
  assert.equal(entrySide(d), 'DOWN');
  assert.equal(entrySide({ ...d, dnPct: 80, dnRise: 0 }), null);
  assert.equal(entrySide({ ...d, nowDiff: 20 }), null);
});
test('the side must lead the other side', () => assert.equal(entrySide({ ...base, dnPct: 70 }), null));

const { sideChecks } = require('../cm150');
test('matrix checklist agrees with the buy decision', () => {
  const cases = [base, { ...base, upRise: 0 }, { ...base, upAsk: 90 }, { ...base, nowDiff: 1 }, { ...base, upPct: 99, upRise: 3 },
    { ...base, nowDiff: 3, spotAgree: false }, { upPct: 30, dnPct: 66, upRise: -2, dnRise: 2.5, upAsk: 38, downAsk: 62, nowDiff: -20 }];
  for (const c of cases) {
    const u = sideChecks('UP', c).allPass, d = sideChecks('DOWN', c).allPass;
    assert.equal(entrySide(c), u ? 'UP' : d ? 'DOWN' : null);
  }
});
test('matrix window check only appears when timing is given', () => {
  assert.equal(sideChecks('UP', base).checks.some(c => /Window/.test(c.label)), false);
  const w = sideChecks('UP', { ...base, elapsedSec: 200, remSec: 700 });
  assert.equal(w.allPass, false);
  assert.equal(sideChecks('UP', { ...base, elapsedSec: 500, remSec: 400 }).allPass, true);
  assert.equal(sideChecks('UP', { ...base, elapsedSec: 500, remSec: 60 }).allPass, false);
});
test('spot check is dropped when spot-agree is off', () => {
  assert.equal(sideChecks('UP', { ...base, spotAgree: false }).checks.some(c => /Spot/.test(c.label)), false);
});

const { nearMiss } = require('../cm150');
test('nearMiss names the single failing check', () => {
  const t = nearMiss({ ...base, upRise: 1.4 });
  assert.match(t, /UP blocked by UP rise/);
  assert.match(t, /\+1\.4/);
});
test('nearMiss says ALL PASS, and flags a busy bot', () => {
  assert.match(nearMiss(base), /UP ALL PASS(?! but)/);
  assert.match(nearMiss(base, { busy: true }), /ALL PASS but bot busy/);
});
test('nearMiss is silent when nothing is close', () => {
  assert.equal(nearMiss({ upPct: 40, dnPct: 40, upRise: 0, dnRise: 0, upAsk: 20, downAsk: 90, nowDiff: 0 }), null);
});
test('nearMiss never disagrees with entrySide', () => {
  for (const c of [base, { ...base, upRise: 0 }, { ...base, upAsk: 90 }]) {
    const t = nearMiss(c) || '';
    assert.equal(/UP ALL PASS/.test(t), entrySide(c) === 'UP');
  }
});
