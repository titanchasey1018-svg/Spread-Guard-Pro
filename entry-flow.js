'use strict';
// Read-only record of contract flow at a buy: whole-market and last-60s share toward the bought side,
// by contracts and by dollars. Never used in an entry or exit decision. Missing data is null, never guessed.
const MAX_AGE = 20000;
const r1 = x => Math.round(x * 10) / 10;
function share(own, other) {
  const t = own + other;
  return Number.isFinite(t) && t > 0 ? r1(100 * own / t) : null;
}
function build(side, tally, now) {
  if (side !== 'yes' && side !== 'no') return null;
  const ok = tally && tally.status === 'ready' && tally.flow && Number.isFinite(tally.asOf)
    && Number.isFinite(now) && now - tally.asOf <= MAX_AGE && now >= tally.asOf;
  if (!ok) return null;
  const up = side === 'yes', f = tally.flow, rc = f.recent || {};
  const pick = (u, d) => (up ? [u, d] : [d, u]);
  const whole = f.usdOk ? share(...pick(f.upUsd, f.downUsd)) : null;
  const rUsd = rc.usdOk ? share(...pick(rc.upUsd, rc.downUsd)) : null;
  const rCnt = rc.n > 0 ? share(...pick(rc.up, rc.down)) : null;
  const wCnt = share(...pick(tally.up, tally.down));
  return { side, ownWholeContractsPct: wCnt, ownWholeDollarsPct: whole,
    ownRecentContractsPct: rCnt, ownRecentDollarsPct: rUsd, recentTrades: rc.n ?? null,
    ageMs: Math.round(now - tally.asOf) };
}
const pc = v => (v === null || v === undefined ? 'n/a' : v + '%');
function label(e) {
  if (!e) return 'flow not available';
  return `share toward your side: whole market ${pc(e.ownWholeContractsPct)} of contracts, ${pc(e.ownWholeDollarsPct)} of dollars · last 60s ${pc(e.ownRecentContractsPct)} of contracts, ${pc(e.ownRecentDollarsPct)} of dollars (${e.recentTrades ?? 0} fills)`;
}
module.exports = { build, label, MAX_AGE };
