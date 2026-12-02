'use strict';
// Read-only record of a trade's price path: one sample whenever the sold side's bid changes, plus a
// slow heartbeat. Samples are [seconds since the buy (0.1s), bid in cents, net profit in cents after fees].
// Never used in an entry or exit decision. A missing bid is skipped, never guessed.
const MAX_SAMPLES = 1500, HEARTBEAT_MS = 5000;
function sample(open, { nowMs, bid, net }) {
  if (!open || !Number.isFinite(nowMs) || !Number.isFinite(bid) || bid <= 0 || !Number.isFinite(net)) return false;
  if (!Number.isFinite(open.pathStart)) open.pathStart = Number.isFinite(open.startedAt) ? open.startedAt : nowMs;
  if (!Array.isArray(open.path)) open.path = [];
  if (open.path.length >= MAX_SAMPLES) return false;
  const last = open.path.length ? open.path[open.path.length - 1] : null;
  const t = Math.max(0, Math.round((nowMs - open.pathStart) / 100) / 10);
  if (last && last[1] === bid && (t - last[0]) * 1000 < HEARTBEAT_MS) return false;
  open.path.push([t, bid, Math.round(net * 100)]);
  return true;
}
// A copy for the saved trade row, or null when nothing was recorded.
function compact(open) {
  return Array.isArray(open?.path) && open.path.length ? open.path.map(s => s.slice()) : null;
}
module.exports = { sample, compact, MAX_SAMPLES, HEARTBEAT_MS };
