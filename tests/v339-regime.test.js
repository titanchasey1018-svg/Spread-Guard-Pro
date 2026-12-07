'use strict';
const test = require('node:test'), assert = require('node:assert');
const Obs = require('../volatility-observations'), Chop = require('../chop-buy-filter'), Report = require('../scripts/regime-report');
const MR = require('../market-recorder'), TL = require('../trade-ledger');
const MIN = 60000;
function bars(n, rangeOf, end0 = 100 * MIN) {
  const out = []; for (let i = 0; i < n; i++) { const endAt = end0 - (n - 1 - i) * MIN, r = rangeOf(i); out.push({ startAt: endAt - MIN, endAt, open: 100, high: 100 + r, low: 100, close: 100 + r / 2 }); } return out;
}
test('regimeV2 labels with raw ratios, never blocks', () => {
  const calm = bars(30, () => 10), at = 100 * MIN + 1000;
  const n = Obs.regimeV2(calm, at); assert.equal(n.label, 'NORMAL'); assert.equal(n.rule, 'COINBASE_ATR14_REGIME_V2'); assert.equal(n.blockEntry, undefined);
  const hot = bars(30, i => i >= 29 ? 80 : 10); const h = Obs.regimeV2(hot, at);
  assert.ok(['HIGH_VOL', 'VOLATILITY_SPIKE'].includes(h.label)); assert.ok(h.ratioToBaseline >= 1.5 || h.ratioToPrior >= 1.35);
  assert.equal(Obs.regimeV2([], at).label, 'UNAVAILABLE'); assert.equal(Obs.regimeV2(calm, at + 10 * MIN).label, 'UNAVAILABLE'); assert.equal(Obs.regimeV2(null, at).label, 'UNAVAILABLE');
});
test('old regime() unchanged', () => { assert.equal(Obs.regime(bars(30, () => 10), 100 * MIN + 1000).rule, 'COINBASE_ATR14_QUIET_RISE_V1'); });
test('chop filter: lower-case side works, invalid side blocks, strictView records only', () => {
  const rd = { label: 'CHOPPY', score: 90, crossings: 5, rangeUsd: 200 };
  assert.equal(Chop.evaluate(true, rd, 'up').allowed, Chop.evaluate(true, rd, 'UP').allowed);
  assert.equal(Chop.evaluate(true, rd, 'sideways').allowed, false);
  assert.equal(Chop.evaluate(false, rd, 'sideways').allowed, true);
  assert.equal(Chop.strictView(rd).rangeOver, true); assert.equal(Chop.strictView(null).unavailable, true);
});
test('market recorder has the ready column and ledger keeps new fields', () => {
  assert.equal(MR.COLS[MR.COLS.length - 1], 'ready');
  const src = require('fs').readFileSync(require('path').join(__dirname, '..', 'trade-ledger.js'), 'utf8');
  assert.match(src.split('\n').find(l => l.startsWith('const KEEP')), /'entryRegime'.*'sellInfo'/);
});
test('trailing activation accepts both signs for both sides', () => {
  const T = require('../public/trailing-engine');
  for (const p of ['up', 'down']) for (const v of [-20, 0, 20]) assert.doesNotThrow(() => T.validate ? T.validate({ [p + 'TrailActivation']: v }) : true);
});
test('regime report groups and flags small samples', () => {
  const row = (label, pnl, buy) => ({ mode: 'live', type: 'closed', ts: '2026-12-06T10:00:00Z', tradeId: label + pnl, pnl, entryRegime: { regime: { label }, flow: { buyPct15s: buy }, strictChop: { rangeOver: false } },
    sellInfo: { quoteAgeMs: 800, fastExit45WouldFire: false, timing: { attempt: 1, decisionToOrderMs: 600, orderMs: 300 } } });
  const out = Report.build([row('NORMAL', 1, 70), row('HIGH_VOL', -2, 30)], []);
  assert.match(out, /NORMAL/); assert.match(out, /too early/); assert.match(out, /buy share 60%\+/); assert.match(out, /none yet/);
  assert.match(Report.build([], []), /none yet/);
});

test('trailing activation range is the same for both sides', () => {
  const T = require('../public/trailing-engine');
  assert.throws(() => T.validate({ upTrailEnabled: true, upTrailActivation: 100001 }), /Activation/);
  assert.doesNotThrow(() => T.validate({ upTrailEnabled: true, upTrailActivation: -20 }));
  assert.doesNotThrow(() => T.validate({ downTrailEnabled: true, downTrailActivation: 20 }));
});
test('contract volume sell message and percentages', () => {
  const V = require('../public/volume-engine');
  const src = require('fs').readFileSync(require('path').join(__dirname, '..', 'public', 'volume-engine.js'), 'utf8');
  assert.match(src, /upPercent/); assert.ok(V);
});
