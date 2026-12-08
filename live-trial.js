'use strict';
// v295 capped Live trial for Crowd Momentum. Pure helpers only; server.js wires them in.
// Off by default and never persisted: the flag lives in memory and is gone after any restart.
const LIMITS = Object.freeze({ maxContracts: 15, maxTradeDollars: 10, maxAskCents: 69, dayLossDollars: 50, maxTransferDollars: 11, maxTransferTotal: 60, mismatchGraceMs: 20000, fillsWaitMs: 8000 });
const CONFIRM = 'LIVE TRIAL 1 CONTRACT';

function active(b) { return !!b && b.settings?.mode === 'live' && b.liveTrial?.on === true; }

// Reasons the trial may not be switched on. Empty list means allowed.
function enableBlockers(b, profileOk) {
  const out = [];
  if (!b || b.settings?.mode !== 'live') out.push('Select Live mode first.');
  if (b?.running) out.push('Stop the bot first.');
  if (b?.armedLive) out.push('Disarm first.');
  if (b?.open || (Number.isFinite(b?.position) && b.position !== 0) || b?.pendingSettle?.length) out.push('Close positions and wait for settlement first.');
  if (!profileOk) out.push('Load the Crowd Momentum +$1.50 profile first.');
  return out;
}

// A buy may be sent only if the quoted ask is known and at or under the ceiling.
function buyAllowed(askCents) {
  if (!Number.isFinite(askCents) || askCents <= 0) return { ok: false, reason: 'No verified ask. No buy sent.' };
  if (askCents > LIMITS.maxAskCents) return { ok: false, reason: `Ask ${askCents}c is above the ${LIMITS.maxAskCents}c ceiling. No buy sent.` };
  return { ok: true };
}

// Size a trade: the normal dollars-per-trade count, never above the contract cap, and the whole cost
// (price plus fee) never above the per-trade dollar cap. Returns 0 when not even one contract fits.
function capCount(count, askCents, feeFn) {
  const n = Math.floor(Number(count)), a = Number(askCents) / 100;
  if (!Number.isFinite(n) || n < 1 || !Number.isFinite(a) || a <= 0 || a >= 1 || typeof feeFn !== 'function') return 0;
  let c = Math.min(n, LIMITS.maxContracts);
  while (c > 0 && c * a + feeFn(c, a) > LIMITS.maxTradeDollars + 1e-9) c--;
  return c;
}

// The day-loss cap must be on and no looser than the trial limit.
function dayLossOk(safety) {
  return !!safety && safety.dayLossEnabled === true && Number(safety.dayLoss) > 0 && Number(safety.dayLoss) <= LIMITS.dayLossDollars;
}

// Cash in the market's shard. Returns null when it cannot be read exactly.
function shardCash(bal, idx) {
  if (!bal || typeof bal !== 'object') return null;
  const rows = Array.isArray(bal.balance_breakdown) ? bal.balance_breakdown : null;
  if (rows) {
    const row = rows.find(x => x.exchange_index === idx);
    if (row) { const v = Number(row.balance); return Number.isFinite(v) ? v : null; }
    return idx === 0 && Number.isFinite(Number(bal.balance_dollars)) ? Number(bal.balance_dollars) : null;
  }
  return Number.isFinite(Number(bal.balance_dollars)) ? Number(bal.balance_dollars) : null;
}

// The order response quotes average_fill_price in YES terms for both sides (measured on Demo, YES and NO orders).
// The price of the contract we hold is the YES price for YES and 1 minus the YES price for NO. No guessing.
function ownPrice(avgYes, side) {
  const y = Number(avgYes);
  if (!Number.isFinite(y) || y <= 0 || y >= 1) return null;
  return side === 'no' ? 1 - y : y;
}

