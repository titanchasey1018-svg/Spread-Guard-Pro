'use strict';
// Standalone Kalshi DEMO fill measurement. Not part of the bot and never imported by server.js.
// It answers three documentation gaps with real Demo fills:
//   1. How long after an order is sent do REST fills, the websocket fill message and the balance show it?
//   2. What does the fills field fee_cost equal: the model fee, or the net fee after rounding and rebate?
//   3. Does the balance change match revenue minus fee_cost?
// Safety: the host is hard-coded to Demo, order size is 1 contract, at most 3 buy-then-sell cycles, nothing is retried,
// and no order is sent unless --confirm-demo is passed. Credentials come only from two environment variables and are never printed.
//   DEMO_KEY_ID    Demo API key id
//   DEMO_KEY_FILE  path to the Demo private key PEM file
// Usage: node scripts/demo-fill-measure.js [--side yes|no] [--cycles N] [--confirm-demo]
// --side no measures the DOWN path the bot uses: buy NO is an ask-book order at the YES price 1 minus the NO price; sell NO is a reduce-only bid-book order.
const crypto = require('crypto');
const fs = require('fs');

const HOST = 'https://external-api.demo.kalshi.co';
const WS_URL = 'wss://user-ws.demo.kalshi.co/trade-api/ws/v2';
const API = '/trade-api/v2';
const MAX_CYCLES = 3;
const sleep = ms => new Promise(r => setTimeout(r, ms));
const r6 = x => Math.round(x * 1e6) / 1e6;
const ceil6 = x => Math.ceil(r6(x) * 1e6 - 1e-9) / 1e6;
const floor4 = x => Math.floor(r6(x) * 1e4 + 1e-9) / 1e4;
const usd = x => (x < 0 ? '-$' : '$') + Math.abs(x).toFixed(6);
const short = s => String(s || '').slice(0, 8);

function loadCreds(env = process.env) {
  const keyId = env.DEMO_KEY_ID, file = env.DEMO_KEY_FILE;
  if (!keyId || !file) throw new Error('Set DEMO_KEY_ID and DEMO_KEY_FILE first. Nothing was sent.');
  let pem; try { pem = fs.readFileSync(file, 'utf8'); } catch { throw new Error('Could not read DEMO_KEY_FILE. Nothing was sent.'); }
  let key; try { key = crypto.createPrivateKey(pem); } catch { throw new Error('DEMO_KEY_FILE is not a valid private key. Nothing was sent.'); }
  return { keyId, key };
}
function sign(creds, method, fullPath) {
  const ts = Date.now().toString();
  const msg = Buffer.from(ts + method.toUpperCase() + fullPath.split('?')[0]);
  const sig = creds.key.asymmetricKeyType === 'ed25519'
    ? crypto.sign(null, msg, creds.key)
    : crypto.sign('sha256', msg, { key: creds.key, padding: crypto.constants.RSA_PKCS1_PSS_PADDING, saltLength: crypto.constants.RSA_PSS_SALTLEN_DIGEST });
  return { 'KALSHI-ACCESS-KEY': creds.keyId, 'KALSHI-ACCESS-TIMESTAMP': ts, 'KALSHI-ACCESS-SIGNATURE': sig.toString('base64') };
}
async function call(creds, method, path, body) {
  const full = API + path;
  const headers = { Accept: 'application/json', ...sign(creds, method, full) };
  if (body) headers['Content-Type'] = 'application/json';
  const res = await fetch(HOST + full, { method, headers, body: body ? JSON.stringify(body) : undefined, redirect: 'error', signal: AbortSignal.timeout(10000) });
  const text = await res.text(); let json = null; try { json = JSON.parse(text); } catch {}
  if (!res.ok) { const e = new Error(`HTTP ${res.status} ${method} ${path.split('?')[0]} ${json?.code || json?.error?.code || ''}`.trim()); e.status = res.status; throw e; }
  return json;
}

