const test = require('node:test'); const assert = require('node:assert');
const { sideChecks, ENTRY } = require('../cm150');
const base = { elapsedSec: 500, remSec: 400, upPct: 70, dnPct: 30, upRise: 3, dnRise: 3, upAsk: 60, downAsk: 40, spotAgree: true };
const spot = (nd, side = 'UP') => sideChecks(side, { ...base, nowDiff: nd }).checks.find(c => /^Spot/.test(c.label)).pass;
test('spot cushion is 25', () => assert.strictEqual(ENTRY.spotCushion, 25));
test('UP needs more than +25', () => { assert.ok(!spot(25)); assert.ok(!spot(12)); assert.ok(spot(26)); });
test('DOWN needs below -25', () => { assert.ok(!spot(-25, 'DOWN')); assert.ok(!spot(-12, 'DOWN')); assert.ok(spot(-26, 'DOWN')); });
