'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const { sideChecks, ENTRY } = require('../cm150');
const base = { upPct: 80, dnPct: 20, upRise: 3, dnRise: -3, upAsk: 70, downAsk: 30, nowDiff: 20, remSec: 400 };
const win = sec => sideChecks('UP', { ...base, elapsedSec: sec, remSec: 900 - sec }).checks.find(c => /^Window/.test(c.label));
test('entry window is 8 to 10 minutes', () => {
  assert.equal(ENTRY.startSec, 480); assert.equal(ENTRY.endSec, 600);
});
test('window fails before 8 minutes and after 10 minutes', () => {
  assert.equal(win(300).pass, false);
  assert.equal(win(479).pass, false);
  assert.equal(win(601).pass, false);
});
test('window passes from 8 to 10 minutes', () => {
  assert.equal(win(480).pass, true);
  assert.equal(win(540).pass, true);
  assert.equal(win(600).pass, true);
});
test('server entry uses the same window', () => {
  const src = require('fs').readFileSync(require('path').join(__dirname, '..', 'server.js'), 'utf8');
  assert.match(src, /elapsedSec < Cm150\.ENTRY\.startSec \|\| elapsedSec > Cm150\.ENTRY\.endSec/);
});
