'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const E = require('../entry-tally');
const T = require('../trade-log');
const NOW = 100000;
const tally = (o = {}) => ({ status: 'ready', upPercent: 55.9, downPercent: 44.1, total: 974002.8, asOf: NOW - 2000, ...o });
const q = { upAsk: 42, downAsk: 60 };

test('UP bought while tally leans UP but DOWN is the price favorite', () => {
  const e = E.build('yes', tally(), q, NOW);
  assert.equal(e.tallyLeader, 'yes'); assert.equal(e.priceFavorite, 'no');
  assert.equal(E.label(e), 'with tally, against favorite');
  assert.equal(e.tallyAgeMs, 2000);
});
test('DOWN side flips both comparisons', () => {
  assert.equal(E.label(E.build('no', tally(), q, NOW)), 'against tally, with favorite');
});
test('missing, stale, empty or future tally is unknown, not guessed', () => {
  for (const t of [null, { status: 'off' }, { status: 'loading' }, tally({ asOf: NOW - 21000 }), tally({ asOf: NOW + 5 }), tally({ upPercent: NaN })])
    assert.equal(E.label(E.build('yes', t, q, NOW)), 'unknown');
  assert.equal(E.build('yes', null, q, NOW).tallyUpPct, null);
});
test('missing quote or even split is unknown', () => {
  assert.equal(E.label(E.build('yes', tally(), null, NOW)), 'unknown');
  assert.equal(E.label(E.build('yes', tally(), { upAsk: 50, downAsk: 50 }, NOW)), 'unknown');
  assert.equal(E.label(E.build('yes', tally({ upPercent: 50, downPercent: 50 }), q, NOW)), 'unknown');
});
test('invalid side returns null', () => assert.equal(E.build('up', tally(), q, NOW), null));
test('trade log groups by tally and favorite; old rows are unknown', () => {
  const row = (o) => ({ mode: 'paper', pnl: 1, fees: 0.1, entry: 0.6, entryMin: 5.5, count: 10, how: 'x', exitReason: 'x', tradeId: Math.random() + '', ...o });
  const h = [row({ entryTally: E.build('yes', tally(), q, NOW), pnl: -1.25 }), row({ entryTally: E.build('yes', tally(), q, NOW), pnl: -1 }), row({ entryTally: E.build('no', tally(), q, NOW), pnl: 1.5 }), row({})];
  const r = T.report(h);
  const g = l => r.byTally.find(x => x.label === l);
  assert.equal(g('with tally, against favorite').n, 2);
  assert.equal(g('with tally, against favorite').pnl, -2.25);
  assert.equal(g('against tally, with favorite').n, 1);
  assert.equal(g('unknown').n, 1);
  assert.match(T.text(r), /BY TALLY AND PRICE FAVORITE/);
});
test('entry code stays observation only', () => {
  const src = fs.readFileSync(path.join(__dirname, '..', 'server.js'), 'utf8');
  assert.match(src, /b\.open\.entryTally=tl/);
  assert.ok(!/entryTally/.test(fs.readFileSync(path.join(__dirname, '..', 'cm150.js'), 'utf8')));
  assert.ok(!/EntryTally/.test(fs.readFileSync(path.join(__dirname, '..', 'cm150-exit.js'), 'utf8')));
  assert.ok(!/entryTally/.test(src.slice(src.indexOf('function evaluateCrowdMomentum150Entry'), src.indexOf('function evaluateCrowdMomentum150Entry') + 6000)));
});
