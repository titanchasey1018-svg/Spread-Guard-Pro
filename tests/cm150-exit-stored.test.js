'use strict';
// Regression: the exit phase acts on b.guardDecision. The Crowd Momentum exit block returns
// early, so it must store its decision itself or stops and barriers are never executed.
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const src = fs.readFileSync(require('node:path').join(__dirname, '..', 'server.js'), 'utf8');
const a = src.indexOf('if (isCrowdMomentum150Profile(b) && b.open) {\n    const hit = Cm150Exit.step');
const block = src.slice(a, src.indexOf('\n  }\n', a));

test('Crowd Momentum exit block stores its decision before returning', () => {
  assert.ok(a > 0, 'block found');
  assert.match(block, /b\.guardDecision = d;/);
  assert.ok(block.indexOf('b.guardDecision = d;') < block.lastIndexOf('return d;'));
});
test('MONITOR_EXIT still sells from b.guardDecision', () => {
  assert.match(src, /if \(b\.guardDecision\?\.action === 'SELL'\)/);
});
