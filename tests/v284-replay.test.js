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
test('never-green section reports gap change toward the bought side and the spread, and skips green trades', () => {
  const lose = mk([[0, 60, -20, 40, 40, 62], [31, 50, -300, 10, 10, 54], [61, 40, -500, -20, -20, 48], [130, 30, -700, -50, -50, 36]], { pnl: -9.9 });
  const down = mk([[0, 60, -20, -40, -40, 62], [61, 50, -300, -10, -10, 55]], { side: 'no', pnl: 2 });
  const green = mk([[0, 60, 0, 40, 40, 62], [5, 70, 200, 40, 40, 72]], { pnl: 2 });
  const ng = R.replay([lose, down, green]).neverGreen;
  assert.equal(ng.n, 2);
  const l = ng.rows.find(r => r.outcome === 'LOSS');
  assert.equal(l.gapAtBuy, 40); assert.equal(l.change60s, -30); assert.equal(l.change120s, -60); assert.equal(l.worstGapChange, -90); assert.equal(l.spreadAtBuy, 2); assert.equal(l.spreadMax, 8);
  const w = ng.rows.find(r => r.outcome === 'WIN');
  assert.equal(w.gapAtBuy, 40); assert.equal(w.change60s, 0);
  assert.match(R.text(R.replay([lose, down])), /NEVER-GREEN TRADES/);
});
test('never-green section reports exchange spread and All vs target changes from the first recorded value', () => {
  const t = mk([[0, 60, -20, 40, 40, 62, 5, 30], [31, 50, -300, 10, 10, 54, 9, 10], [61, 40, -500, -20, -20, 48, 14, -20], [130, 30, -700, -50, -50, 36, 20, -40]], { pnl: -9.9 });
  const r = R.replay([t]).neverGreen.rows[0];
  assert.equal(r.xsChange60s, 4); assert.equal(r.xsChange120s, 9); assert.equal(r.xsWorst, 15);
  assert.equal(r.allChange60s, -20); assert.equal(r.allChange120s, -50); assert.equal(r.allWorst, -70);
  assert.match(R.text(R.replay([t])), /exch spread change/);
});
test('late spot reversal fires only in the last 2 minutes and sells at the saved net', () => {
  // bought 8.5 min in (510s), so 390s remain at the buy; the last 120s start at t=270s.
  const early = mk([[0, 60, 0, 40, 40], [60, 55, -200, -40, -40], [100, 50, -300, -40, -40]], { entryMin: 8.5, pnl: -9.9 });
  const late = mk([[0, 60, 0, -40, -40], [200, 100, 413, -100, -100], [300, 100, 413, 50, 50], [304, 100, 413, 60, 60], [310, 12, -830, 60, 60]], { entryMin: 8.5, side: 'no', pnl: -8.43 });
  const none = mk([[0, 60, 0, 40, 40], [5, 60, 0, 40, 40]], { entryMin: null });
  const rep = R.replay([early, late, none]).rules.find(x => x.label.startsWith('LATE spot reversal, $10'));
  assert.equal(rep.fired, 1); assert.equal(rep.replayOnFired, 4.13); assert.equal(rep.actualOnFired, -8.43); assert.equal(rep.same, 1); assert.equal(rep.skipped, 1);
});

test('v291 groups trades by Eastern hour and session of the buy time', () => {
  const sell = Date.UTC(2026, 11, 4, 15, 0, 0); // 10:00 ET
  const a = mk([[0, 60, 0, 0, 0], [5, 60, 0, 0, 0]], { entryAt: sell - 60000, pnl: 2 });
  const b = mk([[0, 60, 0, 0, 0], [5, 60, 0, 0, 0]], { entryAt: sell - 60000, pnl: -1 });
  const c = mk(null, { entryAt: null });
  const bt = R.replay([a, b, c]).byTime;
  assert.equal(bt.n, 2); assert.equal(bt.noTime, 1);
  assert.deepEqual(bt.hours, [{ hour: 9, n: 2, wins: 1, pnl: 1 }]);
  assert.equal(bt.sessions.find(s => s.label.startsWith('morning')).n, 2);
  assert.match(R.text(R.replay([a, b, c])), /RESULTS BY BUY TIME/);
});
test('v291 reads the buy time from the saved history rows', () => {
  const ts = R.trades([{ tradeId: 'x', at: 1000000, holdSeconds: 100, pnl: 1 }]);
  assert.equal(ts[0].entryAt, 900000);
});
