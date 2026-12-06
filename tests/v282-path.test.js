'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs'); const path = require('path');
const read = f => fs.readFileSync(path.join(__dirname, '..', f), 'utf8');
const P = require('../path-recorder');
const TradeLog = require('../trade-log');

test('records on a bid change and on the heartbeat, not on every tick', () => {
  const o = { startedAt: 1_000_000 };
  const at = (ms, bid, net) => P.sample(o, { nowMs: 1_000_000 + ms, bid, net });
  assert.ok(at(0, 60, -0.5));
  assert.ok(!at(300, 60, -0.5));
  assert.ok(at(800, 62, 0.1));
  assert.ok(!at(3000, 62, 0.1));
  assert.ok(at(5900, 62, 0.1), 'heartbeat after 5s');
  assert.deepEqual(o.path, [[0, 60, -50, null, null, null, null, null, null], [0.8, 62, 10, null, null, null, null, null, null], [5.9, 62, 10, null, null, null, null, null, null]]);
});
test('a missing or invalid bid or net is skipped, never guessed', () => {
  const o = { startedAt: 1000 };
  assert.ok(!P.sample(o, { nowMs: 2000, bid: NaN, net: 1 }));
  assert.ok(!P.sample(o, { nowMs: 2000, bid: 0, net: 1 }));
  assert.ok(!P.sample(o, { nowMs: 2000, bid: 50, net: null }));
  assert.equal(o.path, undefined);
  assert.equal(P.compact(o), null);
});
test('the path is capped', () => {
  const o = { startedAt: 0 };
  for (let i = 0; i < P.MAX_SAMPLES + 50; i++) P.sample(o, { nowMs: i * 1000, bid: 1 + (i % 90), net: 0 });
  assert.equal(o.path.length, P.MAX_SAMPLES);
});
test('compact returns a copy', () => {
  const o = { startedAt: 0 }; P.sample(o, { nowMs: 0, bid: 55, net: 0.2 });
  const c = P.compact(o); c[0][1] = 99;
  assert.equal(o.path[0][1], 55);
});
test('the server saves the path on both trade rows and records it only from the Crowd Momentum branch', () => {
  const s = read('server.js');
  assert.match(s, /\.\.\.\(PathRec\.compact\(o\)\?\{path:PathRec\.compact\(o\)\}:\{\}\)/);
  assert.match(s, /\.\.\.\(PathRec\.compact\(it\)\?\{path:PathRec\.compact\(it\)\}:\{\}\)/);
  assert.match(s, /PathRec\.sample\(b\.open, \{ nowMs: Date\.now\(\)/);
  for (const f of ['cm150.js', 'cm150-exit.js', 'entry-policy.js']) assert.ok(!/path-recorder|PathRec|\.path\b/.test(read(f)), f + ' must not read the path');
});
test('trade log counts saved paths', () => {
  const h = [{ tradeId: 'a', pnl: 1, fees: 0, count: 5, entry: 0.6, mode: 'paper', profile: 'Crowd', how: 'x', path: [[0, 60, -50], [1, 62, 10]] },
    { tradeId: 'b', pnl: -1, fees: 0, count: 5, entry: 0.6, mode: 'paper', profile: 'Crowd', how: 'x' }];
  const t = TradeLog.text(TradeLog.report(h, {}));
  assert.match(t, /PRICE PATHS SAVED: 1 of 2 trades, 2 samples/);
});

test('v283: samples carry the Coinbase and Kalshi spot, and a $2 spot move adds a sample at an unchanged bid', () => {
  const o = { startedAt: 0 };
  assert.ok(P.sample(o, { nowMs: 0, bid: 60, net: 0, spot: -30.123, kalshi: -28 }));
  assert.ok(!P.sample(o, { nowMs: 500, bid: 60, net: 0, spot: -29.5, kalshi: -28 }));
  assert.ok(P.sample(o, { nowMs: 1000, bid: 60, net: 0, spot: -27.5, kalshi: -26 }));
  assert.deepEqual(o.path, [[0, 60, 0, -30.12, -28, null, null, null, null], [1, 60, 0, -27.5, -26, null, null, null, null]]);
});
test('v283: a missing spot is recorded as null, never guessed', () => {
  const o = { startedAt: 0 };
  P.sample(o, { nowMs: 0, bid: 60, net: 0, spot: undefined, kalshi: '' });
  assert.deepEqual(o.path[0].slice(3), [null, null, null, null, null, null]);
});
test('v283: the server passes both spot figures to the recorder', () => {
  assert.match(read('server.js'), /spot: _pm && _pm\.ready === true \? _pm\.nowDiff : null, kalshi: _pk \? _pk\.nowDiff : null/);
});
