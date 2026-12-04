'use strict';
// Read-only what-if replay of saved trade paths. Never used in an entry or exit decision.
// A path sample is [seconds since buy, bid cents, net cents after fees, Coinbase Now vs target $, Kalshi Now vs target $].
// Approximations (all reported): each sample is held until the next one; the net of a sample is the whole-position
// net if sold at that bid; paths end at the real exit, so a rule that would hold LONGER than the real trade cannot be
// finished from the path and is counted as "unknown", never guessed; fills, slippage and quote delay are not modelled.
const EntryTally = require('./entry-tally');
const CONFIRM_S = 3, MIN_SAMPLE = 10;
const r2 = x => Math.round(x * 100) / 100;

function trades(history, { mode, profile } = {}) {
  const map = new Map();
  for (const r of history || []) {
    if (!r || !Number.isFinite(r.pnl)) continue;
    if (mode && r.mode && r.mode !== mode) continue;
    if (profile && !String(r.profile || '').toLowerCase().includes(String(profile).toLowerCase())) continue;
    const id = r.tradeId || `${r.ticker}:${r.at}`;
    const t = map.get(id) || { id, pnl: 0, entry: r.entry, side: r.side, entryMin: Number.isFinite(r.entryMin) ? r.entryMin : null, tally: EntryTally.label(r.entryTally), path: null, entryAt: null, exit: String(r.exitReason || r.how || '') };
    const ea = Number.isFinite(r.at) && Number.isFinite(r.holdSeconds) ? r.at - r.holdSeconds * 1000 : null;
    if (ea != null && (t.entryAt == null || ea < t.entryAt)) t.entryAt = ea;
    t.pnl += r.pnl; t.exit = String(r.exitReason || r.how || t.exit);
    if (t.entryMin == null && Number.isFinite(r.entryMin)) t.entryMin = r.entryMin;
    if (Array.isArray(r.path) && (!t.path || r.path.length > t.path.length)) t.path = r.path;
    if (t.tally === 'unknown' && r.entryTally) t.tally = EntryTally.label(r.entryTally);
    map.set(id, t);
  }
  return [...map.values()];
}
// First time a condition holds continuously for CONFIRM_S seconds, using the step view of the samples.
// Returns the sample index in effect at the confirmation moment, or -1. The last sample is not confirmed
// beyond its own time because how long it lasted is not recorded.
function confirmed(path, test) {
  for (let i = 0; i < path.length; i++) {
    if (!test(path[i], i)) continue;
    const t0 = path[i][0], tc = t0 + CONFIRM_S;
    let k = i, ok = true;
    for (let j = i + 1; j < path.length && path[j][0] <= tc; j++) { if (!test(path[j], j)) { ok = false; break; } k = j; }
    if (!ok) continue;
    if (path[path.length - 1][0] < tc) continue;
    return k;
  }
  return -1;
}
const firstWhere = (path, test) => path.findIndex(test);

