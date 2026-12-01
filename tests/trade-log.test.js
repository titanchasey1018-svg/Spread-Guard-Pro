'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const T = require('../trade-log');
const row = (o) => ({ mode: 'paper', pnl: 1, fees: 0.1, entry: 0.6, entryMin: 5.5, count: 10, how: 'x', exitReason: 'Crowd Momentum +$1.50 Barrier (UP)', tradeId: Math.random() + '', ...o });

test('entry minutes from market open, fallback to close minus 15m', () => {
  assert.equal(T.entryMinutes(1000 + 5 * 60000, 1000, 0), 5);
  assert.equal(T.entryMinutes(300000, NaN, 900000), 5);
  assert.equal(T.entryMinutes(NaN, 0, 900000), null);
  assert.equal(T.entryMinutes(10 * 3600000, 0, 900000), null);
});
test('exit kinds are classified', () => {
  assert.equal(T.exitKind({ exitReason: 'Crowd Momentum Fast-Drop Barrier (UP)' }), 'fast-drop');
  assert.equal(T.exitKind({ exitReason: 'Crowd Momentum Break-Even Lock' }), 'break-even');
  assert.equal(T.exitKind({ exitReason: 'Crowd Momentum -$1.25 Stop (UP)' }), 'stop -1.25');
  assert.equal(T.exitKind({ how: 'won' }), 'settled');
  assert.equal(T.exitKind({ how: 'manual' }), 'other');
});
test('groups by entry time and ask with correct sums', () => {
  const h = [row({ entryMin: 5.2, entry: 0.5, pnl: 1.5 }), row({ entryMin: 5.9, entry: 0.5, pnl: -1.25 }), row({ entryMin: 8, entry: 0.75, pnl: 2 })];
  const r = T.report(h);
  const t57 = r.byEntryTime.find(g => g.label === '5-7m');
  assert.equal(t57.n, 2); assert.equal(t57.pnl, 0.25); assert.equal(t57.winPct, 50);
  assert.equal(r.byEntryTime.find(g => g.label === '7-10m').n, 1);
  assert.equal(r.byAskPrice.find(g => g.label === '48-55c').n, 2);
  assert.equal(r.byAskPrice.find(g => g.label === '70-78c').pnl, 2);
  assert.equal(r.total.n, 3);
});
test('partial sells with one tradeId count as one trade', () => {
  const h = [row({ tradeId: 'a', pnl: 1 }), row({ tradeId: 'a', pnl: 0.5, count: 5 })];
  const r = T.report(h);
  assert.equal(r.total.n, 1); assert.equal(r.total.pnl, 1.5);
});
test('mode and profile filters', () => {
  const h = [row({ profile: 'crowd momentum +$1.50 paper' }), row({ profile: 'work 2' }), row({ mode: 'demo', profile: 'crowd momentum' })];
  assert.equal(T.report(h, { mode: 'paper', profile: 'Crowd' }).total.n, 1);
  assert.equal(T.report(h, { mode: 'paper' }).total.n, 2);
});
test('missing entry data goes to unknown, small groups flagged', () => {
  const r = T.report([row({ entryMin: null }), row()]);
  assert.equal(r.byEntryTime.find(g => g.label === 'unknown').n, 1);
  assert.ok(r.total.lowSample);
  assert.match(T.text(r), /low sample/);
});
test('empty history is safe', () => {
  const r = T.report([]); assert.equal(r.total.n, 0); assert.equal(r.total.winPct, null);
  assert.ok(T.text(r).includes('TOTAL'));
});
