'use strict';
// Pure observation/annotation logic. No network, files, bot APIs or trade actions.
const MINUTE = 60000;
const SOURCE = 'Coinbase Exchange BTC-USD 1-minute candles';
const RULE = 'HH_HL_RISING_CLOSE_3_V1';
const finite = x => typeof x === 'number' && Number.isFinite(x);
const iso = t => finite(t) ? new Date(t).toISOString() : '';
function parseCandles(rows, observedAt) {
  if (!Array.isArray(rows) || rows.length > 300 || !finite(observedAt))
    throw Error('Invalid candle response.');
  const map = new Map();
  for (const r of rows) {
    if (!Array.isArray(r) || r.length < 6 || !r.slice(0, 6).every(finite))
      throw Error('Invalid candle row.');
    const [seconds, low, high, open, close, volume] = r;
    if (!Number.isInteger(seconds) || seconds <= 0 || seconds % 60 !== 0 ||
        low <= 0 || high < low || open < low || open > high ||
        close < low || close > high || volume < 0)
      throw Error('Invalid candle bounds or timestamp.');
    const c = { startAt: seconds * 1000, endAt: seconds * 1000 + MINUTE, open, high, low, close, volume };
    // Two-second finalization grace; never evaluate a still-forming candle.
    if (c.endAt > observedAt - 2000) continue;
    const prior = map.get(c.startAt);
    if (prior && JSON.stringify(prior) !== JSON.stringify(c))
      throw Error('Conflicting duplicate candle.');
    map.set(c.startAt, c);
  }
  return [...map.values()].sort((a, b) => a.startAt - b.startAt);
}
function trendSnapshot(candles, observedAt, error = null) {
  const last = candles.slice(-3);
  const base = { observedAt, source: SOURCE, rule: RULE, intervalSeconds: 60,
    state: 'NO_DATA', upWouldPass: null, downWouldPass: null,
    candleEndAt: last.at(-1)?.endAt ?? null, validUntilAt: null, candles: last };
  if (error) return { ...base, candles: [], reason: error };
  if (last.length < 3) return { ...base, reason: 'Need three completed candles.' };
  if (last.some((c, i) => i && c.startAt !== last[i - 1].endAt))
    return { ...base, reason: 'Missing minute: no synthetic gap filling.' };
  if (observedAt < last[2].endAt + 2000 || observedAt - last[2].endAt > 90000)
    return { ...base, reason: 'Candle source unfinished or older than 90 seconds.' };
  const rising = last.slice(1).every((c, i) =>
    c.high > last[i].high && c.low > last[i].low && c.close > last[i].close);
  const falling = last.slice(1).every((c, i) =>
    c.high < last[i].high && c.low < last[i].low && c.close < last[i].close);
  const state = rising ? 'UP' : falling ? 'DOWN' : 'SIDEWAYS';
  return { ...base, state, upWouldPass: rising, downWouldPass: falling,
    validUntilAt: last[2].endAt + 90000,
    reason: state === 'UP' ? 'Three closed candles: higher highs, higher lows and rising closes.' :
      state === 'DOWN' ? 'Three closed candles: lower highs, lower lows and falling closes.' :
        'Three closed candles do not satisfy either strict directional rule.' };
}
function snapshotAt(snapshots, at, startedAt) {
  if (!finite(at)) return { state: 'UNAVAILABLE', reason: 'Native entry time unavailable.' };
  if (at < startedAt) return { state: 'NOT_OBSERVED', reason: 'Trade predates observer startup.' };
  // Observed-at, not candle-end, determines when the information became available.
  let found = null;
  for (const s of snapshots) if (s.observedAt <= at && (!found || s.observedAt >= found.observedAt)) found = s;
  if (!found) return { state: 'NOT_OBSERVED', reason: 'No snapshot received before entry.' };
  if (found.state === 'NO_DATA' || !finite(found.validUntilAt) || at > found.validUntilAt)
    return { ...found, state: 'NO_DATA', upWouldPass: null, downWouldPass: null,
      reason: found.state === 'NO_DATA' ? found.reason : 'Last pre-entry candle snapshot had expired.' };
  return found;
}
function annotateTrade(t, snapshots, startedAt) {
  if (!t?.tradeId || !['yes', 'no'].includes(t.side)) throw Error('Invalid batch trade identity.');
  const at = t.entry?.entryAt, s = snapshotAt(snapshots, at, startedAt);
  const side = t.side === 'yes' ? 'UP' : 'DOWN';
  const known = ['UP', 'DOWN', 'SIDEWAYS'].includes(s.state);
  const e = t.entry || {};
  return { tradeId: t.tradeId, market: t.ticker, side, tradeStatus: t.status,
    entryAt: finite(at) ? at : null, entryTimeSource: e.entryTimeSource ?? 'unavailable',
    trendAtEntry: s.state, shadowGate: known ? (s.state === side ? 'PASS' : 'WOULD_BLOCK') : 'UNAVAILABLE',
    snapshotObservedAt: s.observedAt ?? null, candleEndAt: s.candleEndAt ?? null,
    reason: s.reason, actualRealizedPnl: finite(t.realizedPnl) ? t.realizedPnl : null,
    exitReason: t.exitReason ?? null, entryPrice: e.entryPrice ?? null,
    contracts: e.count ?? null, marketAgeMinutes: e.marketAgeMinutes ?? null,
    maximumProfitBeforeExitFees: e.maximumProfitBeforeExitFees ?? null,
    rule: RULE, source: SOURCE, observationOnly: true,
    note: 'Diagnostic label only, not a simulated trade or counterfactual profit estimate.' };
}
function annotationCsv(rows) {
  const keys = ['tradeId', 'market', 'side', 'tradeStatus', 'entryAt', 'entryTimeSource',
    'trendAtEntry', 'shadowGate', 'snapshotObservedAt', 'candleEndAt', 'actualRealizedPnl',
    'exitReason', 'entryPrice', 'contracts', 'marketAgeMinutes', 'maximumProfitBeforeExitFees',
    'reason', 'observationOnly'];
  const escape = x => '"' + String(x ?? '').replaceAll('"', '""') + '"';
  return [keys, ...rows.map(r => keys.map(k =>
    ['entryAt', 'snapshotObservedAt', 'candleEndAt'].includes(k) ? iso(r[k]) : r[k]))]
    .map(row => row.map(escape).join(',')).join('\n') + '\n';
}
module.exports = { MINUTE, SOURCE, RULE, parseCandles, trendSnapshot, snapshotAt, annotateTrade, annotationCsv, iso };
