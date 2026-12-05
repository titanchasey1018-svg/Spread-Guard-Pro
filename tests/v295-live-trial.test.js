'use strict';
const test = require('node:test'), assert = require('node:assert/strict');
const T = require('../live-trial');
const mk = (o = {}) => ({ settings: { mode: 'live' }, liveTrial: { on: true }, running: false, armedLive: false, open: null, position: 0, pendingSettle: [], ...o });

test('trial is active only in Live with the in-memory flag', () => {
  assert.equal(T.active(mk()), true);
  assert.equal(T.active(mk({ liveTrial: null })), false);
  assert.equal(T.active(mk({ settings: { mode: 'paper' } })), false);
  assert.equal(T.active(null), false);
});
test('enable blockers cover running, armed, open positions and profile', () => {
  assert.deepEqual(T.enableBlockers(mk(), true), []);
  assert.ok(T.enableBlockers(mk({ running: true }), true).length);
  assert.ok(T.enableBlockers(mk({ armedLive: true }), true).length);
  assert.ok(T.enableBlockers(mk({ position: 1 }), true).length);
  assert.ok(T.enableBlockers(mk(), false).length);
  assert.ok(T.enableBlockers(mk({ settings: { mode: 'paper' } }), true).length);
});
test('buy ceiling is 69c and an unknown ask is refused', () => {
  assert.equal(T.buyAllowed(69).ok, true);
  assert.equal(T.buyAllowed(70).ok, false);
  assert.equal(T.buyAllowed(NaN).ok, false);
  assert.equal(T.buyAllowed(0).ok, false);
});
test('day-loss cap must be on and at most $10', () => {
  assert.equal(T.dayLossOk({ dayLossEnabled: true, dayLoss: 10 }), true);
  assert.equal(T.dayLossOk({ dayLossEnabled: true, dayLoss: 25 }), false);
  assert.equal(T.dayLossOk({ dayLossEnabled: false, dayLoss: 5 }), false);
  assert.equal(T.dayLossOk(null), false);
});
test('shard cash is read exactly or not at all', () => {
  const bal = { balance_breakdown: [{ exchange_index: 0, balance: '10.5' }, { exchange_index: 2, balance: '3.25' }] };
  assert.equal(T.shardCash(bal, 2), 3.25);
  assert.equal(T.shardCash(bal, 1), null);
  assert.equal(T.shardCash({}, 2), null);
  assert.equal(T.shardCash({ balance_dollars: '7.1' }, 2), 7.1);
});
test('fills verify against the response, using exchange fee_cost', () => {
  const fills = [{ count_fp: '1.00', yes_price_dollars: '0.7800', fee_cost: '0.012100' }];
  const v = T.verifyFills({ side: 'yes', respFilled: 1, respPx: 0.78, fills });
  assert.equal(v.ok, true); assert.equal(v.fee, 0.0121); assert.equal(v.px, 0.78);
  const no = T.verifyFills({ side: 'no', respFilled: 1, respPx: 0.22, fills });
  assert.equal(no.ok, true); assert.equal(no.px, 0.22);
});
test('any difference or missing record fails verification', () => {
  const f = [{ count_fp: '1.00', yes_price_dollars: '0.7800', fee_cost: '0.0121' }];
  assert.equal(T.verifyFills({ side: 'yes', respFilled: 1, respPx: 0.78, fills: [] }).ok, false);
  assert.equal(T.verifyFills({ side: 'yes', respFilled: 2, respPx: 0.78, fills: f }).ok, false);
  assert.equal(T.verifyFills({ side: 'yes', respFilled: 1, respPx: 0.80, fills: f }).ok, false);
  assert.equal(T.verifyFills({ side: 'yes', respFilled: 1, respPx: 0.78, fills: [{ count_fp: '1', yes_price_dollars: '0.78' }] }).ok, false);
  assert.equal(T.verifyFills({ side: 'yes', respFilled: 1, respPx: NaN, fills: f }).ok, false);
});
test('mismatch detection', () => {
  assert.equal(T.mismatch({ owned: true, exchange: 1, recordedCount: 1, recordedSide: 'UP', heldSide: 'UP' }), null);
  assert.ok(T.mismatch({ owned: true, exchange: 0, recordedCount: 1, recordedSide: 'UP', heldSide: null }));
  assert.ok(T.mismatch({ owned: true, exchange: -1, recordedCount: 1, recordedSide: 'UP', heldSide: 'DOWN' }));
  assert.ok(T.mismatch({ owned: false, exchange: 1, heldSide: 'UP' }));
  assert.equal(T.mismatch({ owned: false, exchange: 0 }), null);
  assert.equal(T.mismatch({ owned: true, exchange: NaN, recordedCount: 1 }), null);
});

