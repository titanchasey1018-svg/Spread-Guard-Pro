#!/usr/bin/env node
'use strict';
// v352. Read-only. Usage: node scripts/fair-value-report.js [--ledger F] [--records F] [--nobuy F] [--journal F] [--since ISO] [--until ISO] [--all]
// Questions: (1) when the fair UP price is low (15 and below) does the market usually end DOWN, and from 16 up does it usually end UP? (2) does the size of the spot gap
// (15, 20, 25 and up) tell which way the market ends? (3) do Live trades do better when the fair price or edge shown at the buy was high?
// Parts 1 and 2 use every saved market (bought markets plus the thin no-buy copies) at three moments (300, 600 and 780 s into the market). Part 1 uses an APPROXIMATE fair price,
// recomputed here from the saved spot, the strike and the time left with a fixed volatility of 0.08% a minute and no drift; it is NOT the number on the chart, which also uses recent
// candle volatility and drift that were not saved. Part 3 uses only the fair price the app itself wrote in the trade journal within 5 s of the buy; a trade with no such reading is left out and counted.
// A market ending UP or DOWN is taken from the last saved row as in the side split report; unclear markets are left out. Saved no-buy markets exist only while the bot ran, so these are
// not a random sample of all markets. This report changes no rule.
const MT = require('./move-timing'), V = require('../market-record-view'), MR = require('../market-recorder'), SS = require('./side-split-report');
const { readJsonl, EXCLUDED } = MT;
const fin = Number.isFinite, num = x => (x === null || x === undefined || x === '' ? NaN : Number(x));
const $ = x => fin(x) ? (x < 0 ? '-$' : '+$') + Math.abs(x).toFixed(2) : 'n/a';
const pct = (k, n) => n ? Math.round(100 * k / n) + '%' : '-';
const SIGMA = 0.0008, TIMES = [300, 600, 780], FAIR_BANDS = [[0, 15], [16, 30], [31, 50], [51, 70], [71, 85], [86, 100]], GAP_BANDS = [[0, 15], [15, 20], [20, 25], [25, 40], [40, 1e9]];
function erf(x) { const s = x < 0 ? -1 : 1, a = Math.abs(x), t = 1 / (1 + 0.3275911 * a); return s * (1 - (((((1.061405429 * t - 1.453152027) * t) + 1.421413741) * t - 0.284496736) * t + 0.254829592) * t * Math.exp(-a * a)); }
const normCdf = z => 0.5 * (1 + erf(z / Math.SQRT2));
// approximate fair UP price in cents for a spot gap (spot minus strike) with remS seconds left
function approxFair(gap, strike, remS) {
  if (!fin(gap) || !fin(strike) || strike <= 0 || !fin(remS) || remS <= 5) return NaN;
  const spot = strike + gap; if (spot <= 0) return NaN;
  const z = Math.log(spot / strike) / (SIGMA * Math.sqrt(Math.max(0.1, remS / 60)));
  return Math.round(normCdf(z) * 1000) / 10;
}
function rowAt(rec, t) { let best = null; for (const r of rec.rows || []) { const d = Math.abs(num(r[0]) - t); if (d <= 3 && (!best || d < best.d)) best = { d, r }; } return best ? best.r : null; }
function markets(recs, nobuy) {
  const m = new Map();
  for (const r of nobuy) if (r && r.type === 'nobuyrec' && Array.isArray(r.rows)) m.set(r.ticker, r);
  for (const r of recs) if (r && r.type === 'marketrec' && Array.isArray(r.rows)) m.set(r.ticker, r); // a bought market's full record wins
  return [...m.values()].map(rec => ({ rec, win: SS.marketWinner(rec, 'UP') })).filter(x => x.win);
}
const inBand = (x, [lo, hi], gap) => gap ? x >= lo && x < hi : x >= lo && x <= hi + 0.0001 && Math.round(x) >= lo && Math.round(x) <= hi;
function partFair(M) {
  const out = ['', 'FAIR UP PRICE (APPROXIMATE, fixed volatility) AGAINST HOW THE MARKET ENDED'];
  let any = false;
  for (const t of TIMES) {
    const S = M.map(x => { const r = rowAt(x.rec, t), k = num(x.rec.strike); return r ? { fair: approxFair(num(r[2]), k, 900 - t), win: x.win } : null; }).filter(s => s && fin(s.fair));
    if (!S.length) continue; any = true;
    const up = S.filter(s => s.win === 'UP').length;
    out.push(`  at ${t} s into the market (${900 - t} s left): ${S.length} markets, ${pct(up, S.length)} ended UP overall`);
    for (const b of FAIR_BANDS) { const G = S.filter(s => inBand(Math.round(s.fair), b)); if (G.length) out.push(`    fair ${String(b[0]).padStart(3)} to ${String(b[1]).padStart(3)}c  markets ${String(G.length).padStart(3)}  ended UP ${pct(G.filter(s => s.win === 'UP').length, G.length).padStart(4)}${G.length < 10 ? '  early' : ''}`); }
    const lo = S.filter(s => s.fair <= 15), hi = S.filter(s => s.fair >= 16), mid = S.filter(s => s.fair >= 16 && s.fair <= 50);
    out.push(`    rule "15 and below is DOWN": ${pct(lo.filter(s => s.win === 'DOWN').length, lo.length)} right of ${lo.length};  "16 and up is UP": ${pct(hi.filter(s => s.win === 'UP').length, hi.length)} right of ${hi.length};  16 to 50 only: ${pct(mid.filter(s => s.win === 'UP').length, mid.length)} ended UP of ${mid.length}`);
  }
  if (!any) out.push('  no saved market has a usable row at these moments (needs the strike and a late record)');
  return out;
}
function partGap(M) {
  const out = ['', 'SPOT GAP (SPOT MINUS STRIKE) AT THE MOMENT AGAINST HOW THE MARKET ENDED  (share that ended on the side the gap pointed to)'];
  for (const t of TIMES) {
    const S = M.map(x => { const r = rowAt(x.rec, t); return r && fin(num(r[2])) && num(r[2]) !== 0 ? { gap: num(r[2]), win: x.win } : null; }).filter(Boolean);
    if (!S.length) continue;
    out.push(`  at ${t} s into the market: ${S.length} markets`);
    for (const b of GAP_BANDS) for (const [nm, sg] of [['UP gap', 1], ['DOWN gap', -1]]) {
      const G = S.filter(s => Math.sign(s.gap) === sg && Math.abs(s.gap) >= b[0] && Math.abs(s.gap) < b[1]);
      if (G.length) out.push(`    ${nm} ${b[1] > 1e8 ? b[0] + '+' : b[0] + ' to ' + b[1]}`.padEnd(26) + `markets ${String(G.length).padStart(3)}  ended that way ${pct(G.filter(s => s.win === (sg > 0 ? 'UP' : 'DOWN')).length, G.length).padStart(4)}${G.length < 10 ? '  early' : ''}`);
    }
  }
  return out;
}
function partTrades(ledger, journal, o) {
  let buys = ledger.filter(r => r.type === 'buy' && r.mode === 'live' && r.tradeId && fin(Date.parse(r.ts)));
  const closed = new Map(ledger.filter(r => r.type === 'closed' && r.mode === 'live' && (o.all || !EXCLUDED.includes(r.ts))).map(r => [r.tradeId, r]));
  let T = []; let nofv = 0;
  const J = journal.filter(j => j && j.fv && fin(Date.parse(j.ts)) && j.market);
  for (const b of buys) {
    const c = closed.get(b.tradeId); if (!c) continue;
    if (o.since && Date.parse(c.ts) < Date.parse(o.since)) continue; if (o.until && Date.parse(c.ts) >= Date.parse(o.until)) continue;
    const bt = Date.parse(b.ts); let best = null;
    for (const j of J) { if (j.market !== b.ticker) continue; const d = Math.abs(Date.parse(j.ts) - bt); if (d <= 5000 && (!best || d < best.d)) best = { d, j }; }
    const side = c.side === 'yes' ? 'UP' : c.side === 'no' ? 'DOWN' : null;
    const fair = best ? num(side === 'UP' ? best.j.fv.upFair : best.j.fv.downFair) : NaN, edge = best ? num(side === 'UP' ? best.j.fv.upEdge : best.j.fv.downEdge) : NaN;
    if (!side || !fin(fair)) { nofv++; continue; }
    T.push({ side, pnl: num(c.pnl), fair, edge });
  }
  T = T.filter(t => fin(t.pnl));
  const out = ['', `DISPLAYED FAIR PRICE AT THE BUY, LIVE TRADES  (${T.length} trades with a journal reading within 5 s of the buy, ${nofv} without one and left out)`];
  if (!T.length) { out.push('  none usable'); return out; }
  const agg = G => { const w = G.filter(t => t.pnl > 0.005).length, net = G.reduce((s, t) => s + t.pnl, 0); return `n ${String(G.length).padStart(3)}  won ${String(w).padStart(3)} (${pct(w, G.length).padStart(4)})  net ${$(net).padStart(8)}  per trade ${$(G.length ? net / G.length : NaN).padStart(7)}${G.length < 8 ? '  early' : ''}`; };
  for (const sd of ['UP', 'DOWN']) for (const [lab, f] of [['fair of side bought under 65c', t => t.fair < 65], ['fair 65 to 85c', t => t.fair >= 65 && t.fair < 85], ['fair 85c and up', t => t.fair >= 85]]) { const G = T.filter(t => t.side === sd && f(t)); if (G.length) out.push(`  ${sd} ${lab}`.padEnd(40) + agg(G)); }
  for (const sd of ['UP', 'DOWN']) for (const [lab, f] of [['edge under 5c', t => fin(t.edge) && t.edge < 5], ['edge 5 to 15c', t => t.edge >= 5 && t.edge < 15], ['edge 15c and up', t => t.edge >= 15]]) { const G = T.filter(t => t.side === sd && f(t)); if (G.length) out.push(`  ${sd} ${lab}`.padEnd(40) + agg(G)); }
  return out;
}
function build(ledger, recs, nobuy, journal, o = {}) {
  const M = markets(recs, nobuy);
  const up = M.filter(x => x.win === 'UP').length;
  const out = [`FAIR VALUE REPORT  (${M.length} saved markets with a clear result; ${pct(up, M.length)} ended UP, ${pct(M.length - up, M.length)} ended DOWN${o.since ? '; trades since ' + o.since : ''})`];
  if (!M.length) out.push('', '  no saved markets with a clear result yet');
  else out.push(...partFair(M), ...partGap(M));
  out.push(...partTrades(ledger, journal, o));
  out.push('', 'Markets are not independent (nearby markets share the same price drift), so a band with a clear lean can still be a stretch of the day. Under 40 markets in a band is a lead, not a rule.');
  out.push('The approximate fair price is a stand-in, and a model reading shown at the buy says nothing about the stop. This report changes no rule.');
  return out.join('\n');
}
module.exports = { build, approxFair, markets, rowAt };
if (require.main === module) {
  const a = process.argv.slice(2), arg = k => { const i = a.indexOf(k); return i >= 0 ? a[i + 1] : undefined; };
  console.log(build(readJsonl(arg('--ledger') || '/var/lib/spread-guard/trades-ledger.jsonl'), V.records(arg('--records') || MR.FILE), readJsonl(arg('--nobuy') || MR.NOBUY_FILE),
    readJsonl(arg('--journal') || '/var/lib/spread-guard/trade-journal.jsonl'), { since: arg('--since'), until: arg('--until'), all: a.includes('--all') }));
}
