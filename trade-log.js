'use strict';
const EntryTally = require('./entry-tally');
// Read-only trade log: groups closed trades by entry time and entry ask price.
const TIME = [['<5.0m', 0, 5], ['5-7m', 5, 7], ['7-10m', 7, 10], ['10-13.5m', 10, 13.5], ['13.5m+', 13.5, 99]];
const ASK = [['<48c', 0, 48], ['48-55c', 48, 55], ['55-62c', 55, 62], ['62-70c', 62, 70], ['70-78c', 70, 78], ['>78c', 78, 101]];
const MIN_SAMPLE = 10;
// Distance of Coinbase Now from the target at the buy, in dollars, either side. Read from the saved entry prices.
const DIST = [['<$10', 0, 10], ['$10-15', 10, 15], ['$15-25', 15, 25], ['$25-50', 25, 50], ['$50+', 50, 1e9]];
const PEAK = [['peak <0.75', -99, 0.75], ['peak 0.75-1.50', 0.75, 1.5], ['peak 1.50-2.50', 1.5, 2.5], ['peak 2.50+', 2.5, 999]];
// v281: worst dip before the exit (lowest net after fees, includes the entry fee and spread), and flow toward the bought side.
const DIP = [['dip shallower than -$1', -1, 1e9], ['dip -$1 to -$2.50', -2.5, -1], ['dip -$2.50 to -$5', -5, -2.5], ['dip deeper than -$5', -1e9, -5]];
const FLOW = [['under 40% toward you', 0, 40], ['40-60% toward you', 40, 60], ['over 60% toward you', 60, 100.01]];
const STOPS = [2, 3, 4, 5];
const TALLY = ['with tally, with favorite', 'with tally, against favorite', 'against tally, with favorite', 'against tally, against favorite', 'unknown'];

