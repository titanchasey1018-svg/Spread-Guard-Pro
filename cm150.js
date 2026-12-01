'use strict';
// Pure helpers for the Crowd Momentum +$1.50 Paper profile.

// Time-based smoothing: the result depends on elapsed seconds, never on how
// many times the score is read. Calls within the same millisecond change nothing.
function smoothStep(prev, ticker, rawUp, rawDn, now, tauFastSec = 2, tauSlowSec = 6) {
  if (!prev || prev.ticker !== ticker || !Number.isFinite(prev.t))
    return { ticker, up: rawUp, down: rawDn, upSlow: rawUp, downSlow: rawDn, t: now };
  const dt = Math.max(0, (now - prev.t) / 1000);
  const af = 1 - Math.exp(-dt / tauFastSec), as = 1 - Math.exp(-dt / tauSlowSec);
  const slowUp = prev.upSlow ?? prev.up, slowDn = prev.downSlow ?? prev.down;
  return { ticker, t: now,
    up: prev.up + af * (rawUp - prev.up), down: prev.down + af * (rawDn - prev.down),
    upSlow: slowUp + as * (rawUp - slowUp), downSlow: slowDn + as * (rawDn - slowDn) };
}

const ENTRY = Object.freeze({ minPct: 60, maxPct: 97, minRise: 2.0, minAsk: 48, maxAsk: 78, spotCushion: 5 });

// A side qualifies only when it leads, is inside the score band, has actually
// risen over the look-back, the ask is in range, and (optionally) spot agrees.
function entrySide(p) {
  const c = { ...ENTRY, ...(p.limits || {}) };
  const spotOn = p.spotAgree !== false, nd = Number(p.nowDiff);
  const ok = (pct, rise) => Number.isFinite(pct) && Number.isFinite(rise) && pct >= c.minPct && pct <= c.maxPct && rise >= c.minRise;
  const ask = v => Number.isFinite(v) && v >= c.minAsk && v <= c.maxAsk;
  if (p.upPct > p.dnPct && ok(p.upPct, p.upRise) && (!spotOn || nd > c.spotCushion) && ask(p.upAsk)) return 'UP';
  if (p.dnPct > p.upPct && ok(p.dnPct, p.dnRise) && (!spotOn || nd < -c.spotCushion) && ask(p.downAsk)) return 'DOWN';
  return null;
}
module.exports = { smoothStep, entrySide, ENTRY };
