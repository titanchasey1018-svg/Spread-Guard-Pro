'use strict';
// Regression: the entry check runs inside step(), where the main loop has already
// set b.busy = true. Testing b.busy there blocks every Crowd Momentum buy.
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const src = fs.readFileSync(require('node:path').join(__dirname, '..', 'server.js'), 'utf8');
const body = fn => { const a = src.indexOf(`function ${fn}(`); const e = src.indexOf('\nfunction ', a + 10); return src.slice(a, e).replace(/^\s*\/\/.*$/gm, ''); };

test('the loop does set busy around step()', () => {
  assert.match(src, /b\.busy = true;\s*try \{ await step\(b\)/);
});
test('Crowd Momentum entry check does not depend on b.busy', () => {
  assert.doesNotMatch(body('evaluateCrowdMomentum150Entry'), /\bbusy\b/);
});
test('decision log does not depend on b.busy', () => {
  assert.doesNotMatch(body('cm150Diag'), /\bbusy\b/);
});
