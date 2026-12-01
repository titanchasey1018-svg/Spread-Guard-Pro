'use strict';
// Read-only record of the four price figures shown on the dashboard at a buy or a sell.
// Never used in an entry or exit decision. A missing figure is recorded as null, never guessed.
const num = v => (Number.isFinite(Number(v)) && v !== null && v !== '' ? Math.round(Number(v) * 100) / 100 : null);
function build(m, kalshiSnap, now) {
  if (!m || m.ready !== true) return null;
  const s = { spread: num(m.spread), all: num(m.targetDiff), now: num(m.nowDiff), kalshi: num(kalshiSnap?.nowDiff), at: Number.isFinite(now) ? now : null };
  return [s.spread, s.all, s.now, s.kalshi].some(v => v !== null) ? s : null;
}
const usd = v => (v === null || v === undefined ? 'n/a' : `${v >= 0 ? '+' : '-'}$${Math.abs(v).toFixed(2)}`);
function label(s) {
  if (!s) return 'prices not available';
  return `Exchange spread ${usd(s.spread)} · All vs target ${usd(s.all)} · Now vs target ${usd(s.now)} · Kalshi Now vs target ${usd(s.kalshi)}`;
}
module.exports = { build, label };
