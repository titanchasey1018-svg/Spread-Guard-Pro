'use strict';
const test = require('node:test'), assert = require('node:assert'), crypto = require('crypto');
const Up = require('../scripts/api-upgrade');
const { privateKey } = crypto.generateKeyPairSync('ed25519');
const store = { a: { creds: { keyId: 'K', privateKey: privateKey.export({ type: 'pkcs8', format: 'pem' }) } } };
const lim = tier => ({ usage_tier: tier, read: { refill_rate: 200, bucket_capacity: 600 }, write: { refill_rate: 100, bucket_capacity: 100 }, grants: [] });
function fake(tier, postStatus = 201) {
  const calls = [];
  const f = async (url, o) => { calls.push(o.method + ' ' + new URL(url).pathname); const post = o.method === 'POST';
    return { status: post ? postStatus : 200, ok: (post ? postStatus : 200) < 400, text: async () => post ? '' : JSON.stringify(lim(post ? tier : tier)) }; };
  return { f, calls };
}
const run = (argv, tier, post) => { const x = fake(tier, post), out = []; return Up.run({ argv, store, fetchImpl: x.f, log: (...a) => out.push(a.join(' ')) }).then(r => ({ r, calls: x.calls, out: out.join('\n') })); };
test('without the flag nothing is posted', async () => { const x = await run([], 'basic'); assert.equal(x.r, 'dry-run'); assert.deepEqual(x.calls, ['GET /trade-api/v2/account/limits']); });
test('with the flag one post is sent, then the tier is read again', async () => { const x = await run(['--yes-upgrade'], 'basic'); assert.equal(x.r, 'upgraded'); assert.equal(x.calls.filter(c => c.startsWith('POST')).length, 1); assert.equal(x.calls[1], 'POST ' + Up.UP); });
test('a tier above basic is never posted', async () => { const x = await run(['--yes-upgrade'], 'advanced'); assert.equal(x.r, 'not-basic'); assert.ok(!x.calls.some(c => c.startsWith('POST'))); });
test('refusal and rate limit are reported and not retried', async () => {
  const a = await run(['--yes-upgrade'], 'basic', 403); assert.equal(a.r, 'refused'); assert.equal(a.calls.filter(c => c.startsWith('POST')).length, 1);
  const b = await run(['--yes-upgrade'], 'basic', 429); assert.equal(b.r, 'limited'); assert.equal(b.calls.filter(c => c.startsWith('POST')).length, 1);
});
test('no saved key sends nothing', async () => { const out = []; const r = await Up.run({ argv: ['--yes-upgrade'], store: {}, fetchImpl: async () => { throw new Error('no'); }, log: x => out.push(x) }); assert.equal(r, 'no-key'); });
