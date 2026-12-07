#!/usr/bin/env node
'use strict';
// v340. Read-only. Usage: node scripts/api-tier-check.js [--data /var/lib/spread-guard/data.json] [--env live|demo]
// Sends ONE signed GET /trade-api/v2/account/limits and prints only: usage tier, read and write refill rate and bucket size, and the grants (exchange, level, source, expiry).
// It reads the API key already saved by the app, never prints it, and calls nothing that changes the account (it does not call the upgrade endpoint).
const crypto = require('crypto'), fs = require('fs');
const BASES = { live: 'https://api.elections.kalshi.com', demo: 'https://demo-api.kalshi.co' };
const PATH = '/trade-api/v2/account/limits';
function pickCreds(store, env) {
  for (const v of Object.values(store || {})) {
    const c = v && v.creds;
    if (c && c.keyId && c.privateKey && (c.env || 'live') === env) return c;
  }
  return null;
}
function sign(creds, method, fullPath, ts) {
  const key = crypto.createPrivateKey(creds.privateKey), msg = ts + method.toUpperCase() + fullPath.split('?')[0];
  const sig = key.asymmetricKeyType === 'ed25519' ? crypto.sign(null, Buffer.from(msg), key)
    : crypto.sign('sha256', Buffer.from(msg), { key, padding: crypto.constants.RSA_PKCS1_PSS_PADDING, saltLength: crypto.constants.RSA_PSS_SALTLEN_DIGEST });
  return { 'KALSHI-ACCESS-KEY': creds.keyId, 'KALSHI-ACCESS-TIMESTAMP': ts, 'KALSHI-ACCESS-SIGNATURE': sig.toString('base64') };
}
const safe = x => (typeof x === 'number' && Number.isFinite(x)) ? x : (typeof x === 'string' ? x.slice(0, 40) : null);
function summarize(j) {
  const bucket = b => ({ refillRate: safe(b?.refill_rate), bucketCapacity: safe(b?.bucket_capacity) });
  return { usageTier: safe(j?.usage_tier), read: bucket(j?.read), write: bucket(j?.write),
    grants: (Array.isArray(j?.grants) ? j.grants : []).slice(0, 20).map(g => ({ exchange: safe(g?.exchange_instance), level: safe(g?.level), source: safe(g?.source), expiresTs: safe(g?.expires_ts) })) };
}
function format(s) {
  const exp = t => t === null || t === undefined ? 'no expiry (permanent)' : new Date(t > 1e12 ? t : t * 1000).toISOString();
  const out = ['KALSHI API USAGE LEVEL  (read-only check; nothing changed)', '', `  tier        ${s.usageTier}`,
    `  read        ${s.read.refillRate} tokens/s refill, bucket ${s.read.bucketCapacity}`, `  write       ${s.write.refillRate} tokens/s refill, bucket ${s.write.bucketCapacity}`,
    '  most requests cost 10 tokens, so tokens/s divided by 10 is about how many requests per second', '', `  grants (${s.grants.length}):`];
  for (const g of s.grants) out.push(`    ${g.exchange || '?'}  ${g.level || '?'}  source ${g.source || '?'}  ${exp(g.expiresTs)}`);
  if (!s.grants.length) out.push('    none listed');
  return out.join('\n');
}
module.exports = { pickCreds, sign, summarize, format, PATH };
if (require.main === module) {
  (async () => {
    const a = process.argv.slice(2), arg = k => { const i = a.indexOf(k); return i >= 0 ? a[i + 1] : undefined; };
    const env = arg('--env') || 'live', file = arg('--data') || '/var/lib/spread-guard/data.json';
    let store; try { store = JSON.parse(fs.readFileSync(file, 'utf8')); } catch { console.log('Could not read the app data file.'); return; }
    const creds = pickCreds(store, env); if (!creds) { console.log(`No saved ${env} API key found.`); return; }
    try {
      const res = await fetch(BASES[env] + PATH, { method: 'GET', headers: { Accept: 'application/json', ...sign(creds, 'GET', PATH, Date.now().toString()) }, signal: AbortSignal.timeout(8000) });
      if (!res.ok) { console.log(`Kalshi answered HTTP ${res.status}. Nothing else is shown.`); return; }
      console.log(format(summarize(await res.json())));
    } catch (e) { console.log('Request failed: ' + String(e.message).slice(0, 120)); }
  })();
}
