'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { build, label } = require('../price-snapshot');
test('builds the four figures from the market snapshot and the Kalshi snapshot', () => {
  const s = build({ ready: true, spread: 2.214, targetDiff: 8.89, nowDiff: 6.68 }, { nowDiff: 9.36 }, 1000);
  assert.deepEqual(s, { spread: 2.21, all: 8.89, now: 6.68, kalshi: 9.36, at: 1000 });
  assert.equal(label(s), 'Exchange spread +$2.21 · All vs target +$8.89 · Now vs target +$6.68 · Kalshi Now vs target +$9.36');
});
test('negative values show a minus sign', () => {
  assert.match(label(build({ ready: true, spread: -1, targetDiff: -50, nowDiff: -40 }, { nowDiff: -30 }, 1)), /All vs target -\$50\.00/);
});
test('a missing figure is n/a, never guessed', () => {
  const s = build({ ready: true, spread: 1, targetDiff: 2, nowDiff: 3 }, null, 1);
  assert.equal(s.kalshi, null);
  assert.match(label(s), /Kalshi Now vs target n\/a/);
});
test('no snapshot when the market feed is not ready or has no figures', () => {
  assert.equal(build({ ready: false, spread: 1 }, null, 1), null);
  assert.equal(build(null, null, 1), null);
  assert.equal(build({ ready: true }, null, 1), null);
  assert.equal(label(null), 'prices not available');
});
test('server logs prices at entry and at each sell, and saves them on the trade row', () => {
  const src = fs.readFileSync(path.join(__dirname, '..', 'server.js'), 'utf8');
  assert.match(src, /Entry prices \(/);
  assert.match(src, /Exit prices \(/);
  assert.match(src, /entryPrices:o\.entryPrices/);
  assert.match(src, /exitPrices:exitPricesNow/);
});
