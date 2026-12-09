'use strict';
const test = require('node:test'), assert = require('node:assert'), B = require('../scripts/bail-ladder-report');
const COLS = ['t', 'spot', 'nowGap', 'kalshiGap', 'upBid', 'upAsk', 'downBid', 'downAsk', 'binance3s', 'ready'];
const gapAt = i => (i < 30 ? 30 - i * 1.5 : -15 + (i - 30) * 0.3), bidAt = i => (i <= 20 ? 60 - i * 0.5 : Math.min(99, 50 + (i - 20) * 0.1));
const rec = (id, win = true) => ({ type: 'marketrec', tradeId: id, side: 'yes', buyAtS: 100, cols: COLS, rows: [...Array.from({ length: 800 }, (_, i) => [100 + i, 0, Math.round(gapAt(i) * 10) / 10, 5, Math.round(bidAt(i)), Math.round(bidAt(i)) + 1, 40, 41, 0, 1]), [900, 0, 20, win ? 5 : -5, win ? 99 : 1, 0, win ? 1 : 99, 0, 0, 1]] });
const led = [{ type: 'closed', mode: 'live', ts: '2026-12-08T21:00:00.000Z', tradeId: 's', side: 'yes', count: 15, entry: 0.60, exit: 0.50, pnl: -2.4, fees: 0.5, how: 'contract stop', holdSeconds: 20 }];
const path = { type: 'path', tradeId: 's', path: Array.from({ length: 21 }, (_, x) => [x, Math.round(bidAt(x)), 0, gapAt(x), null, null, null, 40]) };
test('grid is favorable for UP and flipped for DOWN, and the ladder leaves before the 10c stop on a falling ball', () => {
  const g = B.grid(rec('s'), 'UP'); assert.equal(g[0][2], 30); assert.ok(g[g.length - 1][0] > 700);
  const d = B.grid({ ...rec('s'), side: 'no' }, 'DOWN'); assert.equal(d[0][2], -30);
  const l = B.ladderSell(g, 10, 2); assert.ok(l && l.x >= 7 && l.x <= 9, 'ladder x ' + (l && l.x));
  assert.equal(B.ladderSell(g, 100, 2), null, 'a 100$ step never leaves');
});
test('a ladder that sells a trade the bought side then wins is counted as a recoverer', () => {
  const out = B.build(led, [path], [], [rec('s', true)], { since: '2026-12-08T20:00:00Z' });
  for (const re of [/BAIL AND LADDER REPORT/, /PART 1: TEST STATUS since/, /closed trades 1/, /not yet, 9 more trades to reach 10/, /PART 2: BAIL ANATOMY/, /bailed with the ball still on your side of the target: \d+/, /ladder 10\$ steps, leave 2 below, replaces the 10c stop/, /the ladder sold 1, of which the bought side then won 1/, /changes no rule/]) assert.match(out, re);
});
test('up-only keeps only UP trades and a missing record is counted', () => {
  assert.match(B.build(led, [path], [], [], { upOnly: true }), /no saved market record 1/);
  const dn = [{ ...led[0], side: 'no' }]; assert.match(B.build(dn, [path], [], [rec('s')], { upOnly: true }), /used 0/);
});