// Each rule returns { kind: 'exit', pnl } (fires), { kind: 'same' } (never fires before the real exit),
// { kind: 'unknown' } (would still be holding when the saved path ends) or { kind: 'skip' } (data missing).
function stopRule(x) {
  return t => { const p = t.path; const i = confirmed(p, s => s[2] <= -x * 100);
    return i >= 0 ? { kind: 'exit', pnl: p[i][2] / 100 } : { kind: 'same' }; };
}
function barrierRule(keep, arm = 150) {
  return t => { const p = t.path; let peak = -1e9;
    for (const s of p) { peak = Math.max(peak, s[2]); if (peak >= arm && s[2] <= keep * peak) return { kind: 'exit', pnl: s[2] / 100 }; }
    return /barrier/i.test(t.exit) ? { kind: 'unknown' } : { kind: 'same' }; };
}
function spotRule(cushion) {
  return t => { const p = t.path; if (t.side !== 'yes' && t.side !== 'no') return { kind: 'skip' };
    if (!p.some(s => Number.isFinite(s[3]))) return { kind: 'skip' };
    const bad = s => Number.isFinite(s[3]) && (t.side === 'yes' ? s[3] < -cushion : s[3] > cushion);
    const i = confirmed(p, bad);
    return i >= 0 ? { kind: 'exit', pnl: p[i][2] / 100 } : { kind: 'same' }; };
}
// Bail only for trades that were never meaningfully green: peak so far under peakMax cents AND spot past the
// target on the wrong side by more than the cushion, for 3 seconds. A trade that has run green is never touched.
function neverGreenRule(cushion, peakMax) {
  return t => { const p = t.path; if (t.side !== 'yes' && t.side !== 'no') return { kind: 'skip' };
    if (!p.some(s => Number.isFinite(s[3]))) return { kind: 'skip' };
    const pm = []; let m = -1e9; for (const s of p) { m = Math.max(m, s[2]); pm.push(m); }
    const bad = (s, i) => pm[i] < peakMax && Number.isFinite(s[3]) && (t.side === 'yes' ? s[3] < -cushion : s[3] > cushion);
    const i = confirmed(p, bad);
    return i >= 0 ? { kind: 'exit', pnl: p[i][2] / 100 } : { kind: 'same' }; };
}
// v288: the same spot-reversal exit, but only while remainSec or less is left in the 15-minute market. Near the close the
// contract bid can lag the spot (settlement is a 60-second average per the vendor, not verified here), so a reversal
// may still be sellable at a high bid. Seconds left at a sample = 900 - minutes-in-at-buy * 60 - seconds since the buy.
function lateSpotRule(cushion, remainSec) {
  return t => { const p = t.path; if (t.side !== 'yes' && t.side !== 'no') return { kind: 'skip' };
    if (!Number.isFinite(t.entryMin) || !p.some(s => Number.isFinite(s[3]))) return { kind: 'skip' };
    const rem = s => 900 - t.entryMin * 60 - s[0];
    const bad = s => Number.isFinite(s[3]) && rem(s) <= remainSec && (t.side === 'yes' ? s[3] < -cushion : s[3] > cushion);
    const i = confirmed(p, bad);
    return i >= 0 ? { kind: 'exit', pnl: p[i][2] / 100 } : { kind: 'same' }; };
}
function bidRule(c) {
  return t => { const p = t.path; const i = firstWhere(p, s => s[1] >= c);
    return i >= 0 ? { kind: 'exit', pnl: p[i][2] / 100 } : { kind: 'same' }; };
}
const RULES = [
  ['stop at -$3 (3s confirm)', stopRule(3)], ['stop at -$4 (3s confirm)', stopRule(4)], ['stop at -$5 (3s confirm)', stopRule(5)],
  ['barrier keeps 50% of peak (arms +$1.50)', barrierRule(0.5)], ['barrier keeps 70% of peak (arms +$1.50)', barrierRule(0.7)],
  ['spot reversal, $0 past target (3s)', spotRule(0)], ['spot reversal, $10 past target (3s)', spotRule(10)],
  ['spot reversal, $25 past target (3s)', spotRule(25)], ['spot reversal, $50 past target (3s)', spotRule(50)],
  ['never-green bail: peak under +$0.50, spot $0 past target (3s)', neverGreenRule(0, 50)],
  ['never-green bail: peak under +$0.50, spot $10 past target (3s)', neverGreenRule(10, 50)],
  ['never-green bail: peak under +$0.50, spot $25 past target (3s)', neverGreenRule(25, 50)],
  ['never-green bail: peak under +$1.00, spot $10 past target (3s)', neverGreenRule(10, 100)],
  ['LATE spot reversal, $0 past target, last 2 min only (3s)', lateSpotRule(0, 120)],
  ['LATE spot reversal, $10 past target, last 2 min only (3s)', lateSpotRule(10, 120)],
  ['LATE spot reversal, $25 past target, last 2 min only (3s)', lateSpotRule(25, 120)],
  ['sell when bid reaches 93c', bidRule(93)], ['sell when bid reaches 90c', bidRule(90)],
];
function replay(ts) {
  const withPath = ts.filter(t => Array.isArray(t.path) && t.path.length >= 2);
  const rules = RULES.map(([label, fn]) => {
    let fired = 0, same = 0, unknown = 0, skipped = 0, actualFired = 0, replayFired = 0, firedWins = 0, firedLosses = 0, sameActual = 0;
    let decided = 0, actualDecided = 0, replayDecided = 0;
    for (const t of withPath) {
      const o = fn(t);
      if (o.kind === 'unknown') { unknown++; continue; }
      if (o.kind === 'skip') { skipped++; continue; }
      decided++; actualDecided += t.pnl;
      if (o.kind === 'exit') { fired++; actualFired += t.pnl; replayFired += o.pnl; replayDecided += o.pnl; if (t.pnl > 0.005) firedWins++; else firedLosses++; }
      else { same++; sameActual += t.pnl; replayDecided += t.pnl; }
    }
    return { label, tradesWithPath: withPath.length, decided, fired, firedWereWins: firedWins, firedWereLosses: firedLosses, same, unknown, skipped,
      actualOnFired: r2(actualFired), replayOnFired: r2(replayFired), actualOnDecided: r2(actualDecided), replayOnDecided: r2(replayDecided), change: r2(replayDecided - actualDecided) };
  });
  const stat = list => ({ n: list.length, wins: list.filter(t => t.pnl > 0.005).length, pnl: r2(list.reduce((a, t) => a + t.pnl, 0)) });
  const withAsk = ts.filter(t => Number.isFinite(t.entry));
  const filters = [
    { label: 'ask under 70c', keep: stat(withAsk.filter(t => t.entry * 100 < 70)), skip: stat(withAsk.filter(t => t.entry * 100 >= 70)), noData: ts.length - withAsk.length },
    { label: 'with tally and with favorite only', keep: stat(ts.filter(t => t.tally === 'with tally, with favorite')), skip: stat(ts.filter(t => t.tally !== 'with tally, with favorite' && t.tally !== 'unknown')), noData: ts.filter(t => t.tally === 'unknown').length },
  ];
  return { byTime: byTime(ts), neverGreen: neverGreen(ts), notGreenAt: notGreenAt(ts), total: { trades: ts.length, ...stat(ts) }, pathTrades: withPath.length, noPath: ts.length - withPath.length, rules, filters, minSample: MIN_SAMPLE };
}

