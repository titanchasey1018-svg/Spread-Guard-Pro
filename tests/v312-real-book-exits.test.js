const test = require('node:test'), assert = require('node:assert'), fs = require('node:fs');
const L = require('../live-trial');
const on = (x = {}) => ({ settings: { mode: 'live' }, liveTrial: { on: true, ...x } });

test('real-book quote: own-contract bids rounded down, asks up, crossed or partial books refused', () => {
  const book = { yes_dollars: [['0.455', '5'], ['0.40', '2']], no_dollars: [['0.525', '9']] };
  assert.deepEqual(L.realBookQuote(book), { upBid: 45, upAsk: 48, downBid: 52, downAsk: 55 });
  assert.equal(L.realBookQuote({ yes_dollars: [['0.60', '1']], no_dollars: [['0.60', '1']] }), null, 'crossed');
  assert.equal(L.realBookQuote({ yes_dollars: [['0.60', '1']] }), null, 'one side missing');
  assert.equal(L.realBookQuote(null), null);
});
test('switches only work inside the trial', () => {
  assert.equal(L.realBookOn({ settings: { mode: 'live' }, liveTrial: null }), false);
  assert.equal(L.realBookOn(on()), false);
  assert.equal(L.realBookOn(on({ realBook: true })), true);
  assert.equal(L.dipOn(on({ dipExit: true })), false, 'dip needs real-book');
  assert.equal(L.dipOn(on({ realBook: true, dipExit: true })), true);
  assert.equal(L.realBookOn({ settings: { mode: 'paper' }, liveTrial: { on: true, realBook: true } }), false);
});
test('options are validated', () => {
  assert.equal(L.parseOptions({ dipExit: true }, {}).error.includes('needs real-book'), true);
  assert.deepEqual(L.parseOptions({ realBook: true, dipExit: true }, {}).options, { realBook: true, dipExit: true, dipMinBid: 90, dipDrop: 4, contractStop: false, stopSize: 10, pauseDown: false, noTrail: false });
  assert.ok(L.parseOptions({ dipMinBid: 70 }, {}).error); assert.ok(L.parseOptions({ dipMinBid: 99 }, {}).error);
  assert.ok(L.parseOptions({ dipDrop: 1 }, {}).error); assert.ok(L.parseOptions({ dipDrop: 4.5 }, {}).error); assert.ok(L.parseOptions({ dipDrop: 'x' }, {}).error);
  assert.equal(L.parseOptions({ realBook: false }, { realBook: true, dipExit: true }).error.includes('needs real-book'), true);
});
// The 5f6984fe trade: real bids by second. Peak 95.7 at 94.8s; first sustained 5c-plus dip starts at 126.8s.
test('dip exit on the recorded trade fires near 128s at about 91c, not on the 109.8s wobble', () => {
  const bids = { 80.7: 90.2, 85.7: 94.5, 94.8: 95.7, 108.8: 93.1, 109.8: 91.2, 110.8: 93.3, 125.8: 93.9, 126.8: 91, 127.8: 90.5, 128.8: 91.2, 129.8: 90, 138.8: 82 };
  const st = {}; let fired = null;
  for (const [t, b] of Object.entries(bids)) { const r = L.dipExit(st, b, Number(t) * 1000, { minBid: 90, drop: 4, confirmMs: 1500 }); if (r.sell) { fired = { t: Number(t), bid: b }; break; } }
  assert.deepEqual(fired, { t: 128.8, bid: 91.2 });
});
test('dip exit never fires below the start level, and resets when the bid recovers', () => {
  const st = {};
  for (const [t, b] of [[0, 80], [1, 85], [2, 70], [3, 70], [4, 70]]) assert.equal(L.dipExit(st, b, t * 1000, { minBid: 90, drop: 4, confirmMs: 1500 }).sell, false);
  const s2 = {}; L.dipExit(s2, 95, 0); L.dipExit(s2, 90, 1000); assert.ok(s2.since);
  L.dipExit(s2, 94, 2000); assert.equal(s2.since, null);
  assert.equal(L.dipExit(s2, NaN, 3000).sell, false);
});
test('server wiring: exits only, trial only, real bid only, labelled, logged', () => {
  const s = fs.readFileSync('server.js', 'utf8');
  assert.match(s, /LiveTrial\.realBookOn\(b\) && b\.open && b\.open\.ticker === b\.market\.ticker/);
  assert.match(s, /LiveTrial\.dipOn\(b\) && b\.running && b\.quote\?\.source === 'book'/);
  assert.match(s, /'high-price dip exit'/); assert.match(s, /quoteSource: q\.source/);
  assert.match(s, /real-book-read-failed/); assert.match(s, /\/api\/live-trial-options/);
  // entries are untouched: the overlay is only applied while a position is open
  assert.ok(!/realBookOn\(b\)\s*&&\s*!b\.open/.test(s));
});
