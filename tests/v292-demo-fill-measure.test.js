'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs'); const path = require('path'); const os = require('os');
const M = require('../scripts/demo-fill-measure');
const src = fs.readFileSync(path.join(__dirname, '../scripts/demo-fill-measure.js'), 'utf8');

test('model fee follows 0.07 x C x P x (1-P) rounded up to 6 places', () => {
  assert.equal(M.modelFee(1, 0.5), 0.0175);
  assert.equal(M.modelFee(100, 0.5), 1.75);
  assert.equal(M.modelFee(1, 0.55), 0.017325);
});
test('market pick needs a tight, mid-range quote with time left and otherwise skips', () => {
  const now = Date.parse('2026-12-05T00:00:00Z'), later = '2026-12-05T00:10:00Z', soon = '2026-12-05T00:02:00Z';
  assert.equal(M.pickMarket([{ ticker: 'A', yes_bid_dollars: '0.10', yes_ask_dollars: '0.12', close_time: later }, { ticker: 'B', yes_bid_dollars: '0.40', yes_ask_dollars: '0.50', close_time: later }], now), null);
  assert.equal(M.pickMarket([{ ticker: 'A', yes_bid_dollars: '0.49', yes_ask_dollars: '0.51', close_time: later }, { ticker: 'B', yes_bid_dollars: '0.50', yes_ask_dollars: '0.51', close_time: later }], now).t, 'B');
  assert.equal(M.pickMarket([{ ticker: 'C', yes_bid_dollars: '0.50', yes_ask_dollars: '0.51', close_time: soon }], now), null);
  assert.equal(M.pickMarket([{ ticker: 'D', yes_bid_dollars: '0.50', yes_ask_dollars: '0.51' }], now), null);
  assert.equal(M.pickMarket([], now), null);
  assert.equal(M.pickMarket([{ ticker: 'E', yes_bid_dollars: '0.00', yes_ask_dollars: '1.00', close_time: later }], now), null);
});
test('reconcile tells apart fee_cost equal to the model fee, the net fee, or neither', () => {
  const fills = [{ count_fp: '1.00', yes_price_dollars: '0.5500', fee_cost: '0.017325' }];
  const a = M.reconcile({ side: 'buy', fills, balanceBefore: 10, balanceAfter: 10 - 0.55 - 0.017325 });
  assert.equal(a.feeCostEqualsModel, true); assert.equal(a.feeCostEqualsNetFee, true); assert.equal(a.balanceMatchesRevenueMinusFeeCost, true);
  const b = M.reconcile({ side: 'buy', fills, balanceBefore: 10, balanceAfter: 10 - 0.5675 });
  assert.equal(b.feeCostEqualsNetFee, false); assert.equal(b.feeCostEqualsModel, true); assert.equal(b.balanceMatchesRevenueMinusFeeCost, false);
  const s = M.reconcile({ side: 'sell', fills: [{ count_fp: '1.00', yes_price_dollars: '0.5000', fee_cost: '0.0175' }], balanceBefore: 10, balanceAfter: 10.4825 });
  assert.equal(s.revenue, 0.5); assert.equal(s.balanceMatchesRevenueMinusFeeCost, true);
});
test('script is Demo-only, capped, never imported by the app, and orders need --confirm-demo', () => {
  assert.equal(M.HOST, 'https://external-api.demo.kalshi.co');
  assert.doesNotMatch(src, /external-api\.kalshi\.com|api\.elections\.kalshi\.com/);
  assert.match(src, /MAX_CYCLES = 3/);
  assert.ok(src.indexOf("if (!confirm) { log('Dry run finished") < src.indexOf('const buy = await runOrder'));
  for (const f of ['server.js', 'cm150.js', 'cm150-exit.js']) assert.doesNotMatch(fs.readFileSync(path.join(__dirname, '..', f), 'utf8'), /demo-fill-measure/);
});
test('credentials are never printed and a missing key stops before any request', () => {
  assert.throws(() => M.loadCreds({}), /Nothing was sent/);
  assert.throws(() => M.loadCreds({ DEMO_KEY_ID: 'x', DEMO_KEY_FILE: path.join(os.tmpdir(), 'no-such-key.pem') }), /Nothing was sent/);
  assert.doesNotMatch(src, /console\.(log|error)\([^)]*(keyId|privateKey|creds\.key|DEMO_KEY)/);
  assert.doesNotMatch(src, /log\([^)]*(keyId|DEMO_KEY_ID)/);
});

test('DOWN path: NO buys go to the ask book, NO sells to the bid book, and NO fills are priced as 1 minus the YES price', () => {
  assert.equal(M.bookFor('yes', 'buy'), 'bid'); assert.equal(M.bookFor('yes', 'sell'), 'ask');
  assert.equal(M.bookFor('no', 'buy'), 'ask'); assert.equal(M.bookFor('no', 'sell'), 'bid');
  const buy = M.reconcile({ side: 'buy', contract: 'no', fills: [{ count_fp: '1.00', yes_price_dollars: '0.3800', fee_cost: '0.0165' }], balanceBefore: 10, balanceAfter: 10 - 0.62 - 0.0165 });
  assert.equal(buy.revenue, -0.62); assert.equal(buy.balanceMatchesRevenueMinusFeeCost, true);
  assert.equal(buy.model, M.modelFee(1, 0.62));
  const sell = M.reconcile({ side: 'sell', contract: 'no', fills: [{ count_fp: '1.00', yes_price_dollars: '0.3700', fee_cost: '0.0165' }], balanceBefore: 10, balanceAfter: 10 + 0.63 - 0.0165 });
  assert.equal(sell.revenue, 0.63); assert.equal(sell.balanceMatchesRevenueMinusFeeCost, true);
});
test('an unknown --side stops before any request', () => { assert.match(src, /--side must be yes or no\. Nothing was sent/); });
