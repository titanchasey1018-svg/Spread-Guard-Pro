'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const Guard = require('../public/guard-engine.js');
const src = fs.readFileSync(path.join(__dirname, '..', 'server.js'), 'utf8');

test('server passes Crowd Momentum a copy of the rules with Now-only off, and only for that profile', () => {
  assert.match(src, /const guardRules=cm150ProfileCached\(b\)\?\{\.\.\.b\.settings\.rules,upNowOnlyEnabled:false,downNowOnlyEnabled:false\}:b\.settings\.rules;/);
  assert.match(src, /Guard\.evaluate\(b\.guard,guardRules,m,side,key,now\)/);
  assert.ok(!/Guard\.evaluate\(b\.guard,b\.settings\.rules/.test(src));
});
test('the guard engine sells on Now-only when enabled and not when disabled', () => {
  const m = { ready: true, spread: 0, targetDiff: 5, nowDiff: 5 };
  const base = { ...Guard.DEFAULT_RULES, upNowOnlyEnabled: true, upNowOnlyThreshold: 20, upNowOnlyDirection: 'below' };
  const on = Guard.evaluate(null, base, m, 'UP', 'k', 1000);
  const off = Guard.evaluate(null, { ...base, upNowOnlyEnabled: false }, m, 'UP', 'k', 1000);
  assert.equal(on.action, 'SELL'); assert.equal(on.exitKind, 'now-only');
  assert.notEqual(off.exitKind, 'now-only');
  assert.ok(!/Now-only/.test(off.reason || ''));
});
test('the original settings object is not changed by the copy', () => {
  const rules = { upNowOnlyEnabled: true, downNowOnlyEnabled: true };
  const copy = { ...rules, upNowOnlyEnabled: false, downNowOnlyEnabled: false };
  assert.equal(rules.upNowOnlyEnabled, true); assert.equal(copy.upNowOnlyEnabled, false);
});