// Minutes into the 15-minute market when the buy happened.
function entryMinutes(startedAt, openMs, closeMs) {
  const open = Number.isFinite(openMs) ? openMs : (Number.isFinite(closeMs) ? closeMs - 900000 : NaN);
  if (!Number.isFinite(startedAt) || !Number.isFinite(open)) return null;
  const m = (startedAt - open) / 60000;
  return m >= -1 && m <= 16 ? Math.round(m * 100) / 100 : null;
}
function exitKind(r) {
  const t = String(r.exitReason || r.how || '');
  if (/^(won|lost)$/.test(r.how)) return 'settled';
  if (/Fast-Drop/i.test(t)) return 'fast-drop';
  if (/Spot-Reversal/i.test(t)) return 'spot-reversal';
  if (/Break-Even/i.test(t)) return 'break-even';
  if (/\+\$1\.50 Barrier/i.test(t)) return 'barrier +1.50';
  if (/-\$1\.25 Stop/i.test(t)) return 'stop -1.25';
  return 'other';
}
// One row per trade: partial sells share a tradeId and are summed.
function trades(history, { mode, profile } = {}) {
  const map = new Map();
  for (const r of history || []) {
    if (!r || !Number.isFinite(r.pnl)) continue;
    if (mode && r.mode && r.mode !== mode) continue;
    if (profile && !String(r.profile || '').toLowerCase().includes(String(profile).toLowerCase())) continue;
    const id = r.tradeId || `${r.ticker}:${r.at}`;
    const t = map.get(id) || { id, pnl: 0, fees: 0, entry: r.entry, entryMin: r.entryMin ?? null, exit: exitKind(r), at: r.at, count: 0, tally: EntryTally.label(r.entryTally), peak: Number.isFinite(r.cm150Peak) ? r.cm150Peak : null };
    t.pnl += r.pnl; t.fees += r.fees || 0; t.at = r.at; t.exit = exitKind(r);
    if (t.entryMin == null && r.entryMin != null) t.entryMin = r.entryMin;
    if (Number.isFinite(r.cm150Peak) && (t.peak == null || r.cm150Peak > t.peak)) t.peak = r.cm150Peak;
    if (Number.isFinite(r.cm150Trough) && (t.trough == null || r.cm150Trough < t.trough)) t.trough = r.cm150Trough;
    if (t.flow == null && r.entryFlow) t.flow = r.entryFlow;
    if (Array.isArray(r.path) && r.path.length > (t.pathN || 0)) t.pathN = r.path.length;
    if (r.postExit) t.after = r.postExit;
    if (t.dist == null && r.entryPrices && r.entryPrices.now != null && Number.isFinite(Number(r.entryPrices.now))) t.dist = Math.abs(Number(r.entryPrices.now));
    if (t.tally === 'unknown' && r.entryTally) t.tally = EntryTally.label(r.entryTally);
    t.count += r.count || 0;
    map.set(id, t);
  }
  return [...map.values()];
}
function stats(list) {
  const n = list.length, wins = list.filter(t => t.pnl > 0.005).length;
  const pnl = list.reduce((a, t) => a + t.pnl, 0), fees = list.reduce((a, t) => a + t.fees, 0);
  const r2 = x => Math.round(x * 100) / 100;
  return { n, wins, winPct: n ? Math.round(1000 * wins / n) / 10 : null, pnl: r2(pnl), avg: n ? r2(pnl / n) : null, fees: r2(fees), lowSample: n < MIN_SAMPLE };
}
function group(ts, defs, key) {
  const rows = defs.map(([label, lo, hi]) => ({ label, ...stats(ts.filter(t => { const v = key(t); return v != null && v >= lo && v < hi; })) }));
  const none = ts.filter(t => key(t) == null);
  if (none.length) rows.push({ label: 'unknown', ...stats(none) });
  return rows;
}
// What the sold side's bid did after each sell (price only, before fees). Read-only.
// If a stop had been set at -$X, how many trades would it have touched, and how did those trades end?
function whatIf(ts) {
  const known = ts.filter(t => Number.isFinite(t.trough));
  return { known: known.length, rows: STOPS.map(x => { const hit = known.filter(t => t.trough <= -x);
    return { stop: x, fired: hit.length, endedWins: hit.filter(t => t.pnl > 0.005).length, endedLosses: hit.filter(t => t.pnl <= 0.005).length }; }) };
}
function aftermath(ts, kinds) {
  const r1 = x => Math.round(x * 10) / 10;
  return kinds.map(k => {
    const rows = ts.filter(t => t.exit === k && t.after && Number.isFinite(t.after.soldPx));
    const with60 = rows.filter(t => Number.isFinite(t.after.bid60));
    const done = rows.filter(t => t.after.complete && Number.isFinite(t.after.lastBid));
    const avg60 = with60.length ? r1(with60.reduce((a, t) => a + (t.after.bid60 - t.after.soldPx), 0) / with60.length) : null;
    return { label: k, tracked: rows.length, n60: with60.length, avg60,
      higher60: with60.filter(t => t.after.bid60 > t.after.soldPx).length,
      nLast: done.length, nearWin: done.filter(t => t.after.lastBid >= 90).length };
  }).filter(r => r.tracked);
}
function report(history, opts = {}) {
  const ts = trades(history, opts);
  const kinds = [...new Set(ts.map(t => t.exit))].sort();
  return { total: stats(ts), byEntryTime: group(ts, TIME, t => t.entryMin),
    byAskPrice: group(ts, ASK, t => (Number.isFinite(t.entry) ? t.entry * 100 : null)),
    byPeak: group(ts, PEAK, t => t.peak),
    byDistance: group(ts, DIST, t => (Number.isFinite(t.dist) ? t.dist : null)),
    paths: { trades: ts.filter(t => t.pathN > 0).length, of: ts.length, samples: ts.reduce((a, t) => a + (t.pathN || 0), 0) },
    byDip: group(ts, DIP, t => (Number.isFinite(t.trough) ? t.trough : null)), whatIf: whatIf(ts),
    byFlowWholeDollars: group(ts, FLOW, t => (t.flow ? t.flow.ownWholeDollarsPct ?? null : null)),
    byFlowRecentDollars: group(ts, FLOW, t => (t.flow ? t.flow.ownRecentDollarsPct ?? null : null)),
    byTally: TALLY.map(k => ({ label: k, ...stats(ts.filter(t => t.tally === k)) })),
    byExit: kinds.map(k => ({ label: k, ...stats(ts.filter(t => t.exit === k)) })),
    byAftermath: aftermath(ts, kinds.filter(k => k !== 'settled')), minSample: MIN_SAMPLE };
}
function after(rows) {
  const head = 'AFTER THE SELL (BID CHANGE VS SELL PRICE, PRICE ONLY, BEFORE FEES)';
  if (!rows || !rows.length) return head + '\nno post-exit data yet\n';
  const f = r => `${r.label.padEnd(16)} tracked ${String(r.tracked).padStart(3)}  60s: ${r.n60 ? `${r.avg60 >= 0 ? '+' : ''}${r.avg60}c avg, higher in ${r.higher60}/${r.n60}` : 'n/a'}  ended near win (90c+): ${r.nLast ? `${r.nearWin}/${r.nLast}` : 'n/a'}${r.tracked < 10 ? '  (low sample)' : ''}`;
  return [head, ...rows.map(f), ''].join('\n');
}
function dipWhatIf(w) {
  const head = 'WHAT A STOP WOULD HAVE TOUCHED (WORST DIP, AFTER FEES; NOT A SELL PRICE)';
  if (!w || !w.known) return head + '\nno worst-dip data yet\n';
  return [head, `trades with a worst dip recorded: ${w.known}`, ...w.rows.map(r => `stop at -$${r.stop}: touched in ${r.fired} trades, ${r.endedWins} of them ended as wins, ${r.endedLosses} ended as losses`), ''].join('\n');
}
function text(rep) {
  const line = r => `${r.label.padEnd(14)}${String(r.n).padStart(4)}  win ${r.winPct == null ? '  - ' : String(r.winPct).padStart(5) + '%'}  net ${(r.pnl >= 0 ? '+' : '-') + '$' + Math.abs(r.pnl).toFixed(2)}`
    .padEnd(52) + `  avg ${r.avg == null ? '-' : (r.avg >= 0 ? '+' : '-') + '$' + Math.abs(r.avg).toFixed(2)}${r.lowSample && r.n ? '  (low sample)' : ''}`;
  const sec = (title, rows) => [title, ...rows.filter(r => r.n).map(line), ''].join('\n');
  return [`TOTAL\n${line({ label: 'all trades', ...rep.total })}\n`, sec('BY ENTRY TIME', rep.byEntryTime), sec('BY ENTRY ASK', rep.byAskPrice), sec('BY PROFIT PEAK (HOW HIGH THE TRADE GOT)', rep.byPeak), sec('BY DISTANCE FROM TARGET AT ENTRY (COINBASE NOW, EITHER SIDE)', rep.byDistance), (rep.paths ? `PRICE PATHS SAVED: ${rep.paths.trades} of ${rep.paths.of} trades, ${rep.paths.samples} samples\n` : ''), sec('BY WORST DIP BEFORE THE EXIT (AFTER FEES)', rep.byDip || []), dipWhatIf(rep.whatIf), sec('BY WHOLE-MARKET DOLLAR FLOW TOWARD YOUR SIDE AT ENTRY', rep.byFlowWholeDollars || []), sec('BY LAST-60S DOLLAR FLOW TOWARD YOUR SIDE AT ENTRY', rep.byFlowRecentDollars || []), sec('BY TALLY AND PRICE FAVORITE', rep.byTally), sec('BY EXIT', rep.byExit), after(rep.byAftermath),
    `Groups under ${rep.minSample} trades are marked low sample. Do not change rules from them.`].join('\n');
}
module.exports = { entryMinutes, exitKind, trades, report, text, MIN_SAMPLE };
