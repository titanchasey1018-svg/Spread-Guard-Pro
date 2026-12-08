#!/usr/bin/env node
'use strict';
// v354. Read-only. Usage: node scripts/hold-to-end-report.js [--ledger F] [--records F] [--since ISO] [--until ISO] [--all]
// Question: did the bot's own exits (trailing exit, stops, spot-reversal and loss exits) make or lose money compared with buying the same contracts at the same price and holding to settlement?
// For each closed Live trade with a saved market record and a clear result: actual = the recorded net result of the trade; hold = count x (1 - entry price) if the bought side won the market, or -count x entry price if it lost.
// Hold is BEFORE fees. The recorded actual result includes the fees the ledger recorded; holding would also pay the buy fee, so the true gap is smaller than shown by up to the exit-side fee.
// The average recorded fee per trade is printed so the size of that difference is visible. Nothing is guessed: a trade without a count, an entry price, or a clear market result is left out and counted.
// Holding to the end ties up the whole entry price at risk and the bot has no rule that does it; this report measures the exits, it does not recommend a rule. The market result is read as in the side split report.
const MT = require('./move-timing'), V = require('../market-record-view'), MR = require('../market-recorder'), SS = require('./side-split-report');
const { readJsonl, EXCLUDED } = MT;
const fin = Number.isFinite, num = x => (x === null || x === undefined || x === '' ? NaN : Number(x));
const $ = x => fin(x) ? (x < 0 ? '-$' : '+$') + Math.abs(x).toFixed(2) : 'n/a';
const pct = (k, n) => n ? Math.round(100 * k / n) + '%' : '-';
const isStop = c => /contract stop/i.test(String(c.how || ''));
const howOf = c => String(c.how || 'unknown').replace(/\s*[(\d].*$/, '').slice(0, 30);
function line(label, G) {
  const n = G.length, act = G.reduce((s, t) => s + t.actual, 0), hold = G.reduce((s, t) => s + t.hold, 0);
  const aw = G.filter(t => t.actual > 0.005).length, hw = G.filter(t => t.won).length, wl = Math.min(...G.map(t => t.hold)), al = Math.min(...G.map(t => t.actual));
  return `  ${label.padEnd(30)} n ${String(n).padStart(3)}  actual ${$(act).padStart(8)} (won ${pct(aw, n).padStart(4)})  hold ${$(hold).padStart(8)} (won ${pct(hw, n).padStart(4)})  hold minus actual ${$(hold - act).padStart(8)}  worst single actual ${$(al)} hold ${$(wl)}${n < 10 ? '  early' : ''}`;
}
function build(ledger, recs, o = {}) {
  let closed = ledger.filter(r => r.type === 'closed' && r.mode === 'live' && (o.all || !EXCLUDED.includes(r.ts)) && fin(Date.parse(r.ts)));
  if (o.since) closed = closed.filter(r => Date.parse(r.ts) >= Date.parse(o.since));
  if (o.until) closed = closed.filter(r => Date.parse(r.ts) < Date.parse(o.until));
  const byId = new Map(recs.filter(r => r && r.type === 'marketrec').map(r => [r.tradeId, r]));
  const T = []; let skipped = 0;
  for (const c of closed) {
    const side = c.side === 'yes' ? 'UP' : c.side === 'no' ? 'DOWN' : null, n = num(c.count), p = num(c.entry), actual = num(c.pnl);
    const win = side && byId.has(c.tradeId) ? SS.marketWinner(byId.get(c.tradeId), side) : null;
    if (!side || !(n > 0) || !(p > 0 && p < 1) || !fin(actual) || !win) { skipped++; continue; }
    const won = win === side;
    T.push({ c, side, actual, won, hold: won ? n * (1 - p) : -n * p, entry: p * 100, fees: num(c.fees), stop: isStop(c), how: howOf(c) });
  }
  const out = [`HOLD TO THE END AGAINST THE BOT'S EXITS  (${T.length} closed Live trades with a saved market result, ${skipped} left out for a missing count, price or clear result${o.since ? '; since ' + o.since : ''}${o.until ? '; before ' + o.until : ''})`];
  if (!T.length) { out.push('', '  none yet'); return out.join('\n'); }
  const fees = T.map(t => t.fees).filter(fin);
  out.push('', 'ALL TRADES', line('all', T));
  out.push(`  average recorded fees on these trades ${fees.length ? $(fees.reduce((a, b) => a + b, 0) / fees.length) : 'n/a'} per trade (included in actual, not in hold)`);
  out.push('', 'BY SIDE'); for (const s of ['UP', 'DOWN']) { const G = T.filter(t => t.side === s); if (G.length) out.push(line(s, G)); }
  out.push('', 'BY HOW THE BOT EXITED'); for (const h of [...new Set(T.map(t => t.how))]) out.push(line(h, T.filter(t => t.how === h)));
  out.push('', 'STOPPED AGAINST NOT STOPPED'); out.push(line('contract stop', T.filter(t => t.stop)), ...(T.some(t => !t.stop) ? [line('all other exits', T.filter(t => !t.stop))] : []));
  out.push('', 'BY PRICE PAID'); for (const [lab, f] of [['up to 62c', t => t.entry <= 62.5], ['63c and up', t => t.entry > 62.5]]) { const G = T.filter(f); if (G.length) out.push(line(lab, G)); }
  const w = T.filter(t => t.won).length;
  out.push('', `Bought side won its market in ${w} of ${T.length} trades (${pct(w, T.length)}). At the average price paid (${(T.reduce((s, t) => s + t.entry, 0) / T.length).toFixed(0)}c), holding needs about that share to break even before fees.`);
  out.push(T.length < 40 ? 'Under 40 trades: a lead, not a rule.' : 'Check any gap on a later batch before using it.');
  out.push('Holding puts the full price at risk on every trade and uses no exit; a wider gap here could also come from the stretch of days and the market drift. This report changes no rule.');
  return out.join('\n');
}
module.exports = { build };
if (require.main === module) {
  const a = process.argv.slice(2), arg = k => { const i = a.indexOf(k); return i >= 0 ? a[i + 1] : undefined; };
  console.log(build(readJsonl(arg('--ledger') || '/var/lib/spread-guard/trades-ledger.jsonl'), V.records(arg('--records') || MR.FILE), { since: arg('--since'), until: arg('--until'), all: a.includes('--all') }));
}
