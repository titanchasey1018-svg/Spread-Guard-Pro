'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const PE = require('../post-exit');
const TL = require('../trade-log');
const mk = (o = {}) => ({ tradeId: 't1', ticker: 'M1', side: 'yes', soldAt: 1000, soldPx: 0.57, ...o });
test('records the bid at 30s, at 60s and the last bid seen', () => {
  const L = []; PE.track(L, mk());
  PE.observe(L, 'M1', { upBid: 58 }, 5000);
  assert.equal(L[0].bid30, null);
  PE.observe(L, 'M1', { upBid: 61 }, 31000);
  PE.observe(L, 'M1', { upBid: 66 }, 61000);
  PE.observe(L, 'M1', { upBid: 99 }, 120000);
  assert.deepEqual(PE.summary(L[0]), { soldPx: 57, bid30: 61, bid60: 66, lastBid: 99, complete: false });
});
test('uses the NO bid for a DOWN trade', () => {
  const L = []; PE.track(L, mk({ side: 'no' }));
  PE.observe(L, 'M1', { upBid: 10, downBid: 80 }, 62000);
  assert.equal(L[0].lastBid, 80);
});
test('finishes when the market rolls and never guesses a missing bid', () => {
  const L = []; PE.track(L, mk());
  PE.observe(L, 'M1', { upBid: null }, 40000);
  assert.equal(L[0].lastBid, null);
  const ch = PE.observe(L, 'M2', { upBid: 50 }, 50000);
  assert.equal(ch.length, 1); assert.equal(L[0].done, true); assert.equal(L[0].bid30, null);
  assert.equal(PE.observe(L, 'M2', { upBid: 50 }, 90000).length, 0);
});
test('rejects an incomplete trade record and caps the list', () => {
  const L = [];
  assert.equal(PE.track(L, { ticker: 'M' }), null);
  for (let i = 0; i < 30; i++) PE.track(L, mk({ tradeId: 't' + i }));
  assert.equal(L.length, 20);
});
test('the trade log shows what the bid did after each kind of sell', () => {
  const rows = [
    { tradeId: 'a', ticker: 'X', side: 'yes', pnl: -1, entry: .6, exit: .57, count: 16, at: 1, how: 'x', exitReason: 'Crowd Momentum Break-Even Lock', postExit: { soldPx: 57, bid30: 60, bid60: 66, lastBid: 99, complete: true } },
    { tradeId: 'b', ticker: 'Y', side: 'yes', pnl: -2, entry: .6, exit: .5, count: 16, at: 2, how: 'x', exitReason: 'Crowd Momentum -$1.25 Stop (UP)', postExit: { soldPx: 50, bid30: 45, bid60: 40, lastBid: 3, complete: true } }];
  const rep = TL.report(rows, {});
  const lock = rep.byAftermath.find(r => r.label === 'break-even');
  assert.equal(lock.avg60, 9); assert.equal(lock.higher60, 1); assert.equal(lock.nearWin, 1);
  assert.match(TL.text(rep), /AFTER THE SELL/);
});
test('no post-exit data prints a plain note', () => {
  assert.match(TL.text(TL.report([], {})), /no post-exit data yet/);
});
test('server tracks each full close and records the result on the trade row', () => {
  const src = fs.readFileSync(path.join(__dirname, '..', 'server.js'), 'utf8');
  assert.match(src, /PostExit\.track\(b\.postExitTrackers/);
  assert.match(src, /PostExit\.observe\(b\.postExitTrackers/);
  assert.match(src, /row\.postExit=PostExit\.summary\(t\)/);
});
