'use strict';
// Crowd Momentum +$1.50 exit rules, pure and testable.
// Mutates `open` (the trade's running state) exactly as the server used to inline.
// Returns null to hold, or { action:'SELL', reason, exitKind }.
// Share of the peak profit the barrier keeps once armed (70% of peak, never below +$1.50).
const TRAIL_KEEP = 0.70;
// v289 Paper test: sell when Coinbase Now is more than SPOT_CUSHION dollars past the target against the bought side for 3.0s.
const SPOT_CUSHION = 10, SPOT_CONFIRM_MS = 3000;
function step(open, { side, bidCents, feeFn, nowMs, fastDrop = true, breakEven = true, stop = true, spotReversal = false, spotGap = null, noTrail = false }) {
  const bid = Number(bidCents);
  const hasBid = Number.isFinite(bid) && bid > 0 && open.count > 0;
  const net = hasBid
    ? ((bid / 100) - Number(open.avg || 0)) * open.count - Number(open.fee || 0) - feeFn(open.count, bid / 100)
    : null;
  const dtMs = open.cm150LastTick ? Math.min(1000, Math.max(0, nowMs - open.cm150LastTick)) : 0;
  open.cm150LastTick = nowMs;
  if (!(hasBid && Number.isFinite(net))) return null;
  const pk = Math.max(Number(open.peakRealNet || 0), net);
  if (pk > Number(open.peakRealNet || 0)) open.peakRealAt = nowMs;
  open.peakRealNet = pk;
  // v281: read-only worst dip (lowest net so far, after fees). Never used in a decision.
  open.troughRealNet = Number.isFinite(open.troughRealNet) ? Math.min(open.troughRealNet, net) : net;
  // Record the first time each protection arms. The server logs and clears open.cm150Notice.
  if (pk >= 0.75 && !open.cm150BeArmed) { open.cm150BeArmed = true; open.cm150BeArmedAt = nowMs; open.cm150Notice = `Crowd Momentum break-even lock armed (${side}): peak +$${pk.toFixed(2)}, now +$${net.toFixed(2)} net.`; }
  if (pk >= 1.50 && !open.cm150Armed) { open.cm150Armed = true; open.cm150Barrier = 1.50; open.cm150ArmedAt = nowMs; open.cm150Notice = `Crowd Momentum +$1.50 barrier armed (${side}): peak +$${pk.toFixed(2)}, now +$${net.toFixed(2)} net.`; }
  // v357: with noTrail on (Live trial switch, off by default) the profit barrier and the break-even lock never sell; the peak is still recorded and the contract stop, spot reversal and settlement still apply.
  if (open.cm150Armed && !noTrail) {
    const fast = fastDrop && ((net <= 0.75) || ((pk - net) >= 0.50 && open.peakRealAt && (nowMs - open.peakRealAt) <= 1200));
    if (fast) return { action: 'SELL', exitKind: 'contract-profit',
      reason: `Crowd Momentum Fast-Drop Barrier (${side}): dropped from +$${pk.toFixed(2)} peak to +$${net.toFixed(2)} net.` };
    // v273: the floor trails the peak. It keeps TRAIL_KEEP of the peak and never drops below +$1.50.
    const floor = Math.max(1.50, Math.round(pk * TRAIL_KEEP * 100) / 100);
    open.cm150Barrier = floor;
    if (net <= floor) {
      open.cm150BreachMs = Number(open.cm150BreachMs || 0) + dtMs;
      if (open.cm150BreachMs >= 3000) return { action: 'SELL', exitKind: 'contract-profit',
        reason: `Crowd Momentum +$1.50 Barrier (${side}): real bid <= +$${floor.toFixed(2)} floor for 3.0s after +$${pk.toFixed(2)} peak (now +$${net.toFixed(2)} net).` };
    } else open.cm150BreachMs = 0;
  } else if (open.cm150BeArmed && breakEven && !noTrail) {
    if (net <= 0.10) {
      open.cm150BeMs = Number(open.cm150BeMs || 0) + dtMs;
      if (open.cm150BeMs >= 2000) return { action: 'SELL', exitKind: 'contract-profit',
        reason: `Crowd Momentum Break-Even Lock (${side}): real bid <= +$0.10 for 2.0s after +$${pk.toFixed(2)} peak (now +$${net.toFixed(2)} net).` };
    } else open.cm150BeMs = 0;
  }
  if (spotReversal) {
    // A missing spot is never guessed: it resets the clock instead of counting.
    const g = spotGap === null || spotGap === undefined || spotGap === '' ? NaN : Number(spotGap);
    const bad = Number.isFinite(g) && (side === 'UP' ? g < -SPOT_CUSHION : g > SPOT_CUSHION);
    if (bad) {
      open.cm150SpotMs = Number(open.cm150SpotMs || 0) + dtMs;
      if (open.cm150SpotMs >= SPOT_CONFIRM_MS) return { action: 'SELL', exitKind: 'contract-loss',
        reason: `Crowd Momentum Spot-Reversal (${side}): Coinbase Now ${g >= 0 ? '+' : '-'}$${Math.abs(g).toFixed(2)} vs target, more than $${SPOT_CUSHION} against the bought side for 3.0s (now ${net.toFixed(2)} net).` };
    } else open.cm150SpotMs = 0;
  }
  if (stop && net <= -1.25) {
    open.cm150StopMs = Number(open.cm150StopMs || 0) + dtMs;
    if (open.cm150StopMs >= 3000) return { action: 'SELL', exitKind: 'contract-loss',
      reason: `Crowd Momentum -$1.25 Stop (${side}): real bid <= -$1.25 for 3.0s (now ${net.toFixed(2)} net).` };
  } else open.cm150StopMs = 0;
  return null;
}

// Paper fills normally happen at the exact ask/bid. This moves the fill against
// the trader by `slipCents` per side (default 1), capped to a valid price.
function paperFill(px, action, slipCents) {
  const n = Number(slipCents);
  const slip = Number.isFinite(n) ? Math.max(0, Math.min(5, n)) : 1;
  if (!Number.isFinite(px)) return px;
  return action === 'buy' ? Math.min(99, px + slip) : Math.max(1, px - slip);
}
module.exports = { step, paperFill, TRAIL_KEEP, SPOT_CUSHION, SPOT_CONFIRM_MS };