// Compare the order response with the exchange fill records for that order.
// side is 'yes' or 'no'; fills carry YES prices. Anything unclear is not ok.
function verifyFills({ side, respFilled, respPx, fills }) {
  if (!Array.isArray(fills) || !fills.length) return { ok: false, reason: 'No fill record found for the order.' };
  let count = 0, notional = 0, fee = 0;
  for (const f of fills) {
    const c = Number(f.count_fp), p = Number(f.yes_price_dollars), fc = Number(f.fee_cost);
    if (![c, p, fc].every(Number.isFinite) || c <= 0 || p <= 0 || p >= 1 || fc < 0) return { ok: false, reason: 'A fill record is incomplete.' };
    count += c; notional += c * p; fee += fc;
  }
  if (Math.abs(count - Number(respFilled)) > 1e-9) return { ok: false, reason: `Fill count ${count} differs from the order response ${respFilled}.` };
  const yes = notional / count;
  const px = side === 'no' ? 1 - yes : yes;
  if (!Number.isFinite(Number(respPx)) || Math.abs(px - Number(respPx)) > 0.0005) return { ok: false, reason: `Fill price ${px.toFixed(4)} differs from the recorded price ${respPx}.` };
  return { ok: true, count, px: Math.round(px * 1e4) / 1e4, fee: Math.round(fee * 1e6) / 1e6 };
}

// Decide whether the bot's record and the exchange agree. Pure; grace handled by the caller.
function mismatch({ owned, exchange, recordedCount, recordedSide, heldSide }) {
  if (!Number.isFinite(exchange)) return null;
  if (!owned) return exchange !== 0 ? 'Exchange shows a position that has no recorded fill.' : null;
  if (heldSide !== recordedSide || Math.abs(Math.abs(exchange) - recordedCount) > 1e-9) return 'Exchange position differs from the recorded fills.';
  return null;
}

