'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs'); const path = require('path');
const R = require('../trade-replay');
const mk = (p, o = {}) => ({ id: 'a' + Math.random(), pnl: 1, entry: 0.6, side: 'yes', tally: 'unknown', exit: 'settled', path: p, ...o });
test('a stop fires only after 3 seconds below the level, and prices at the saved net', () => {
  const t = mk([[0, 60, -50, 0, 0], [1, 40, -350, 0, 0], [4.5, 40, -360, 0, 0], [9, 90, 200, 0, 0]], { pnl: 2 });
  const r = R.replay([t]).rules.find(x => x.label.startsWith('stop at -$3'));
  assert.equal(r.fired, 1); assert.equal(r.replayOnFired, -3.5); assert.equal(r.change, -5.5);
});
test('a dip that recovers inside 3 seconds does not fire', () => {
  const t = mk([[0, 60, -50, 0, 0], [1, 40, -350, 0, 0], [2.5, 60, -50, 0, 0], [9, 90, 200, 0, 0]]);
  assert.equal(R.replay([t]).rules.find(x => x.label.startsWith('stop at -$3')).fired, 0);
});
test('a rule that would hold past the saved path is unknown, not guessed', () => {
  const t = mk([[0, 60, 0, 0, 0], [5, 80, 300, 0, 0], [8, 76, 250, 0, 0]], { exit: '+$1.50 Barrier' });
  const r = R.replay([t]).rules.find(x => x.label.startsWith('barrier keeps 50%'));
  assert.equal(r.unknown, 1); assert.equal(r.decided, 0);
});
test('spot reversal respects the bought side and skips rows with no spot', () => {
  const up = mk([[0, 60, 0, 30, 30], [1, 50, -100, -30, -30], [5, 50, -120, -30, -30]]);
  const dn = mk([[0, 60, 0, -30, -30], [1, 50, -100, 30, 30], [5, 50, -120, 30, 30]], { side: 'no' });
  const none = mk([[0, 60, 0, null, null], [5, 60, 0, null, null]]);
  const r = R.replay([up, dn, none]).rules.find(x => x.label.startsWith('spot reversal, $25'));
  assert.equal(r.fired, 2); assert.equal(r.skipped, 1);
});
test('trades without a path are left out and counted', () => {
  const rep = R.replay([mk(null), mk([[0, 60, 0, 0, 0], [5, 60, 0, 0, 0]])]);
  assert.equal(rep.noPath, 1); assert.equal(rep.pathTrades, 1);
});
test('the endpoint is read-only and wired', () => {
  const s = fs.readFileSync(path.join(__dirname, '..', 'server.js'), 'utf8');
  assert.match(s, /\/api\/trade-replay' && req\.method === 'GET'/);
  assert.doesNotMatch(fs.readFileSync(path.join(__dirname, '..', 'trade-replay.js'), 'utf8'), /require\('(fs|http|https|net)'\)/);
});
test('never-green bail fires only before the trade has been green', () => {
  const never = mk([[0, 60, 0, 30, 30], [1, 50, -100, -30, -30], [5, 50, -120, -30, -30]], { pnl: -9.9 });
  const green = mk([[0, 60, 0, 30, 30], [1, 70, 200, 30, 30], [2, 50, -100, -30, -30], [6, 50, -120, -30, -30]], { pnl: 2.4 });
  const r = R.replay([never, green]).rules.find(x => x.label.startsWith('never-green bail: peak under +$0.50, spot $10'));
  assert.equal(r.fired, 1); assert.equal(r.firedWereWins, 0); assert.equal(r.replayOnFired, -1); assert.equal(r.same, 1);
});