const fs = require('node:fs'), path = require('node:path');
const src = fs.readFileSync(path.join(__dirname, '..', 'server.js'), 'utf8');
test('server wiring: trial caps, no guessed positions, no transfers', () => {
  assert.match(src, /trial && action === 'buy'[\s\S]{0,400}LiveTrial\.dayLossOk\(s\.safety\)/);
  assert.doesNotMatch(src, /Live trial buys UP only/); // v298: DOWN measured on Demo (NO buy and sell fills reconciled)
  assert.match(src, /mode === 'live' && !LiveTrial\.active\(b\)\) \{/);               // no guessed position sync
  assert.match(src, /if \(!LiveTrial\.active\(b\) && \(!b\.open \|\| b\.open\.ticker/);  // no adopted position at a guessed price
  assert.match(src, /if \(trial && action === 'buy' && s\.asset==='BTC'\) \{[\s\S]{0,200}trialCashCheck[\s\S]{0,160}\} else if \(action === 'buy' && s\.asset==='BTC'\) \{/);
  assert.match(src, /verifyOrderFills\(b, r, tside, filled, px\)/);
  assert.match(src, /count = LiveTrial\.capCount\(count, Number\(side === 'UP' \? q\.upAsk : q\.downAsk\), feeFor\)/);
  assert.match(src, /if \(LiveTrial\.active\(b\)\) count = LiveTrial\.capCount\(count, px, feeFor\)/);
  assert.match(src, /b\.liveTrial = \{ on: true/);
});
test('trial flag is never saved', () => {
  const saved = src.slice(src.indexOf('function savedBot'), src.indexOf('function savedBot') + 1500);
  assert.equal(/liveTrial/.test(saved), false);
});

test('v297: the NO price is exactly 1 minus the YES price, with no guess from the quote', () => {
  assert.equal(T.ownPrice(0.44, 'no'), 0.56);
  assert.equal(Math.round(T.ownPrice(0.48, 'no') * 1e4) / 1e4, 0.52);
  assert.equal(T.ownPrice(0.78, 'yes'), 0.78);
  assert.equal(T.ownPrice(NaN, 'no'), null);
  assert.equal(T.ownPrice(0, 'yes'), null);
  assert.equal(T.ownPrice(1, 'no'), null);
  const body = src.slice(src.indexOf('function sidePx'), src.indexOf('function recordResult'));
  assert.doesNotMatch(body, /Math\.abs/);
  assert.match(body, /LiveTrial\.ownPrice\(avgYes, side\)/);
});

test('v298: DOWN buys use the ask book at 1 minus the capped NO limit, with the same ceiling as UP', () => {
  const i = src.indexOf("if (trial && action === 'buy') { // one cent of room");
  const blk = src.slice(i, i + 400);
  assert.match(blk, /Math\.min\(Number\(side === 'UP' \? q\.upAsk : q\.downAsk\) \+ 1, LiveTrial\.LIMITS\.maxAskCents\)/);
  assert.match(blk, /\(side === 'UP' \? lim : 100 - lim\) \/ 100/);
  assert.equal(T.buyAllowed(70).ok, false); assert.equal(T.buyAllowed(69).ok, true);
});

test('v299: trade size follows the dollars-per-trade count, capped at 15 contracts and $10 all-in', () => {
  const fee = (c, p) => Math.ceil(0.07 * c * p * (1 - p) * 100) / 100;
  assert.equal(T.LIMITS.maxContracts, 15); assert.equal(T.LIMITS.maxTradeDollars, 10); assert.equal(T.LIMITS.dayLossDollars, 10);
  assert.equal(T.capCount(15, 60, fee), 15);           // 9.00 + 0.26 fits
  assert.equal(T.capCount(13, 69, fee), 13);           // 8.97 + 0.28 fits
  assert.equal(T.capCount(40, 50, fee), 15);           // contract cap
  assert.equal(T.capCount(15, 69, fee), 14);           // 15 x 69c costs $10.58, 14 costs $9.96
  assert.equal(T.capCount(1, 50, fee), 1);
  assert.equal(T.capCount(0, 50, fee), 0);
  assert.equal(T.capCount(5, NaN, fee), 0);
  assert.equal(T.capCount(5, 50, null), 0);
});