// v291: results by Eastern hour and session of the buy. Buy time = sell time minus hold time. Read-only.
const SESSIONS = [['overnight 12am-6am', 0, 6], ['morning 6am-12pm', 6, 12], ['afternoon 12pm-6pm', 12, 18], ['evening 6pm-12am', 18, 24]];
function etHour(ms) { const h = new Intl.DateTimeFormat('en-US', { timeZone: 'America/New_York', hour: 'numeric', hour12: false }).format(new Date(ms)); return Number(h) % 24; }
function byTime(ts) {
  const withTime = ts.filter(t => Number.isFinite(t.entryAt));
  const sum = list => ({ n: list.length, wins: list.filter(t => t.pnl > 0.005).length, pnl: r2(list.reduce((a, t) => a + t.pnl, 0)) });
  const hrs = withTime.map(t => ({ t, h: etHour(t.entryAt) }));
  const hours = []; for (let h = 0; h < 24; h++) { const l = hrs.filter(x => x.h === h).map(x => x.t); if (l.length) hours.push({ hour: h, ...sum(l) }); }
  const sessions = SESSIONS.map(([label, a, b]) => ({ label, ...sum(hrs.filter(x => x.h >= a && x.h < b).map(x => x.t)) }));
  return { n: withTime.length, noTime: ts.length - withTime.length, hours, sessions };
}

