'use strict';
// Read-only entry observation: the executed-contract tally and the price favorite at the moment of a buy.
// Never used in an entry or exit decision. Missing data is recorded as unknown, never guessed.
const MAX_AGE = 20000;
function build(side, tally, quote, now) {
  if (side !== 'yes' && side !== 'no') return null;
  const ok = tally && tally.status === 'ready' && Number.isFinite(tally.upPercent) && Number.isFinite(tally.downPercent)
    && Number.isFinite(tally.asOf) && Number.isFinite(now) && now - tally.asOf <= MAX_AGE && now >= tally.asOf;
  const ua = Number(quote?.upAsk), da = Number(quote?.downAsk);
  const priceOk = Number.isFinite(ua) && Number.isFinite(da) && ua > 0 && da > 0;
  const lead = ok ? (tally.upPercent > tally.downPercent ? 'yes' : tally.upPercent < tally.downPercent ? 'no' : 'even') : null;
  const fav = priceOk ? (ua > da ? 'yes' : ua < da ? 'no' : 'even') : null;
  const r1 = x => Math.round(x * 10) / 10;
  return {
    side, tallyUpPct: ok ? r1(tally.upPercent) : null, tallyDownPct: ok ? r1(tally.downPercent) : null,
    tallyTotal: ok && Number.isFinite(tally.total) ? Math.round(tally.total) : null,
    tallyAgeMs: ok ? Math.round(now - tally.asOf) : null,
    tallyLeader: lead, priceFavorite: fav, upAsk: priceOk ? ua : null, downAsk: priceOk ? da : null,
    withTally: lead && lead !== 'even' ? lead === side : null,
    withFavorite: fav && fav !== 'even' ? fav === side : null,
  };
}
function label(e) {
  if (!e) return 'unknown';
  const t = e.withTally, f = e.withFavorite;
  if (t == null || f == null) return 'unknown';
  return `${t ? 'with' : 'against'} tally, ${f ? 'with' : 'against'} favorite`;
}
module.exports = { build, label, MAX_AGE };
