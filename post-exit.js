'use strict';
// Read-only record of what a sold contract's bid did after the sell: at 30s, at 60s, and the last bid
// seen before the market rolled. Never used in an entry or exit decision. Trackers live in memory only,
// so a restart drops any that are still open. Missing data stays null, never guessed.
const MAX_TRACKERS = 20, MAX_MS = 20 * 60 * 1000;
const bidFor = (side, q) => { const v = Number(side === 'yes' ? q?.upBid : q?.downBid); return Number.isFinite(v) && v > 0 ? v : null; };
function track(list, t) {
  if (!Array.isArray(list) || !t || !t.tradeId || !t.ticker || (t.side !== 'yes' && t.side !== 'no') || !Number.isFinite(t.soldAt)) return null;
  const rec = { tradeId: t.tradeId, ticker: t.ticker, side: t.side, soldAt: t.soldAt,
    soldPx: Number.isFinite(t.soldPx) ? Math.round(t.soldPx * 100) : null, bid30: null, bid60: null, lastBid: null, lastAt: null, done: false };
  list.push(rec);
  while (list.length > MAX_TRACKERS) list.shift();
  return rec;
}
// Returns the trackers that changed on this call. A tracker is finished when the market rolls or 20 minutes pass.
function observe(list, ticker, quote, now) {
  const changed = [];
  if (!Array.isArray(list) || !Number.isFinite(now)) return changed;
  for (const t of list) {
    if (t.done) continue;
    let ch = false;
    if (t.ticker === ticker) {
      const bid = bidFor(t.side, quote);
      if (bid !== null && now >= t.soldAt) {
        t.lastBid = bid; t.lastAt = now; ch = true;
        if (t.bid30 === null && now - t.soldAt >= 30000) t.bid30 = bid;
        if (t.bid60 === null && now - t.soldAt >= 60000) t.bid60 = bid;
      }
    } else { t.done = true; ch = true; }
    if (!t.done && now - t.soldAt > MAX_MS) { t.done = true; ch = true; }
    if (ch) changed.push(t);
  }
  return changed;
}
const summary = t => ({ soldPx: t.soldPx, bid30: t.bid30, bid60: t.bid60, lastBid: t.lastBid, complete: t.done === true });
const c = v => (v === null || v === undefined ? 'n/a' : `${v}¢`);
function label(t) { return `sold at ${c(t.soldPx)} -> 30s ${c(t.bid30)} · 60s ${c(t.bid60)} · last bid seen ${c(t.lastBid)}`; }
module.exports = { track, observe, summary, label, bidFor };
