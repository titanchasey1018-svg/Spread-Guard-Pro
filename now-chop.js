'use strict';
// Observation and optional entry filter input.
const RULE = 'KALSHI_NOW_CHOP_V3_PRO';
const WINDOW_MS = 120000, FAST_MS = 45000, MIN_COVERAGE_MS = 45000, GAP_MS = 20000, FRESH_MS = 5000, SAMPLE_MS = 1000;
const BAND = 3.0, QUIET_PATH = 14, MIN_RANGE = 10, CROSSING_CAP = 3;
const SOURCE_KINDS = new Set(['public_chart', 'authenticated_index']);
const round = (n, scale) => Math.round(n * scale) / scale;

class NowChop {
  constructor(asset='BTC') { this.asset=asset;this.reset(); }
  reset() { this.key = null; this.points = []; }

  observe(market, index, at) {
    const {ticker, strike, openTime, closeTime} = market || {};
    const {nowDiff, sourceKind, sourceTime, receivedTime} = index || {};
    if (!ticker || !Number.isFinite(strike) || !Number.isFinite(at) ||
        !SOURCE_KINDS.has(sourceKind) || ![nowDiff, sourceTime, receivedTime].every(Number.isFinite) ||
        sourceTime > at || at - sourceTime > FRESH_MS || receivedTime > at ||
        (Number.isFinite(openTime) && sourceTime < openTime) ||
        (Number.isFinite(closeTime) && at >= closeTime)) {
      this.reset();
      return;
    }
    const key = JSON.stringify([ticker, strike, sourceKind]);
    if (key !== this.key) this.points = [];
    this.key = key;
    const points = this.points, last = points.at(-1);
    if (last && (at < last.at || sourceTime < last.sourceTime ||
        at - last.at > GAP_MS || sourceTime - last.sourceTime > GAP_MS)) points.length = 0;
    else if (last && (sourceTime === last.sourceTime || at - last.at < SAMPLE_MS)) return;
    points.push({at, sourceTime, now: nowDiff});
    while (points[0].at < at - WINDOW_MS) points.shift();
  }

  snapshot(market, at) {
    const key = this.key ? JSON.parse(this.key) : [];
    const sameMarket = key[0] === market?.ticker && key[1] === market?.strike;
    const points = sameMarket ? this.points.filter(p => p.at >= at - WINDOW_MS && p.at <= at) : [];
    const first = points[0], last = points.at(-1);
    const info = {
      rule: RULE, observationOnly: true, at, windowSeconds: WINDOW_MS / 1000,
      sourceKind: sameMarket ? key[2] ?? null : null, sampleCount: points.length,
      timeLeftSeconds: Number.isFinite(market?.closeTime) ?
        Math.max(0, Math.floor((market.closeTime - at) / 1000)) : null,
      coverageSeconds: first ? round((last.at - first.at) / 1000, 10) : 0,
    };
    if (!last || at - last.sourceTime > FRESH_MS || (last.at - first.at) < MIN_COVERAGE_MS)
      return {...info, label:'UNAVAILABLE', score:null, efficiency:null, crossings:null, pathUsd:null, rangeUsd:null, recentPullbackUp:0, recentPullbackDown:0,
        reason:last ? 'Warming up: need at least 45 seconds of fresh same-source readings.' :
          'No fresh signed Kalshi Now readings for this market.'};

    let path = 0, fastPath = 0, crossings = 0, weightedCrossings = 0, side = 0;
    let minNow = Infinity, maxNow = -Infinity;
    const fastCutoff = at - FAST_MS;
    const fastPoints = points.filter(p => p.at >= fastCutoff);
    const fastFirst = fastPoints[0] || first;
    const band = this.asset === 'BTC' ? BAND : market.strike * 0.00005;
    const quietPath = this.asset === 'BTC' ? QUIET_PATH : band * 4.5;
    const minRange = this.asset === 'BTC' ? MIN_RANGE : band * 3.2;

    for (let i = 0; i < points.length; i++) {
      const {now, at: ptAt} = points[i];
      if (now < minNow) minNow = now;
      if (now > maxNow) maxNow = now;
      if (i) {
        const step = Math.abs(now - points[i - 1].now);
        path += step;
        if (ptAt >= fastCutoff) fastPath += step;
      }
      const outside = now >= band ? 1 : now <= -band ? -1 : 0;
      if (outside) {
        if (side && side !== outside) {
          crossings++;
          weightedCrossings += (ptAt >= fastCutoff ? 1.5 : 0.75);
        }
        side = outside;
      }
    }

    const rangeUsd = round(maxNow - minNow, 100);
    const recent = points.filter(p => p.at >= at - 20000);
    const recentMax = recent.length ? Math.max(...recent.map(p => p.now)) : last.now;
    const recentMin = recent.length ? Math.min(...recent.map(p => p.now)) : last.now;
    const recentPullbackUp = round(recentMax - last.now, 100);
    const recentPullbackDown = round(last.now - recentMin, 100);

    const measured = {...info, crossings, pathUsd:round(path, 100), rangeUsd, recentPullbackUp, recentPullbackDown,
      net20s: recent.length >= 2 ? round(recent.at(-1).now - recent.now, 2) : 0, bandUsd:round(band, 100)};
    if (path < quietPath || rangeUsd < minRange) return {...measured, label:'QUIET', score:null, efficiency:null};

    const slowEff = Math.min(1, Math.abs(last.now - first.now) / path);
    const fastEff = fastPath > 0 ? Math.min(1, Math.abs(last.now - fastFirst.now) / fastPath) : slowEff;
    // Blend 60% fast 45s efficiency + 40% 120s efficiency so clean breakouts clear chop immediately
    const efficiency = 0.60 * fastEff + 0.40 * slowEff;
    const score = 75 * (1 - efficiency) + 25 * Math.min(1, weightedCrossings / CROSSING_CAP);
    return {...measured, label: score >= 50 ? 'CHOPPY' : score <= 28 ? 'CLEAN' : 'MIXED',
      score:round(score, 10), efficiency:round(efficiency, 1000)};
  }
}

module.exports = {NowChop};