// v287: trades that never ran meaningfully green (peak under +$0.50 over the whole trade). For each: how the spot gap to the
// target moved from the buy (positive = toward the bought side) and the held side's spread (ask - bid) when recorded.
const favorable = (t, v) => (Number.isFinite(v) ? (t.side === 'yes' ? v : -v) : null);
const at = (path, sec) => { let r = null; for (const s of path) { if (s[0] <= sec) r = s; else break; } return r; };
const val = (t, s, i) => (i === 7 && t ? favorable(t, s[i]) : (Number.isFinite(s[i]) ? s[i] : null));
// Change from the first recorded value, held at sec seconds; flip = All vs target toward the bought side.
function delta(p, i, sec, t) { const first = p.find(s => val(t, s, i) != null); if (!first || p[p.length - 1][0] < sec) return null; const s = at(p, sec), v = s ? val(t, s, i) : null; return v == null ? null : r2(v - val(t, first, i)); }
// Largest move from the first recorded value (for All vs target: the worst move away from your side).
function worst(p, i, flip, t) { const first = p.find(s => val(t, s, i) != null); if (!first) return null; const b = val(t, first, i), vs = p.map(s => val(t, s, i)).filter(Number.isFinite).map(v => v - b); if (!vs.length) return null; return r2(flip ? Math.min(...vs) : vs.reduce((a, v) => (Math.abs(v) > Math.abs(a) ? v : a), 0)); }
function neverGreen(ts) {
  const rows = [];
  for (const t of ts) {
    const p = t.path; if (!Array.isArray(p) || p.length < 2 || (t.side !== 'yes' && t.side !== 'no')) continue;
    if (Math.max(...p.map(s => s[2])) >= 50) continue;
    const g0 = favorable(t, p[0][3]);
    const gapAt = sec => { const s = at(p, sec), g = s ? favorable(t, s[3]) : null; return g0 != null && g != null && p[p.length - 1][0] >= sec ? r2(g - g0) : null; };
    const gaps = p.map(s => favorable(t, s[3])).filter(Number.isFinite);
    const spreads = p.filter(s => Number.isFinite(s[5]) && Number.isFinite(s[1])).map(s => s[5] - s[1]);
    const last = p[p.length - 1];
    rows.push({ outcome: t.pnl > 0.005 ? 'WIN' : 'LOSS', pnl: r2(t.pnl), askAtBuy: Number.isFinite(t.entry) ? Math.round(t.entry * 100) : null,
      gapAtBuy: g0 == null ? null : r2(g0), change30s: gapAt(30), change60s: gapAt(60), change120s: gapAt(120),
      worstGapChange: g0 != null && gaps.length ? r2(Math.min(...gaps) - g0) : null, lastGapChange: g0 != null && favorable(t, last[3]) != null ? r2(favorable(t, last[3]) - g0) : null,
      xsChange60s: delta(p, 6, 60), xsChange120s: delta(p, 6, 120), xsWorst: worst(p, 6, false), allChange60s: delta(p, 7, 60, t), allChange120s: delta(p, 7, 120, t), allWorst: worst(p, 7, true, t),
      secondsRecorded: Math.round(last[0]), spreadAtBuy: spreads.length ? spreads[0] : null, spreadMax: spreads.length ? Math.max(...spreads) : null, spreadLast: spreads.length ? spreads[spreads.length - 1] : null });
  }
  const med = a => { const v = a.filter(Number.isFinite).sort((x, y) => x - y); return v.length ? v[Math.floor(v.length / 2)] : null; };
  const agg = o => { const g = rows.filter(r => r.outcome === o); return { n: g.length, medianChange60s: med(g.map(r => r.change60s)), medianChange120s: med(g.map(r => r.change120s)), medianWorstGapChange: med(g.map(r => r.worstGapChange)), medianSpreadAtBuy: med(g.map(r => r.spreadAtBuy)), medianSpreadMax: med(g.map(r => r.spreadMax)), medianXs60s: med(g.map(r => r.xsChange60s)), medianXsWorst: med(g.map(r => r.xsWorst)), medianAll60s: med(g.map(r => r.allChange60s)), medianAllWorst: med(g.map(r => r.allWorst)),
    counts: { spread: g.filter(r => Number.isFinite(r.spreadAtBuy)).length, xs: g.filter(r => Number.isFinite(r.xsChange60s) || Number.isFinite(r.xsWorst)).length, all: g.filter(r => Number.isFinite(r.allChange60s) || Number.isFinite(r.allWorst)).length, gap: g.filter(r => Number.isFinite(r.worstGapChange)).length } }; };
  return { n: rows.length, wins: agg('WIN'), losses: agg('LOSS'), rows };
}