// Pure helpers (tested offline).
function modelFee(count, priceDollars) { return ceil6(0.07 * count * priceDollars * (1 - priceDollars)); }
const MIN_SECONDS_TO_CLOSE = 240;
function pickMarket(markets, nowMs = Date.now()) {
  const ok = (markets || []).map(m => ({ t: m.ticker, bid: Number(m.yes_bid_dollars), ask: Number(m.yes_ask_dollars), closeMs: Date.parse(m.close_time) }))
    .filter(m => m.t && Number.isFinite(m.bid) && Number.isFinite(m.ask) && m.bid >= 0.2 && m.ask <= 0.8 && m.ask > m.bid && m.ask - m.bid <= 0.03
      && Number.isFinite(m.closeMs) && m.closeMs - nowMs >= MIN_SECONDS_TO_CLOSE * 1000);
  ok.sort((a, b) => (a.ask - a.bid) - (b.ask - b.bid));
  return ok[0] || null;
}
// Demo lists thousands of thinly quoted markets, so read the 15-minute BTC series first, then page through the rest (read-only, at most 15 pages).
async function findMarket(creds) {
  const s = await call(creds, 'GET', '/markets?status=open&limit=200&series_ticker=KXBTC15M');
  let pick = pickMarket(s.markets);
  if (pick) return pick;
  let cursor = '';
  for (let i = 0; i < 15 && !pick; i++) {
    const r = await call(creds, 'GET', '/markets?status=open&limit=1000&mve_filter=exclude' + (cursor ? '&cursor=' + encodeURIComponent(cursor) : ''));
    pick = pickMarket(r.markets);
    cursor = r.cursor;
    if (!cursor) break;
  }
  return pick;
}
// Which book an order goes to. YES: buy = bid, sell = ask. NO (DOWN): buy = ask, sell = bid. Price is always the YES price.
function bookFor(contract, action) { return (contract === 'no') === (action === 'buy') ? 'ask' : 'bid'; }
// Compare one order's recorded fills with the balance change. side 'buy' pays price, 'sell' receives it (YES book).
function reconcile({ side, fills, balanceBefore, balanceAfter, contract = 'yes' }) {
  const own = f => (contract === 'no' ? 1 - Number(f.yes_price_dollars) : Number(f.yes_price_dollars));
  const sum = (k) => r6(fills.reduce((a, f) => a + Number(f[k]), 0));
  const count = sum('count_fp');
  const revenue = r6(fills.reduce((a, f) => a + (side === 'buy' ? -1 : 1) * own(f) * Number(f.count_fp), 0));
  const feeCost = sum('fee_cost');
  const model = r6(fills.reduce((a, f) => a + modelFee(Number(f.count_fp), own(f)), 0));
  const balanceDelta = r6(balanceAfter - balanceBefore);
  const impliedNetFee = r6(revenue - balanceDelta);
  return { count, revenue, feeCost, model, balanceDelta, impliedNetFee,
    feeCostEqualsModel: Math.abs(feeCost - model) < 5e-7,
    feeCostEqualsNetFee: Math.abs(feeCost - impliedNetFee) < 5e-7,
    balanceMatchesRevenueMinusFeeCost: Math.abs(balanceDelta - r6(revenue - feeCost)) < 5e-7 };
}

async function readBalance(creds) { const b = await call(creds, 'GET', '/portfolio/balance'); return { dollars: Number(b.balance_dollars), updated: b.updated_ts }; }

async function openFillSocket(creds, log) {
  let WS; try { WS = require('ws'); } catch { log('websocket: ws module not found, skipped'); return null; }
  return await new Promise(resolve => {
    const seen = new Map(); let settled = false;
    const done = v => { if (!settled) { settled = true; resolve(v); } };
    let ws; try { ws = new WS(WS_URL, { headers: sign(creds, 'GET', '/trade-api/ws/v2') }); } catch { log('websocket: could not open, skipped'); return done(null); }
    ws.on('open', () => { ws.send(JSON.stringify({ id: 1, cmd: 'subscribe', params: { channels: ['fill'] } })); setTimeout(() => done({ seen, close: () => { try { ws.close(); } catch {} } }), 1500); });
    ws.on('message', d => { try { const m = JSON.parse(String(d)); if (m.type === 'fill' && m.msg?.order_id) { const a = seen.get(m.msg.order_id) || []; a.push({ at: Date.now(), fee_cost: m.msg.fee_cost }); seen.set(m.msg.order_id, a); } } catch {} });
    ws.on('error', () => { log('websocket: error, skipped'); done(null); });
    setTimeout(() => done(null), 6000);
  });
}