// ---------- v312 options (in memory with the trial; never persisted) ----------
const DIP = Object.freeze({ minBid: 90, drop: 4, confirmMs: 1500, minBidRange: [80, 98], dropRange: [2, 15], bookMaxAgeMs: 2000, bookEveryMs: 400 });
const STOP = Object.freeze({ size: 10, sizeRange: [6, 15], confirmMs: 1000 }); // v320 contract stop
// v350: when on, the trial sends no DOWN buy. Off by default, held in memory with the trial like the other options, so a restart clears it.
const downPaused = b => active(b) && b.liveTrial.pauseDown === true;
const realBookOn = b => active(b) && b.liveTrial.realBook === true;
const stopOn = b => realBookOn(b) && b.liveTrial.contractStop === true;
// v357: when on (needs the contract stop on), the +$1.50 profit barrier does not sell; only the contract stop, spot reversal and settlement end a trade. Off by default, in memory with the trial.
const noTrailOn = b => stopOn(b) && b.liveTrial.noTrail === true;
const dipOn = b => realBookOn(b) && b.liveTrial.dipExit === true;
// Validate an options request. Returns { error } or { options }.
function parseOptions(body, cur = {}) {
  const o = { realBook: cur.realBook === true, dipExit: cur.dipExit === true, dipMinBid: Number(cur.dipMinBid) || DIP.minBid, dipDrop: Number(cur.dipDrop) || DIP.drop, contractStop: cur.contractStop === true, stopSize: Number(cur.stopSize) || STOP.size, pauseDown: cur.pauseDown === true, noTrail: cur.noTrail === true };
  if (body.realBook !== undefined) o.realBook = body.realBook === true;
  if (body.dipExit !== undefined) o.dipExit = body.dipExit === true;
  if (body.dipMinBid !== undefined) o.dipMinBid = Number(body.dipMinBid);
  if (body.dipDrop !== undefined) o.dipDrop = Number(body.dipDrop);
  if (body.contractStop !== undefined) o.contractStop = body.contractStop === true;
  if (body.stopSize !== undefined) o.stopSize = Number(body.stopSize);
  if (body.noTrail !== undefined) o.noTrail = body.noTrail === true;
  if (body.pauseDown !== undefined) o.pauseDown = body.pauseDown === true; // v350: default off; in memory with the trial
  if (!Number.isInteger(o.dipMinBid) || o.dipMinBid < DIP.minBidRange[0] || o.dipMinBid > DIP.minBidRange[1]) return { error: `The dip exit start level must be a whole number from ${DIP.minBidRange[0]} to ${DIP.minBidRange[1]} cents.` };
  if (!Number.isInteger(o.dipDrop) || o.dipDrop < DIP.dropRange[0] || o.dipDrop > DIP.dropRange[1]) return { error: `The dip size must be a whole number from ${DIP.dropRange[0]} to ${DIP.dropRange[1]} cents.` };
  if (!Number.isInteger(o.stopSize) || o.stopSize < STOP.sizeRange[0] || o.stopSize > STOP.sizeRange[1]) return { error: `The stop size must be a whole number from ${STOP.sizeRange[0]} to ${STOP.sizeRange[1]} cents.` };
  if (o.dipExit && !o.realBook) return { error: 'The dip exit needs real-book exits turned on.' };
  if (o.contractStop && !o.realBook) return { error: 'The contract stop needs real-book exits turned on.' };
  if (o.noTrail && !o.contractStop) return { error: 'No profit trail needs the contract stop turned on, so a losing trade is still cut.' };
  return { options: o };
}
// Own-contract quote from the real order book. Bids are rounded down and asks up, so neither is ever flattering.
// Returns null unless both sides are present and the quote is not crossed.
function realBookQuote(book) {
  const { topOfBook } = require('./book-recorder');
  const up = topOfBook(book, 'UP'), dn = topOfBook(book, 'DOWN');
  if (![up.bid, up.ask, dn.bid, dn.ask].every(Number.isFinite)) return null;
  const q = { upBid: Math.floor(up.bid + 1e-9), upAsk: Math.ceil(up.ask - 1e-9), downBid: Math.floor(dn.bid + 1e-9), downAsk: Math.ceil(dn.ask - 1e-9) };
  if (q.upBid >= q.upAsk || q.downBid >= q.downAsk || q.upBid < 1 || q.downBid < 1) return null;
  return q;
}
// High-price dip exit. state lives on the open trade. Sells when the real bid, having reached minBid, has stayed
// at least `drop` cents under its peak for confirmMs. Pure; the caller supplies the clock.
function dipExit(state, bidCents, nowMs, cfg = {}) {
  const minBid = cfg.minBid ?? DIP.minBid, drop = cfg.drop ?? DIP.drop, confirmMs = cfg.confirmMs ?? DIP.confirmMs;
  if (!state || !Number.isFinite(bidCents) || bidCents <= 0) return { sell: false };
  state.peak = Number.isFinite(state.peak) ? Math.max(state.peak, bidCents) : bidCents;
  if (state.peak < minBid) { state.since = null; return { sell: false }; }
  if (bidCents <= state.peak - drop) {
    state.since = state.since || nowMs;
    if (nowMs - state.since >= confirmMs) return { sell: true, peak: state.peak, bid: bidCents, seconds: (nowMs - state.since) / 1000 };
    return { sell: false };
  }
  state.since = null; return { sell: false };
}

// v320 contract stop. Sells when the real bid has stayed at or below (entry price - size) cents for confirmMs.
// state lives on the open trade. Pure; the caller supplies the clock and the entry price in cents.
function contractStop(state, bidCents, entryCents, nowMs, cfg = {}) {
  const size = cfg.size ?? STOP.size, confirmMs = cfg.confirmMs ?? STOP.confirmMs;
  if (!state || !Number.isFinite(bidCents) || bidCents <= 0 || !Number.isFinite(entryCents) || entryCents <= 0) return { sell: false };
  const limit = entryCents - size;
  if (bidCents <= limit) {
    state.since = state.since || nowMs;
    if (nowMs - state.since >= confirmMs) return { sell: true, bid: bidCents, limit, entry: entryCents, seconds: (nowMs - state.since) / 1000 };
    return { sell: false };
  }
  state.since = null; return { sell: false };
}

module.exports = { STOP, downPaused, noTrailOn, stopOn, contractStop, DIP, realBookOn, dipOn, parseOptions, realBookQuote, dipExit, LIMITS, CONFIRM, active, enableBlockers, buyAllowed, dayLossOk, shardCash, capCount, ownPrice, verifyFills, mismatch };