// v289: trades still not green at a checkpoint (peak so far under +$0.50), split by how they finally ended, so winners and
// losers are compared at the same moment. Gap = Coinbase Now vs target toward the bought side, change from the buy.
const CHECKPOINTS = [60, 120];
function notGreenAt(ts) {
  return CHECKPOINTS.map(c => {
    const rows = [];
    for (const t of ts) {
      const p = t.path; if (!Array.isArray(p) || p.length < 2 || (t.side !== 'yes' && t.side !== 'no')) continue;
      if (p[p.length - 1][0] < c) continue;
      const upto = p.filter(s => s[0] <= c);
      if (Math.max(...upto.map(s => s[2])) >= 50) continue;
      const cur = at(p, c), g0 = favorable(t, p[0][3]), gc = cur ? favorable(t, cur[3]) : null;
      const gaps = upto.map(s => favorable(t, s[3])).filter(Number.isFinite);
      rows.push({ outcome: t.pnl > 0.005 ? 'WIN' : 'LOSS', pnl: r2(t.pnl), netNow: r2(cur[2] / 100), bidChange: cur[1] - p[0][1],
        gapChange: g0 != null && gc != null ? r2(gc - g0) : null, gapWorst: g0 != null && gaps.length ? r2(Math.min(...gaps) - g0) : null,
        spread: Number.isFinite(cur[5]) ? cur[5] - cur[1] : null, xsChange: delta(p, 6, c), allChange: delta(p, 7, c, t) });
    }
    const med = a => { const v = a.filter(Number.isFinite).sort((x, y) => x - y); return v.length ? v[Math.floor(v.length / 2)] : null; };
    const cnt = a => a.filter(Number.isFinite).length;
    const agg = o => { const g = rows.filter(r => r.outcome === o); const col = k => g.map(r => r[k]); return { n: g.length, netNow: med(col('netNow')), bidChange: med(col('bidChange')), gapChange: med(col('gapChange')), gapWorst: med(col('gapWorst')), spread: med(col('spread')), xsChange: med(col('xsChange')), allChange: med(col('allChange')),
      counts: { netNow: cnt(col('netNow')), bidChange: cnt(col('bidChange')), gapChange: cnt(col('gapChange')), gapWorst: cnt(col('gapWorst')), spread: cnt(col('spread')), xsChange: cnt(col('xsChange')), allChange: cnt(col('allChange')) } }; };
    return { seconds: c, n: rows.length, wins: agg('WIN'), losses: agg('LOSS') };
  });
}
const usd = x => (x >= 0 ? '+' : '-') + '$' + Math.abs(x).toFixed(2);
function text(rep) {
  const L = [];
  L.push('TRADE REPLAY (WHAT-IF ON SAVED PRICE PATHS; READ-ONLY)');
  L.push(`all trades ${rep.total.trades}, ${rep.total.wins} wins, ${usd(rep.total.pnl)}. Trades with a saved path: ${rep.pathTrades}. Without: ${rep.noPath} (left out of the rules below).`);
  L.push(`Fewer than ${rep.minSample} trades with a path is too few to judge anything.`, '');
  L.push('EXIT RULES (only trades with a path; "unknown" = rule would still be holding when the saved path ends, so left out)');
  for (const r of rep.rules) {
    L.push(r.label);
    L.push(`  fires in ${r.fired} of ${r.decided} decided (${r.unknown} unknown, ${r.skipped} no data). Of those that fired: ${r.firedWereWins} really ended as wins, ${r.firedWereLosses} as losses.`);
    L.push(`  on the fired trades: real ${usd(r.actualOnFired)}, replay ${usd(r.replayOnFired)}. On all decided: real ${usd(r.actualOnDecided)}, replay ${usd(r.replayOnDecided)}, change ${usd(r.change)}`);
  }
  L.push('', 'ENTRY FILTERS (all trades with the data)');
  for (const f of rep.filters) L.push(`${f.label}: kept ${f.keep.n} trades, ${f.keep.wins} wins, ${usd(f.keep.pnl)}. Skipped ${f.skip.n} trades, ${f.skip.wins} wins, ${usd(f.skip.pnl)}. No data: ${f.noData}.`);
  const ng = rep.neverGreen;
  L.push('', `NEVER-GREEN TRADES (peak under +$0.50 over the whole trade): ${ng.n} with paths. Gap = Coinbase Now vs target, positive toward your side; change is from the buy. Spread = ask minus bid of your side in cents. Exchange spread and All vs target are the dashboard figures; changes are from the first recorded value. Ask, exchange spread and All vs target are saved from v287 on.`);
  const f = x => (x == null ? '-' : (x > 0 ? '+' : '') + x);
  for (const [k, g] of [['WIN', ng.wins], ['LOSS', ng.losses]]) L.push(`${k} (${g.n}): median gap change at 60s ${f(g.medianChange60s)}, at 120s ${f(g.medianChange120s)}, worst ${f(g.medianWorstGapChange)}; median spread at buy ${f(g.medianSpreadAtBuy)}c, widest ${f(g.medianSpreadMax)}c; exchange spread change at 60s ${f(g.medianXs60s)}, biggest ${f(g.medianXsWorst)}; All vs target change at 60s ${f(g.medianAll60s)}, worst ${f(g.medianAllWorst)}; trades with the data: gap ${g.counts.gap}, spread ${g.counts.spread}, exchange spread ${g.counts.xs}, All vs target ${g.counts.all}`);
  for (const r of ng.rows) L.push(`  ${r.outcome} ${usd(r.pnl)} ask ${f(r.askAtBuy)}c gap at buy ${f(r.gapAtBuy)} | change 30s ${f(r.change30s)} 60s ${f(r.change60s)} 120s ${f(r.change120s)} worst ${f(r.worstGapChange)} last ${f(r.lastGapChange)} | spread buy ${f(r.spreadAtBuy)} max ${f(r.spreadMax)} last ${f(r.spreadLast)} | exch spread change 60s ${f(r.xsChange60s)} 120s ${f(r.xsChange120s)} biggest ${f(r.xsWorst)} | All vs target change 60s ${f(r.allChange60s)} 120s ${f(r.allChange120s)} worst ${f(r.allWorst)} | ${r.secondsRecorded}s`);
  L.push('', 'STILL NOT GREEN AT A CHECKPOINT (peak so far under +$0.50), WINNERS VS LOSERS AT THE SAME MOMENT (medians; fewer than 5 in a group is too few)');
  for (const c of rep.notGreenAt) {
    L.push(`at ${c.seconds}s after the buy: ${c.n} trades`);
    for (const [k, g] of [['WIN', c.wins], ['LOSS', c.losses]]) { const n = g.counts, q = (v, c) => `${v}${c < 5 ? ' [n=' + c + ', too few]' : ' [n=' + c + ']'}`; L.push(`  ${k} (${g.n}${g.n < 5 ? ', low sample' : ''}): net now ${g.netNow == null ? '-' : usd(g.netNow)} [n=${n.netNow}], bid change ${q(f(g.bidChange) + 'c', n.bidChange)}, gap change ${q(f(g.gapChange), n.gapChange)}, worst gap change ${q(f(g.gapWorst), n.gapWorst)}, spread ${q(f(g.spread) + 'c', n.spread)}, exch spread change ${q(f(g.xsChange), n.xsChange)}, All vs target change ${q(f(g.allChange), n.allChange)}`); }
  }
  const bt = rep.byTime, hl = h => `${h % 12 || 12}${h < 12 ? 'am' : 'pm'}`, pc = g => (g.n ? Math.round(100 * g.wins / g.n) + '%' : '-');
  L.push('', `RESULTS BY BUY TIME (Eastern; buy time = sell time minus hold time; ${bt.n} trades with a time, ${bt.noTime} without). Under ${MIN_SAMPLE + 5} trades in a row is too few to judge; do not filter by time from this alone.`);
  for (const g of bt.sessions) L.push(`${g.label}: ${g.n} trades, ${g.wins} wins (${pc(g)}), ${usd(g.pnl)}${g.n < MIN_SAMPLE + 5 ? ' [too few]' : ''}`);
  for (const g of bt.hours) L.push(`  ${hl(g.hour)}: ${g.n} trades, ${g.wins} wins (${pc(g)}), ${usd(g.pnl)}${g.n < MIN_SAMPLE + 5 ? ' [too few]' : ''}`);
  L.push('', 'LIMITS: each path sample is held until the next; the exit is priced at the saved bid and net, with no slippage or quote delay; a rule that would hold longer than the real trade is not finished from the path. Do not change rules from small samples.');
  return L.join('\n');
}
module.exports = { trades, replay, text, confirmed, CONFIRM_S, MIN_SAMPLE };
