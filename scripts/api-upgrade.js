#!/usr/bin/env node
'use strict';
// v341. Usage: node scripts/api-upgrade.js            (look only: shows your tier and what would be sent, sends nothing that changes the account)
//        node scripts/api-upgrade.js --yes-upgrade    (sends the ONE upgrade request, then shows the tier again)
// The request is POST /trade-api/v2/account/api_usage_level/upgrade. Per Kalshi's docs it grants the Advanced rate-limit level, costs 30 write tokens,
// needs at least 1 of your last 100 orders to have been placed through the API, and the grant is described as permanent. Nothing else is called.
// It only runs when the tier is basic, only once per run, and never retries. The saved API key is read to sign the request and is never printed.
const fs = require('fs');
const Tier = require('./api-tier-check');
const BASES = { live: 'https://api.elections.kalshi.com', demo: 'https://demo-api.kalshi.co' };
const UP = '/trade-api/v2/account/api_usage_level/upgrade';
async function call(fetchImpl, env, creds, method, path) {
  const res = await fetchImpl(BASES[env] + path, { method, headers: { Accept: 'application/json', ...Tier.sign(creds, method, path, Date.now().toString()) }, signal: AbortSignal.timeout(8000) });
  let json = null; try { json = JSON.parse(await res.text()); } catch {}
  return { status: res.status, ok: res.ok, json };
}
async function run({ argv = [], store, env = 'live', fetchImpl = fetch, log = console.log } = {}) {
  const creds = Tier.pickCreds(store, env);
  if (!creds) { log(`No saved ${env} API key found.`); return 'no-key'; }
  let before;
  try { const r = await call(fetchImpl, env, creds, 'GET', Tier.PATH); if (!r.ok) { log(`Could not read the tier (HTTP ${r.status}). Nothing was sent.`); return 'read-failed'; } before = Tier.summarize(r.json); }
  catch (e) { log('Could not read the tier: ' + String(e.message).slice(0, 100)); return 'read-failed'; }
  log(Tier.format(before), '');
  if (before.usageTier !== 'basic') { log(`Tier is ${before.usageTier}, not basic. No upgrade is needed and nothing was sent.`); return 'not-basic'; }
  if (!argv.includes('--yes-upgrade')) { log('LOOK ONLY. To claim the Advanced level, run again with --yes-upgrade. That sends one request and cannot be undone from here.'); return 'dry-run'; }
  let r;
  try { r = await call(fetchImpl, env, creds, 'POST', UP); } catch (e) { log('Upgrade request failed: ' + String(e.message).slice(0, 100) + '. It was not repeated.'); return 'post-failed'; }
  if (r.status === 403) { log('Kalshi refused (HTTP 403): none of your last 100 orders was placed through the API. Nothing changed.'); return 'refused'; }
  if (r.status === 429) { log('Kalshi said too many requests (HTTP 429). It was not repeated. Try later.'); return 'limited'; }
  if (!r.ok) { log(`Kalshi answered HTTP ${r.status}. It was not repeated.`); return 'failed'; }
  log(`Upgrade request accepted (HTTP ${r.status}). Checking the tier again:`, '');
  try { const a = await call(fetchImpl, env, creds, 'GET', Tier.PATH); log(a.ok ? Tier.format(Tier.summarize(a.json)) : `Tier re-check failed (HTTP ${a.status}).`); } catch { log('Tier re-check failed.'); }
  return 'upgraded';
}
module.exports = { run, UP };
if (require.main === module) {
  const a = process.argv.slice(2), i = a.indexOf('--data'), file = i >= 0 ? a[i + 1] : '/var/lib/spread-guard/data.json';
  let store; try { store = JSON.parse(fs.readFileSync(file, 'utf8')); } catch { console.log('Could not read the app data file.'); process.exit(0); }
  run({ argv: a, store });
}
