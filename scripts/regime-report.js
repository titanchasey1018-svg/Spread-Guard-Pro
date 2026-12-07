#!/usr/bin/env node
'use strict';
// v339. Read-only. Usage: node scripts/regime-report.js [--ledger F] [--records F] [--since ISO] [--all]
// Groups closed Live trades by the volatility regime label recorded at the buy (COINBASE_ATR14_REGIME_V2) and by Coinbase buy share at the buy,
// then shows sell timing, quote age, seconds the price feed was not ready during the hold, and how often the Binance $45 line would have been against the side.
// Labels and the $45 line are starting guesses; the raw ratios are saved so they can be recomputed. Groups under 20 trades are marked too early. Nothing here changes the bot.
const MT = require('./move-timing');
const { readJsonl, EXCLUDED } = MT, V = require('../market-record-view'), MR = require('../market-recorder');
const fin = Number.isFinite, num = x => (x === null || x === undefined || x === '' ? NaN : Number(x));
const MIN = 20;
const med = a => { const v = a.filter(fin).sort((x, y) => x - y); if (!v.length) return NaN; const k = v.length >> 1; return v.length % 2 ? v[k] : (v[k - 1] + v[k]) / 2; };
const $ = x => fin(x) ? (x < 0 ? '-$' : '+$') + Math.abs(x).toFixed(2) : 'n/a';
const ms = x => fin(x) ? Math.round(x) + 'ms' : 'n/a';
function bucketBuyPct(p) { p = num(p); if (!fin(p)) return 'unknown'; return p >= 60 ? 'buy share 60%+' : p <= 40 ? 'buy share 40% or less' : 'buy share 40-60%'; }
function group(rows, keyFn) {
  const g = new Map();
  for (const r of rows) { const k = keyFn(r); if (!g.has(k)) g.set(k, []); g.get(k).push(r); }
  return [...g.entries()].sort((a, b) => b[1].length - a[1].length);
}
function line(name, rs) {
  const p = rs.map(r => num(r.pnl ?? r.tradePnl)).filter(fin), n = p.length, w = p.filter(x => x > 0).length, tot = p.reduce((a, b) => a + b, 0);
  return `  ${name.padEnd(26)} ${String(n).padStart(3)} trades  ${w} won  total ${$(tot)}  avg ${n ? $(tot / n) : 'n/a'}${n < MIN ? '   (too early: under ' + MIN + ')' : ''}`;
}
function notReadySeconds(rec, c) {
  if (!rec || !Array.isArray(rec.rows)) return null;
  const idx = Array.isArray(rec.cols) ? rec.cols.indexOf('ready') : -1;
  if (idx < 0) return null;
  const from = fin(rec.buyAtS) ? rec.buyAtS : 0, to = fin(rec.buyAtS) && fin(c.holdSeconds) ? rec.buyAtS + c.holdSeconds : Infinity;
  const held = rec.rows.filter(r => r[0] >= from && r[0] <= to);
  if (!held.length) return null;
  return held.filter(r => num(r[idx]) === 0).length;
}
function build(ledger, recs, o = {}) {
  let closed = ledger.filter(r => r.mode === 'live' && r.type === 'closed' && (o.all || !EXCLUDED.includes(r.ts)));
  if (o.since) closed = closed.filter(r => Date.parse(r.ts) >= Date.parse(o.since));
  const withReg = closed.filter(r => r.entryRegime), byId = new Map(recs.filter(r => r && r.type === 'marketrec').map(r => [r.tradeId, r]));
  const out = [`REGIME AND SELL TIMING REPORT  (${closed.length} closed Live trades, ${withReg.length} with a v339 regime record)`];
  if (!withReg.length) { out.push('', '  none yet: needs trades bought on v339 or later'); return out.join('\n'); }
  out.push('', 'By volatility label at the buy (thresholds are guesses; ratios are saved):');
  for (const [k, rs] of group(withReg, r => r.entryRegime.regime?.label || 'UNAVAILABLE')) out.push(line(k, rs));
  out.push('', 'By Coinbase buy share of the last 15 s at the buy:');
  for (const [k, rs] of group(withReg, r => bucketBuyPct(r.entryRegime.flow?.buyPct15s))) out.push(line(k, rs));
  out.push('', 'By stricter-chop view (would have been skipped if the 20 s range over $140 counted; not used in trading):');
  for (const [k, rs] of group(withReg, r => { const s = r.entryRegime.strictChop; return !s ? 'unknown' : s.unavailable ? 'chop reading unavailable' : s.rangeOver === true ? 'range over $140' : s.rangeOver === false ? 'range $140 or less' : 'unknown'; })) out.push(line(k, rs));
  const si = closed.map(r => r.sellInfo).filter(Boolean);
  out.push('', `Sell timing (${si.length} trades with a record; median):`);
  if (si.length) {
    out.push(`  quote age at sale        ${ms(med(si.map(s => s.quoteAgeMs)))}`,
      `  attempt start to order   ${ms(med(si.map(s => s.timing?.decisionToOrderMs)))}`,
      `  order round trip         ${ms(med(si.map(s => s.timing?.orderMs)))}`,
      `  sells needing a retry    ${si.filter(s => (s.timing?.attempt || 1) > 1).length} of ${si.length}`);
    const fe = si.filter(s => s.fastExit45WouldFire === true).length, known = si.filter(s => s.fastExit45WouldFire !== null && s.fastExit45WouldFire !== undefined).length;
    out.push(`  Binance 3s move $45 or more against the side at the sale: ${fe} of ${known} (a guess line, no rule uses it)`);
  } else out.push('  none yet');
  const ns = closed.map(c => ({ c, n: notReadySeconds(byId.get(c.tradeId), c) })).filter(x => x.n !== null);
  out.push('', `Seconds with prices not ready during the hold (${ns.length} trades with a market record that has the ready column):`);
  if (ns.length) out.push(`  trades with at least one not-ready second: ${ns.filter(x => x.n > 0).length} of ${ns.length}; most in one trade: ${Math.max(...ns.map(x => x.n))}s`);
  else out.push('  none yet');
  return out.join('\n');
}
module.exports = { build };
if (require.main === module) {
  const a = process.argv.slice(2), arg = k => { const i = a.indexOf(k); return i >= 0 ? a[i + 1] : undefined; };
  console.log(build(readJsonl(arg('--ledger') || '/var/lib/spread-guard/trades-ledger.jsonl'), V.records(arg('--records') || MR.FILE), { since: arg('--since'), all: a.includes('--all') }));
}
