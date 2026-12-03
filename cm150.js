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

// v278 test: spot must be 25+ from target (was 5). v272: enter only 8 to 10 minutes into the market (was 5 minutes onward).
// v286 test: ask ceiling 69c (was 78): the 52-trade log had 29 buys under 70c at 82.8% wins, +$34.44, and 23 at 70c or more at 47.8% wins, -$76.29.
const ENTRY = Object.freeze({ startSec: 480, endSec: 600, minPct: 60, maxPct: 97, minRise: 2.0, minAsk: 48, maxAsk: 69, spotCushion: 25 });

// Checklist for one side. entrySide() and the dashboard matrix both use this,
// so the panel cannot disagree with the buy decision.
function sideChecks(side, p) {
  const c = { ...ENTRY, ...(p.limits || {}) };
  const up = side === 'UP';
  const pct = up ? p.upPct : p.dnPct, other = up ? p.dnPct : p.upPct, rise = up ? p.upRise : p.dnRise;
  const ask = up ? p.upAsk : p.downAsk, nd = Number(p.nowDiff), spotOn = p.spotAgree !== false;
  const f1 = v => (Number.isFinite(v) ? v.toFixed(1) : '--');
  const checks = [];
  if (Number.isFinite(p.elapsedSec) && Number.isFinite(p.remSec))
    checks.push({ label: `Window (${(c.startSec / 60).toFixed(1)}-${(c.endSec / 60).toFixed(1)}m in, 90s+ left)`, pass: p.elapsedSec >= c.startSec && p.elapsedSec <= c.endSec && p.remSec >= 90, val: `${(p.elapsedSec / 60).toFixed(1)}m / ${Math.round(p.remSec)}s` });
  checks.push({ label: `${side} leads the other side`, pass: Number.isFinite(pct) && Number.isFinite(other) && pct > other, val: `${f1(pct)}% vs ${f1(other)}%` });
  checks.push({ label: `${side} score ${c.minPct}-${c.maxPct}%`, pass: Number.isFinite(pct) && pct >= c.minPct && pct <= c.maxPct, val: `${f1(pct)}%` });
  checks.push({ label: `${side} rise >= +${c.minRise.toFixed(1)} (2.5s)`, pass: Number.isFinite(rise) && rise >= c.minRise, val: Number.isFinite(rise) ? `${rise >= 0 ? '+' : ''}${rise.toFixed(1)}` : '--' });
  checks.push({ label: `${side} ask ${c.minAsk}-${c.maxAsk}c`, pass: Number.isFinite(ask) && ask >= c.minAsk && ask <= c.maxAsk, val: Number.isFinite(ask) ? `${ask}c` : '--' });
  if (spotOn)
    checks.push({ label: `Spot ${up ? 'above +' : 'below -'}${c.spotCushion}`, pass: Number.isFinite(nd) && (up ? nd > c.spotCushion : nd < -c.spotCushion), val: Number.isFinite(nd) ? `${nd >= 0 ? '+' : ''}${nd.toFixed(0)}` : '--' });
  return { side, allPass: checks.every(x => x.pass), checks };
}
function entrySide(p) {
  const u = sideChecks('UP', p), d = sideChecks('DOWN', p);
  if (u.allPass) return 'UP';
  if (d.allPass) return 'DOWN';
  return null;
}
// One-line explanation of how close each side is to a buy. Returns null when
// both sides fail more than one check (nothing worth logging).
function nearMiss(p, { busy = false } = {}) {
  const say = r => {
    if (r.allPass) return busy ? 'ALL PASS but bot busy, no buy' : 'ALL PASS';
    const bad = r.checks.filter(c => !c.pass);
    return bad.length === 1 ? `blocked by ${bad[0].label} (now ${bad[0].val})` : null;
  };
  const u = say(sideChecks('UP', p)), d = say(sideChecks('DOWN', p));
  if (!u && !d) return null;
  return `UP ${u || 'more than 1 check fails'} | DOWN ${d || 'more than 1 check fails'}`;
}
module.exports = { smoothStep, entrySide, sideChecks, nearMiss, ENTRY };