async function pollFills(creds, orderId, t0) {
  const start = Date.now(); let first = null, last = null, fills = [];
  while (Date.now() - start < 30000) {
    let page; try { page = await call(creds, 'GET', `/portfolio/fills?order_id=${encodeURIComponent(orderId)}`); } catch { await sleep(400); continue; }
    fills = page.fills || [];
    if (fills.length && first == null) first = Date.now() - t0;
    if (fills.length) { last = Date.now() - t0; if (Date.now() - start > 2500) break; }
    await sleep(300);
  }
  return { fills, firstVisibleMs: first, lastCheckMs: last };
}
async function pollBalance(creds, before, t0) {
  const start = Date.now(); let prev = null, changedAt = null, latest = before;
  while (Date.now() - start < 30000) {
    let b; try { b = await readBalance(creds); } catch { await sleep(1200); continue; }
    latest = b;
    if (Math.abs(b.dollars - before.dollars) > 1e-9 && changedAt == null) changedAt = Date.now() - t0;
    if (changedAt != null && prev != null && Math.abs(prev - b.dollars) < 1e-9) break;
    prev = b.dollars; await sleep(1200);
  }
  return { balance: latest, changedMs: changedAt };
}

async function runOrder({ creds, ticker, side, price, reduceOnly, sock, log, contract = 'yes' }) {
  const before = await readBalance(creds);
  const body = { ticker, client_order_id: crypto.randomUUID(), side: bookFor(contract, side), count: '1.00', price: price.toFixed(4),
    time_in_force: 'immediate_or_cancel', self_trade_prevention_type: 'taker_at_cross' };
  if (reduceOnly) body.reduce_only = true;
  const t0 = Date.now(); let resp;
  try { resp = await call(creds, 'POST', '/portfolio/events/orders', body); } catch (e) { log(`${side}: order rejected (${e.message}). Not retried.`); return { ok: false }; }
  const respMs = Date.now() - t0;
  log(`${side} 1 @ ${price.toFixed(4)}: response in ${respMs}ms, fill_count ${resp.fill_count}, remaining ${resp.remaining_count}, avg fill ${resp.average_fill_price ?? '-'}, avg fee/contract ${resp.average_fee_paid ?? '-'}, order ${short(resp.order_id)}`);
  if (!(Number(resp.fill_count) > 0)) { log(`${side}: no fill (immediate-or-cancel). Skipped, nothing assumed.`); return { ok: false }; }
  const f = await pollFills(creds, resp.order_id, t0);
  const b = await pollBalance(creds, before, t0);
  const ws = sock?.seen.get(resp.order_id);
  const rec = f.fills.length ? reconcile({ side, contract, fills: f.fills, balanceBefore: before.dollars, balanceAfter: b.balance.dollars }) : null;
  if (f.fills[0]) log(`  fill record: side ${f.fills[0].side ?? '-'}, action ${f.fills[0].action ?? '-'}, yes price ${f.fills[0].yes_price_dollars}, no price ${f.fills[0].no_price_dollars ?? '-'}, is_taker ${f.fills[0].is_taker ?? '-'}`);
  log(`  REST fill first visible after ${f.firstVisibleMs ?? 'never (30s)'}ms; fills seen ${f.fills.length}`);
  log(`  websocket fill message: ${sock ? (ws ? `arrived ${ws[0].at - t0}ms after send, fee_cost ${ws[0].fee_cost}` : 'none seen') : 'not measured'}`);
  log(`  balance changed after ${b.changedMs ?? 'never (30s)'}ms (before ${before.dollars}, after ${b.balance.dollars})`);
  if (rec) {
    log(`  revenue ${usd(rec.revenue)}, fee_cost ${usd(rec.feeCost)}, model fee (rounded up to 6 places) ${usd(rec.model)}, balance change ${usd(rec.balanceDelta)}, implied net fee ${usd(rec.impliedNetFee)}`);
    log(`  fee_cost equals model fee: ${rec.feeCostEqualsModel ? 'yes' : 'NO'} | fee_cost equals implied net fee: ${rec.feeCostEqualsNetFee ? 'yes' : 'NO'} | balance = revenue - fee_cost: ${rec.balanceMatchesRevenueMinusFeeCost ? 'yes' : 'NO'}`);
  }
  return { ok: true, orderId: resp.order_id, rec, firstVisibleMs: f.firstVisibleMs, balanceMs: b.changedMs, wsMs: ws ? ws[0].at - t0 : null };
}

