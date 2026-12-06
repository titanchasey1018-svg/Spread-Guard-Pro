'use strict';
// Read-only record of a trade's price path: one sample whenever the sold side's bid changes or the
// Coinbase spot moves $2, plus a slow heartbeat. Samples are [seconds since the buy (0.1s), bid in cents,
// net profit in cents after fees, Coinbase Now vs target in dollars or null, Kalshi Now vs target or null, the held side's ask in cents or null, the exchange spread in dollars or null, All vs target in dollars or null (v287), Binance 3-second price change in dollars or null (v332)].
// Never used in an entry or exit decision. A missing bid is skipped, never guessed.
const MAX_SAMPLES = 1500, HEARTBEAT_MS = 5000, SPOT_STEP = 2;
const money = v => (v !== null && v !== undefined && v !== '' && Number.isFinite(Number(v)) ? Math.round(Number(v) * 100) / 100 : null);
function sample(open, { nowMs, bid, net, spot, kalshi, ask, xspread, all, binance }) {
  if (!open || !Number.isFinite(nowMs) || !Number.isFinite(bid) || bid <= 0 || !Number.isFinite(net)) return false;
  if (!Number.isFinite(open.pathStart)) open.pathStart = Number.isFinite(open.startedAt) ? open.startedAt : nowMs;
  if (!Array.isArray(open.path)) open.path = [];
  if (open.path.length >= MAX_SAMPLES) return false;
  const last = open.path.length ? open.path[open.path.length - 1] : null;
  const t = Math.max(0, Math.round((nowMs - open.pathStart) / 100) / 10);
  const sp = money(spot), ka = money(kalshi);
  const moved = last && sp !== null && last[3] !== null && last[3] !== undefined && Math.abs(sp - last[3]) >= SPOT_STEP;
  if (last && last[1] === bid && !moved && (t - last[0]) * 1000 < HEARTBEAT_MS) return false;
  const ak = Number.isFinite(ask) && ask > 0 ? ask : null;
  open.path.push([t, bid, Math.round(net * 100), sp, ka, ak, money(xspread), money(all), money(binance)]);
  return true;
}
// A copy for the saved trade row, or null when nothing was recorded.
function compact(open) {
  return Array.isArray(open?.path) && open.path.length ? open.path.map(s => s.slice()) : null;
}
module.exports = { sample, compact, MAX_SAMPLES, HEARTBEAT_MS };
