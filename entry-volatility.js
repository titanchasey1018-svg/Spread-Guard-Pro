'use strict';
// v334. Read-only record of how much BTC moved in the minute or two before a buy. Never used in an entry or exit decision.
// Ticks are Coinbase trades sampled at most every 500 ms. Every number is null when there is not enough fresh history; nothing is guessed.
const KEEP_MS = 130000, MIN_GAP_MS = 500, MIN_SPAN_MS = 20000;
const r2 = x => Math.round(x * 100) / 100;
function push(ticks, nowMs, price) {
  if (!Number.isFinite(nowMs) || !Number.isFinite(price) || price <= 0) return false;
  const last = ticks[ticks.length - 1];
  if (last && (nowMs < last.t || nowMs - last.t < MIN_GAP_MS)) return false;
  ticks.push({ t: nowMs, p: price });
  while (ticks.length && nowMs - ticks[0].t > KEEP_MS) ticks.shift();
  return true;
}
function window(ticks, nowMs, ms) {
  const w = ticks.filter(x => nowMs - x.t <= ms && x.t <= nowMs);
  if (w.length < 3 || w[w.length - 1].t - w[0].t < Math.min(MIN_SPAN_MS, ms * 0.5)) return null;
  let lo = Infinity, hi = -Infinity, path = 0;
  for (let i = 0; i < w.length; i++) { lo = Math.min(lo, w[i].p); hi = Math.max(hi, w[i].p); if (i) path += Math.abs(w[i].p - w[i - 1].p); }
  return { range: r2(hi - lo), path: r2(path), move: r2(w[w.length - 1].p - w[0].p), spanS: Math.round((w[w.length - 1].t - w[0].t) / 100) / 10, n: w.length };
}
// Dollar range, total up-and-down path and net move over the last 30, 60 and 120 seconds.
function summarize(ticks, nowMs) {
  const last = ticks[ticks.length - 1];
  if (!last || nowMs - last.t > 5000) return null;
  const w30 = window(ticks, nowMs, 30000), w60 = window(ticks, nowMs, 60000), w120 = window(ticks, nowMs, 120000);
  if (!w30 && !w60 && !w120) return null;
  return { range30: w30 && w30.range, range60: w60 && w60.range, range120: w120 && w120.range, path60: w60 && w60.path, move60: w60 && w60.move, span60: w60 && w60.spanS, ticks60: w60 && w60.n };
}
module.exports = { push, summarize, window, KEEP_MS };
