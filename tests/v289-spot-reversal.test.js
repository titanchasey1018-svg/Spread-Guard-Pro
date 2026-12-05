'use strict';
const test = require('node:test'); const assert = require('node:assert/strict');
const fs = require('fs'); const path = require('path');
const X = require('../cm150-exit'); const R = require('../trade-replay'); const TL = require('../trade-log');
const fee = () => 0.1;
const mk = () => ({ count: 14, avg: 0.6, fee: 0.2 });
const run = (o, side, gap, t, on = true) => X.step(o, { side, bidCents: 70, feeFn: fee, nowMs: t, fastDrop: true, breakEven: false, stop: false, spotReversal: on, spotGap: gap });
test('UP sells after 3s with the spot more than $10 below the target, and not before', () => {
  const o = mk(); let r = null;
  for (let t = 0; t <= 2000; t += 1000) r = run(o, 'UP', -12, 1000 + t); assert.equal(r, null);
  r = run(o, 'UP', -12, 4000); assert.ok(r && r.action === 'SELL' && /Spot-Reversal/.test(r.reason) && r.exitKind === 'contract-loss');
});
test('DOWN sells on the other side of the target', () => {
  const o = mk(); let r = null;
  for (let t = 0; t <= 3000; t += 1000) r = run(o, 'DOWN', 11, 1000 + t); assert.ok(r && /Spot-Reversal/.test(r.reason));
});
test('inside the cushion, on the right side, or with a missing spot never sells and resets the clock', () => {
  for (const [side, gap] of [['UP', -10], ['UP', 40], ['DOWN', 10], ['DOWN', -40], ['UP', null], ['UP', NaN]]) {
    const o = mk(); let r = null; for (let t = 0; t <= 6000; t += 1000) r = run(o, side, gap, 1000 + t); assert.equal(r, null, side + gap);
  }
  const o = mk(); run(o, 'UP', -20, 1000); run(o, 'UP', -20, 2000); run(o, 'UP', -20, 3000); run(o, 'UP', null, 4000);
  assert.equal(o.cm150SpotMs, 0); assert.equal(run(o, 'UP', -20, 5000), null);
});
test('off means off', () => { const o = mk(); let r = null; for (let t = 0; t <= 6000; t += 1000) r = run(o, 'UP', -50, 1000 + t, false); assert.equal(r, null); });
test('the server enables it only for Crowd Momentum in Paper or the capped Live trial, and the log names the exit', () => {
  const s = fs.readFileSync(path.join(__dirname, '..', 'server.js'), 'utf8');
  assert.match(s, /_srOn = isCrowdMomentum150Profile\(b\) && !!b\.open && \(b\.settings\?\.mode === 'paper' \|\| LiveTrial\.active\(b\)\) && b\.settings\?\.cm150SpotReversalEnabled !== false/);
  assert.equal(TL.exitKind({ exitReason: 'Crowd Momentum Spot-Reversal (UP): x' }), 'spot-reversal');
});
const mkT = (p, pnl) => ({ id: Math.random(), pnl, entry: 0.6, side: 'yes', tally: 'unknown', exit: 'x', path: p });
test('not-green checkpoint compares winners and losers at the same moment and leaves out green trades', () => {
  const win = mkT([[0, 60, -20, 40, 40], [30, 58, -60, 30, 30], [70, 70, 50, 38, 38], [130, 99, 200, 60, 60]], 2.4);
  const lose = mkT([[0, 60, -20, 40, 40], [30, 55, -90, 20, 20], [70, 45, -300, 0, 0], [130, 20, -700, -60, -60]], -9.9);
  const green = mkT([[0, 60, 0, 40, 40], [20, 70, 200, 40, 40], [130, 70, 200, 40, 40]], 2.4);
  const c = R.replay([win, lose, green]).notGreenAt.find(x => x.seconds === 60);
  assert.equal(c.n, 2); assert.equal(c.wins.n, 1); assert.equal(c.losses.n, 1);
  assert.equal(c.wins.gapChange, -10); assert.equal(c.losses.gapChange, -20); assert.equal(c.losses.bidChange, -5);
  assert.match(R.text(R.replay([win, lose, green])), /STILL NOT GREEN AT A CHECKPOINT/);
});
test('the checkpoint section prints how many trades each figure rests on and flags groups under 5', () => {
  const withNew = [[0, 60, -20, 40, 40, 62, 5, 30], [30, 55, -90, 20, 20, 56, 8, 10], [70, 45, -300, 0, 0, 46, 9, -5], [130, 20, -700, -60, -60, 21, 12, -40]];
  const old = [[0, 60, -20, 40, 40], [30, 58, -60, 30, 30], [70, 70, 50, 38, 38], [130, 99, 200, 60, 60]];
  const rep = R.replay([mkT(withNew, -9.9), mkT(old, 2.4)]);
  const c = rep.notGreenAt.find(x => x.seconds === 60);
  assert.equal(c.losses.counts.allChange, 1); assert.equal(c.wins.counts.allChange, 0); assert.equal(c.wins.counts.gapChange, 1);
  const txt = R.text(rep);
  assert.match(txt, /All vs target change .*\[n=1, too few\]/); assert.match(txt, /trades with the data: gap/);
});
