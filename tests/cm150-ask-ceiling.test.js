'use strict';
const test = require('node:test'); const assert = require('node:assert');
const { sideChecks, ENTRY } = require('../cm150');
const base = { elapsedSec: 500, remSec: 400, upPct: 70, dnPct: 30, upRise: 3, dnRise: 3, spotAgree: true, nowDiff: 40 };
const askOk = (ask, side = 'UP') => sideChecks(side, { ...base, ...(side === 'UP' ? { upAsk: ask } : { downAsk: ask, nowDiff: -40, dnPct: 70, upPct: 30 }) }).checks.find(c => /ask/.test(c.label)).pass;
test('ask ceiling is 69c and the floor is unchanged', () => { assert.strictEqual(ENTRY.maxAsk, 69); assert.strictEqual(ENTRY.minAsk, 48); });
test('69c passes, 70c and 78c do not, on both sides', () => {
  for (const s of ['UP', 'DOWN']) { assert.ok(askOk(69, s)); assert.ok(askOk(48, s)); assert.ok(!askOk(70, s)); assert.ok(!askOk(78, s)); assert.ok(!askOk(47, s)); }
});
