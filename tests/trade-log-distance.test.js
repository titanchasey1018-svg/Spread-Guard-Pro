'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const TL = require('../trade-log');
const row = (id, pnl, now) => ({ tradeId: id, ticker: id, side: 'yes', pnl, entry: .6, exit: .5, count: 10, at: 1, how: 'x',
  ...(now === undefined ? {} : { entryPrices: { spread: 1, all: 1, now, kalshi: 1, at: 1 } }) });
const find = (rep, label) => rep.byDistance.find(r => r.label === label);
test('groups trades by how far Coinbase Now was from the target, either side', () => {
  const rep = TL.report([row('a', -1, 11.7), row('b', -1, -10.8), row('c', 1.3, -27.8), row('d', 1.2, -119), row('e', -1.4, 27.7), row('f', -1, 4)], {});
  assert.equal(find(rep, '$10-15').n, 2);
  assert.equal(find(rep, '$25-50').n, 2);
  assert.equal(find(rep, '$50+').n, 1);
  assert.equal(find(rep, '<$10').n, 1);
  assert.equal(find(rep, '$25-50').wins, 1);
});
test('trades without entry prices go to unknown and are never guessed', () => {
  const rep = TL.report([row('a', -1), row('b', 1, 30)], {});
  assert.equal(find(rep, 'unknown').n, 1);
  assert.equal(find(rep, '$25-50').n, 1);
});
test('a null entry figure is unknown, not zero', () => {
  const rep = TL.report([row('a', -1, null)], {});
  assert.equal(find(rep, 'unknown').n, 1);
  assert.equal(find(rep, '<$10').n, 0);
});
test('the text report prints the new section and marks small groups', () => {
  const txt = TL.text(TL.report([row('a', -1, 12), row('b', 1, 40)], {}));
  assert.match(txt, /BY DISTANCE FROM TARGET AT ENTRY/);
  assert.match(txt, /\$10-15\s+1/);
  assert.match(txt, /low sample/);
});