async function main(argv) {
  const confirm = argv.includes('--confirm-demo');
  const si = argv.indexOf('--side'); const contract = si >= 0 ? argv[si + 1] : 'yes';
  if (!['yes', 'no'].includes(contract)) throw new Error('--side must be yes or no. Nothing was sent.');
  const ci = argv.indexOf('--cycles'); const cycles = Math.min(MAX_CYCLES, Math.max(1, ci >= 0 ? parseInt(argv[ci + 1], 10) || 1 : 2));
  const lines = []; const log = s => { lines.push(s); console.log(s); };
  const creds = loadCreds();
  log(`DEMO FILL MEASUREMENT ${new Date().toISOString()} host=${HOST} cycles=${cycles} contract=${contract.toUpperCase()} orders=${confirm ? 'ENABLED' : 'dry run (add --confirm-demo to place Demo orders)'}`);
  const bal = await readBalance(creds); log(`Demo balance ${bal.dollars}`);
  const pick = await findMarket(creds);
  if (!pick) { log('No open Demo market with a bid and ask between $0.20 and $0.80 and a spread of 3 cents or less and at least 4 minutes left before close. Skipped; nothing assumed.'); return save(lines); }
  log(`Market ${pick.t}: bid ${pick.bid}, ask ${pick.ask}`);
  if (!confirm) { log('Dry run finished. No orders were sent.'); return save(lines); }
  const sock = await openFillSocket(creds, log); log(sock ? 'websocket fill channel connected' : 'websocket fill channel not measured');
  const results = [];
  for (let i = 1; i <= cycles; i++) {
    log(`--- cycle ${i} of ${cycles} ---`);
    const m = (await call(creds, 'GET', '/markets/' + encodeURIComponent(pick.t))).market || {};
    const ask = Number(m.yes_ask_dollars), bid = Number(m.yes_bid_dollars);
    if (Date.parse(m.close_time) - Date.now() < 120000) { log('Market is about to close. Stopped; nothing assumed.'); break; }
    if (!(ask >= 0.2 && ask <= 0.8 && ask - bid <= 0.03)) { log('Quote moved outside the safe range. Stopped; nothing assumed.'); break; }
    const buyYesPrice = contract === 'no' ? bid : ask; // NO buy: willing to pay NO ask = 1 - YES bid
    if (contract === 'no') log(`NO ask ${(1 - bid).toFixed(4)}, YES price sent ${buyYesPrice.toFixed(4)}`);
    const buy = await runOrder({ creds, ticker: pick.t, side: 'buy', price: buyYesPrice, reduceOnly: false, sock, log, contract });
    results.push(buy); if (!buy.ok) break;
    await sleep(1500);
    const m2 = (await call(creds, 'GET', '/markets/' + encodeURIComponent(pick.t))).market || {};
    const bid2 = Number(m2.yes_bid_dollars), ask2 = Number(m2.yes_ask_dollars);
    const sellYesPrice = contract === 'no' ? ask2 : bid2; // NO sell: NO bid = 1 - YES ask
    if (!(sellYesPrice > 0 && sellYesPrice < 1)) { log('No bid to sell into. 1 contract left open in Demo. Stopped.'); break; }
    const sell = await runOrder({ creds, ticker: pick.t, side: 'sell', price: sellYesPrice, reduceOnly: true, sock, log, contract });
    results.push(sell); if (!sell.ok) { log('Sell did not fill. 1 Demo contract may remain open. Stopped; not retried.'); break; }
    await sleep(1500);
  }
  sock?.close();
  const ok = results.filter(r => r.ok && r.rec);
  const med = a => { const v = a.filter(Number.isFinite).sort((x, y) => x - y); return v.length ? v[Math.floor(v.length / 2)] : null; };
  log('=== SUMMARY ===');
  log(`orders measured ${ok.length}; fee_cost = model fee in ${ok.filter(r => r.rec.feeCostEqualsModel).length}; fee_cost = implied net fee in ${ok.filter(r => r.rec.feeCostEqualsNetFee).length}; balance = revenue - fee_cost in ${ok.filter(r => r.rec.balanceMatchesRevenueMinusFeeCost).length}`);
  log(`median ms to REST fill ${med(ok.map(r => r.firstVisibleMs))}, to websocket fill ${med(ok.map(r => r.wsMs))}, to balance change ${med(ok.map(r => r.balanceMs))}`);
  log(`Only ${ok.length} orders were measured. This is evidence, not proof; Demo rounding and timing may differ from production.`);
  return save(lines);
}
function save(lines) { const f = `/tmp/demo-fill-measure-${Date.now()}.txt`; fs.writeFileSync(f, lines.join('\n') + '\n'); console.log(`Saved ${f}`); }

if (require.main === module) main(process.argv.slice(2)).catch(e => { console.error('Stopped: ' + e.message); process.exit(1); });
module.exports = { bookFor, modelFee, pickMarket, reconcile, loadCreds, ceil6, floor4, HOST };
