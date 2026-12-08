'use strict';
const test = require('node:test'), assert = require('node:assert'), R = require('../scripts/hold-to-end-report');
const rec = (id, side, endUp) => ({ type: 'marketrec', tradeId: id, side, buyAtS: 100, rows: [[100, 0, 0, 0, 50, 51, 50, 51], [900, 0, 0, endUp ? 5 : -5, endUp ? 99 : 1, 0, endUp ? 1 : 99, 0]] });
const C = (id, side, pnl, how, entry = 0.6, count = 10) => ({ type: 'closed', mode: 'live', ts: '2026-12-08T16:00:00Z', tradeId: id, side, pnl, how, entry, count, fees: 0.2 });
test('hold result is count times the win or loss at the entry price, before fees', () => {
  const L = [C('a', 'yes', -2, 'contract stop (10c)'), C('b', 'yes', 1.5, 'contract profit trailing exit'), C('c', 'no', -2, 'contract stop (10c)'), C('d', 'no', 1, 'trail')];
  const recs = [rec('a', 'UP', true), rec('b', 'UP', true), rec('c', 'DOWN', true), rec('d', 'DOWN', false)];
  const out = R.build(L, recs, {});
  assert.match(out, /4 closed Live trades with a saved market result, 0 left out/);
  assert.match(out, /all\s+n\s+4\s+actual\s+-\$1\.50.*hold\s+\+\$6\.00/); // 4 + 4 - 6 + 4
});
test('trades without a record, count or clear result are left out and counted', () => {
  const L = [C('a', 'yes', 1, 'x'), C('z', 'yes', 1, 'x'), { ...C('b', 'yes', 1, 'x'), count: null }];
  const out = R.build(L, [rec('a', 'UP', true), rec('b', 'UP', true)], {});
  assert.match(out, /1 closed Live trades with a saved market result, 2 left out/); assert.match(R.build([], [], {}), /none yet/);
});
test('sections and the no-rule note are printed', () => {
  const out = R.build([C('a', 'yes', -2, 'contract stop (10c)', 0.7)], [rec('a', 'UP', false)], {});
  assert.match(out, /BY SIDE/); assert.match(out, /BY HOW THE BOT EXITED/); assert.match(out, /STOPPED AGAINST NOT STOPPED/); assert.match(out, /BY PRICE PAID/); assert.match(out, /63c and up/); assert.match(out, /changes no rule/);
});
