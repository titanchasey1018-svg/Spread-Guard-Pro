#!/usr/bin/env node
'use strict';
// v353. Read-only. Usage: node scripts/fair-ask-report.js [--ledger F] [--records F] [--nobuy F] [--since ISO] [--until ISO] [--all]
// Question: is the price Kalshi asks for a side ever cheap or dear compared with how often that side then wins the market, and does the approximate fair price tell anything the ask does not?
// For every saved market with a clear result, at 300, 600 and 780 s into the market, each side's real ask (saved bid and ask rows) is set against how the market ended.
// "Hold to the end" is the plain test: buy one contract at the ask, keep it to settlement, and count cents per contract = (share that ended on that side x 100) - average ask. Fees are NOT included and the
// bot does not hold to the end (it stops and trails), so this measures the pricing, not the bot. Positive means the side ended more often than its price said.
// Fair price here is the same APPROXIMATE one as the v352 report (fixed 0.08% a minute volatility, no drift), not the number on the chart. The three moments of one market are not independent, and nearby
// markets share price drift, so a band under 40 observations is a lead, not a rule. The last part looks at Live trades that have a saved market record, using the fair price and ask at the buy row. This report changes no rule.
const MT = require('./move-timing'), V = require('../market-record-view'), MR = require('../market-recorder'), FV = require('./fair-value-report');
const { readJsonl, EXCLUDED } = MT;
const fin = Number.isFinite, num = x => (x === null || x === undefined || x === '' ? NaN : Number(x));
const $ = x => fin(x) ? (x < 0 ? '-$' : '+$') + Math.abs(x).toFixed(2) : 'n/a';
const pct = (k, n) => n ? Math.round(100 * k / n) + '%' : '-';
const c1 = x => fin(x) ? (x < 0 ? '' : '+') + (Math.round(x * 10) / 10).toFixed(1) + 'c' : 'n/a';
const TIMES = [300, 600, 780], ASK_BANDS = [[1, 40], [41, 55], [56, 69], [70, 85], [86, 99]], EDGE_BANDS = [[-1e9, -10], [-10, 0], [0, 5], [5, 15], [15, 1e9]], CEIL = 69;
const lab = ([lo, hi], unit) => lo <= -1e8 ? `under ${hi}${unit}` : hi >= 1e8 ? `${lo}${unit} and up` : `${lo} to ${hi}${unit}`;
function obs(M) { // one observation per market, moment and side
  const out = [];
  for (const x of M) for (const t of TIMES) {
    const r = FV.rowAt(x.rec, t); if (!r) continue;
    const fairUp = FV.approxFair(num(r[2]), num(x.rec.strike), 900 - t); if (!fin(fairUp)) continue;
    for (const [side, ask, bid, fair] of [['UP', num(r[5]), num(r[4]), fairUp], ['DOWN', num(r[7]), num(r[6]), Math.round((100 - fairUp) * 10) / 10]]) {
      if (!(ask > 0 && ask < 100)) continue;
      out.push({ t, side, ask, bid, fair, edge: fair - ask, win: x.win === side });
    }
  }
  return out;
}
const stat = G => { const w = G.filter(o => o.win).length, avgAsk = G.reduce((s, o) => s + o.ask, 0) / G.length; return { n: G.length, w, avgAsk, hold: (w / G.length) * 100 - avgAsk }; };
const rowTxt = (label, G) => { const s = stat(G); return `  ${label.padEnd(30)} n ${String(s.n).padStart(3)}  ended that way ${pct(s.w, s.n).padStart(4)}  average ask ${s.avgAsk.toFixed(0).padStart(3)}c  hold to the end ${c1(s.hold).padStart(7)} per contract${s.n < 20 ? '  early' : ''}`; };
function brier(M) {
  const out = []; for (const t of TIMES) {
    let n = 0, bf = 0, bm = 0;
    for (const x of M) { const r = FV.rowAt(x.rec, t); if (!r) continue; const f = FV.approxFair(num(r[2]), num(x.rec.strike), 900 - t), b = num(r[4]), a = num(r[5]); if (!fin(f) || !(b > 0) || !(a > 0)) continue; const y = x.win === 'UP' ? 1 : 0, m = (b + a) / 200; n++; bf += (f / 100 - y) ** 2; bm += (m - y) ** 2; }
    if (n) out.push(`  at ${t} s: ${n} markets  approximate fair ${(bf / n).toFixed(3)}  market price ${(bm / n).toFixed(3)}  (lower is better; 0.250 is a coin flip)`);
  }
  return out;
}
function build(ledger, recs, nobuy, o = {}) {
  const M = FV.markets(recs, nobuy), O = obs(M);
  const out = [`FAIR AGAINST ASK REPORT  (${M.length} saved markets with a clear result, ${O.length} side observations at 300, 600 and 780 s; fees not included)`];
  if (!O.length) out.push('', '  no saved markets with a usable ask yet');
  else {
    out.push('', 'ASK PRICE AGAINST HOW OFTEN THAT SIDE WON, HOLD TO THE END');
    for (const sd of ['UP', 'DOWN']) for (const b of ASK_BANDS) { const G = O.filter(x => x.side === sd && x.ask >= b[0] && x.ask <= b[1]); if (G.length) out.push(rowTxt(`${sd} ask ${b[0]} to ${b[1]}c`, G)); }
    out.push('', 'FAIR MINUS ASK (APPROXIMATE EDGE), ALL ASKS');
    for (const b of EDGE_BANDS) { const G = O.filter(x => x.edge >= b[0] && x.edge < b[1]); if (G.length) out.push(rowTxt(`edge ${lab(b, 'c')}`, G)); }
    out.push('', `FAIR MINUS ASK, ASK AT OR UNDER ${CEIL}c ONLY (what the 69c ceiling allows)`);
    for (const b of EDGE_BANDS) { const G = O.filter(x => x.ask <= CEIL && x.edge >= b[0] && x.edge < b[1]); if (G.length) out.push(rowTxt(`edge ${lab(b, 'c')}`, G)); }
    out.push('  By moment, edge 5c and up and ask at or under the ceiling:');
    for (const t of TIMES) { const G = O.filter(x => x.t === t && x.ask <= CEIL && x.edge >= 5); if (G.length) out.push('  ' + rowTxt(`at ${t} s`, G).trim()); }
    out.push('', 'WHICH PRICE FORECASTS UP BETTER (mean squared miss for the UP outcome)'); out.push(...brier(M));
  }
  // trades
  const byId = new Map(recs.filter(r => r && r.type === 'marketrec').map(r => [r.tradeId, r]));
  let closed = ledger.filter(r => r.type === 'closed' && r.mode === 'live' && (o.all || !EXCLUDED.includes(r.ts)) && fin(Date.parse(r.ts)));
  if (o.since) closed = closed.filter(r => Date.parse(r.ts) >= Date.parse(o.since)); if (o.until) closed = closed.filter(r => Date.parse(r.ts) < Date.parse(o.until));
  const T = []; let skipped = 0;
  for (const c of closed) {
    const rec = byId.get(c.tradeId), side = c.side === 'yes' ? 'UP' : c.side === 'no' ? 'DOWN' : null, buy = rec ? num(rec.buyAtS) : NaN, pnl = num(c.pnl);
    const r = rec && fin(buy) ? rec.rows.find(x => num(x[0]) >= buy - 0.6 && num(x[0]) <= buy + 2) : null;
    const fairUp = r ? FV.approxFair(num(r[2]), num(rec.strike), 900 - num(r[0])) : NaN, ask = r ? num(side === 'UP' ? r[5] : r[7]) : NaN;
    if (!side || !fin(pnl) || !fin(fairUp) || !(ask > 0)) { skipped++; continue; }
    T.push({ side, pnl, edge: (side === 'UP' ? fairUp : 100 - fairUp) - ask });
  }
  out.push('', `LIVE TRADES BY APPROXIMATE EDGE AT THE BUY  (${T.length} trades with a saved market record and ask, ${skipped} without and left out)`);
  if (!T.length) out.push('  none usable');
  else for (const sd of ['UP', 'DOWN']) for (const b of EDGE_BANDS) { const G = T.filter(t => t.side === sd && t.edge >= b[0] && t.edge < b[1]); if (!G.length) continue; const w = G.filter(t => t.pnl > 0.005).length, net = G.reduce((s, t) => s + t.pnl, 0); out.push(`  ${sd} edge ${lab(b, 'c')}`.padEnd(34) + `n ${String(G.length).padStart(3)}  won ${String(w).padStart(3)} (${pct(w, G.length).padStart(4)})  net ${$(net).padStart(8)}  per trade ${$(net / G.length).padStart(7)}${G.length < 8 ? '  early' : ''}`); }
  out.push('', 'The ask is what a buyer pays; a side that ends on it more often than its price says is cheap. Judge by the "hold to the end" cents, not by win share alone, and treat any band under 20 observations as early.');
  out.push('This report changes no rule.');
  return out.join('\n');
}
module.exports = { build, obs, stat };
if (require.main === module) {
  const a = process.argv.slice(2), arg = k => { const i = a.indexOf(k); return i >= 0 ? a[i + 1] : undefined; };
  console.log(build(readJsonl(arg('--ledger') || '/var/lib/spread-guard/trades-ledger.jsonl'), V.records(arg('--records') || MR.FILE), readJsonl(arg('--nobuy') || MR.NOBUY_FILE), { since: arg('--since'), until: arg('--until'), all: a.includes('--all') }));
}
