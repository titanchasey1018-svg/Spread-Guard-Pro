const test = require('node:test'), assert = require('node:assert'), fs = require('node:fs');
const V = require('../entry-volatility'), R = require('../scripts/entry-volatility-report'), L = require('../trade-ledger');
test('recorder: range, path and move over a window; null without enough history or when stale', () => {
  const t = []; for (let i = 0; i <= 60; i++) V.push(t, i * 1000, 100 + (i % 2 ? 5 : 0));
  const s = V.summarize(t, 60000); assert.equal(s.range60, 5); assert.equal(s.path60, 300); assert.equal(s.move60, 0);
  assert.equal(V.summarize(t, 80000), null); assert.equal(V.summarize([], 1000), null);
  const few = []; V.push(few, 0, 100); V.push(few, 1000, 101); assert.equal(V.summarize(few, 1000), null);
  assert.equal(V.push(t, 60100, 100), false); assert.equal(V.push(t, 61000, NaN), false);
});
test('buffer is trimmed to about two minutes', () => { const t = []; for (let i = 0; i < 300; i++) V.push(t, i * 1000, 100); assert.ok(t[0].t >= 299000 - V.KEEP_MS); });
test('entryVol is kept in the ledger closed row and wired in server and market feed', () => {
  assert.deepEqual(L.closedRow({ settings: {} }, { tradeId: 'x', entryVol: { range60: 12 } }).entryVol, { range60: 12 });
  const s = fs.readFileSync(__dirname + '/../server.js', 'utf8'), m = fs.readFileSync(__dirname + '/../market-data.js', 'utf8');
  assert.match(s, /entryVol:o\.entryVol/); assert.match(s, /entryVol:it\.entryVol/); assert.match(s, /b\.open\.entryVol = /); assert.match(m, /EntryVol\.push\(cbTicks/);
});
const cl = (id, pnl, v, how = 'won') => ({ type: 'closed', mode: 'live', ts: '2026-12-06T12:00:00Z', tradeId: id, pnl, how, entryVol: v });
test('report splits at the middle value, leaves old trades out of part A, and never guesses', () => {
  const led = []; for (let i = 0; i < 8; i++) led.push(cl('t' + i, i < 4 ? 1 : -2, { range60: 10 + i * 10, impliedSpreadC: 2 }, i < 4 ? 'won' : 'spot-reversal exit'));
  led.push(cl('old', 1, undefined));
  const t = R.build(led, []); assert.match(t, /8 of 9 trades have a recorded Coinbase range/); assert.match(t, /above 45\$/); assert.match(t, /spot-reversal exits 4/);
  assert.match(R.build([cl('a', 1, undefined)], []), /too few to split/);
});
