'use strict';
const test = require('node:test'), assert = require('node:assert'), crypto = require('crypto');
const Tier = require('../scripts/api-tier-check'), Streak = require('../scripts/streak-report');
test('tier check picks the saved key for the env and signs without printing it', () => {
  const { privateKey } = crypto.generateKeyPairSync('ed25519');
  const pem = privateKey.export({ type: 'pkcs8', format: 'pem' });
  const store = { a: { creds: { keyId: 'K1', privateKey: pem, env: 'demo' } }, b: { creds: { keyId: 'K2', privateKey: pem } }, c: {} };
  assert.equal(Tier.pickCreds(store, 'live').keyId, 'K2'); assert.equal(Tier.pickCreds(store, 'demo').keyId, 'K1'); assert.equal(Tier.pickCreds({}, 'live'), null);
  const h = Tier.sign(Tier.pickCreds(store, 'live'), 'GET', Tier.PATH, '123');
  assert.equal(h['KALSHI-ACCESS-KEY'], 'K2'); assert.ok(h['KALSHI-ACCESS-SIGNATURE'].length > 20); assert.equal(Tier.PATH, '/trade-api/v2/account/limits');
});
test('tier summary keeps only the limit fields', () => {
  const j = { usage_tier: 'basic', read: { refill_rate: 200, bucket_capacity: 600, secret: 'x' }, write: { refill_rate: 100, bucket_capacity: 300 }, grants: [{ exchange_instance: 'event_contract', level: 'basic', source: 'default', expires_ts: null, token: 'zzz' }], privateKey: 'NO' };
  const s = Tier.summarize(j), txt = Tier.format(s);
  assert.equal(s.usageTier, 'basic'); assert.equal(s.read.refillRate, 200); assert.ok(!JSON.stringify(s).includes('zzz')); assert.ok(!txt.includes('NO')); assert.match(txt, /tier\s+basic/); assert.match(txt, /permanent/);
  assert.match(Tier.format(Tier.summarize({})), /none listed/);
});
const T = (ts, pnl, extra = {}) => ({ mode: 'live', type: 'closed', ts, pnl, ...extra });
test('streak context counts runs, last five and the day result', () => {
  const rows = [T('2026-12-06T15:00:00Z', 1), T('2026-12-06T15:10:00Z', 2), T('2026-12-06T15:20:00Z', -1), T('2026-12-06T15:30:00Z', -2), T('2026-12-06T15:40:00Z', -1), T('2026-12-06T15:50:00Z', 3), T('2026-12-07T15:00:00Z', 1)];
  const c = Streak.context(rows);
  assert.deepEqual(c.map(x => x.streak), [0, 1, 2, -1, -2, -3, 1]);
  assert.equal(c[5].last5Wins, 2); assert.equal(c[5].last5N, 5); assert.ok(Math.abs(c[5].dayPnlBefore - -1) < 1e-9);
  assert.equal(c[6].dayPnlBefore, 0);
});
test('streak report marks small groups and lists stops', () => {
  const rows = [T('2026-12-06T15:00:00Z', 1), T('2026-12-06T15:10:00Z', 2), T('2026-12-06T15:20:00Z', -2.1, { how: 'contract stop', side: 'UP', entry: 0.6, exit: 0.48 })];
  const out = Streak.build(rows, []);
  assert.match(out, /too early/); assert.match(out, /after 2\+ wins in a row/); assert.match(out, /CONTRACT-STOP EXITS/); assert.match(out, /no market record/);
  assert.match(Streak.build([], []), /none yet/);
});
