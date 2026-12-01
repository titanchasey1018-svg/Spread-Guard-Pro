'use strict';
// The exit phase acts on b.guardDecision, never on the return value of updateExitDecision.
// Any `return` that skips the store silently drops that exit. These tests read server.js.
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const src = fs.readFileSync(path.join(__dirname, '..', 'server.js'), 'utf8');

function functionBody(name) {
  const start = src.indexOf(`function ${name}(`);
  assert.ok(start >= 0, `${name} not found`);
  const open = src.indexOf('{', src.indexOf(')', start));
  let depth = 0, i = open, inStr = null, esc = false;
  for (; i < src.length; i++) {
    const c = src[i];
    if (inStr) { if (esc) esc = false; else if (c === '\\') esc = true; else if (c === inStr) inStr = null; continue; }
    if (c === '"' || c === "'" || c === '`') { inStr = c; continue; }
    if (c === '/' && src[i + 1] === '/') { i = src.indexOf('\n', i); continue; }
    if (c === '{') depth++;
    if (c === '}' && --depth === 0) break;
  }
  return src.slice(open, i + 1);
}
const body = functionBody('updateExitDecision');
const lines = body.split('\n');
// Returns that hand back a decision (an object or d) rather than a bare value.
const returns = [];
lines.forEach((l, i) => { if (/\breturn\s*(\{|d\b)/.test(l)) returns.push({ line: l, i }); });
// A return is stored when the store sits on the same line, or in the previous 2 lines.
const stored = r => /b\.guardDecision\s*=/.test([lines[r.i - 2], lines[r.i - 1], r.line].join('\n'));
const find = re => returns.filter(r => re.test(r.line));

test('the function has the decision returns this test knows about', () => {
  assert.ok(returns.length >= 5, `expected at least 5 decision returns, found ${returns.length}`);
});
test('Crowd Momentum exit stores its decision before returning (fixed in v263)', () => {
  const cm = returns.filter(r => /^\s*return d;\s*$/.test(r.line) && /Cm150|cm150|guardDecision = d/.test(lines.slice(r.i - 6, r.i).join('\n')));
  assert.ok(cm.length >= 1);
  assert.ok(cm.every(stored));
});
test('the normal end of the function stores its decision', () => {
  const last = returns.at(-1);
  assert.ok(stored(last), last.line);
});
test('SmoothScore pure-profile exit stores its SELL before returning (fixed in v271)', () => {
  const i = body.indexOf('if(smoothPureExitHit&&');
  assert.ok(i >= 0, 'SmoothScore exit block not found');
  const block = body.slice(i, body.indexOf('return d;', i) + 9);
  assert.match(block, /b\.guardDecision=d/);
  assert.match(block, /d\.exitKind='smooth-score'/);
});
test('SmoothScore exit leaves Crowd Momentum to its own exits', () => {
  assert.match(body, /smoothPureExitHit&&!isCrowdMomentum150Profile\(b\)/);
});
test('2-Minute Warning bailout SELL is stored before returning', { todo: 'Open defect found in the v269 audit: this return skips the store, so the bailout never sells.' }, () => {
  const r = find(/two-min-bailout/);
  assert.equal(r.length, 1);
  assert.ok(stored(r[0]), '2-Minute bailout return does not store b.guardDecision');
});
test('2-Minute Warning HOLD decisions are stored so a stale decision cannot linger', { todo: 'Open defect found in the v269 audit: both HOLD returns skip the store.' }, () => {
  const r = find(/2-Min Warning (DATA_UNAVAILABLE|bailout OFF)/);
  assert.equal(r.length, 2);
  assert.ok(r.every(stored));
});
test('no new unstored decision return appears without review', () => {
  const unstored = returns.filter(r => !stored(r)).map(r => r.line.trim().slice(0, 60));
  assert.equal(unstored.length, 3, 'Unstored decision returns changed. Known: three 2-Minute Warning returns.\n' + unstored.join('\n'));
});
test('the exit phase reads b.guardDecision, not the return value', () => {
  const mon = src.slice(src.indexOf("case 'MONITOR_EXIT'"), src.indexOf("case 'MONITOR_EXIT'") + 6000);
  assert.match(mon, /b\.guardDecision/);
  assert.match(src, /updateExitDecision\(b,metrics,side,Date\.now\(\)\);/); // return value ignored at the call site
});
