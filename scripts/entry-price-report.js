#!/usr/bin/env node
'use strict';
// v348. Read-only. Usage: node scripts/entry-price-report.js [--ledger F] [--since ISO] [--until ISO] [--all] [--edges 59,62,65]
// Question: does the price paid at the buy go with how the trade ended, in dollars? Closed Live trades are grouped by entry price (cents) and by side.
// --edges sets the upper cent of each group except the last, default 59,62,65 (so groups are up to 59, 60 to 62, 63 to 65, 66 and up).
// A group's break-even win rate is shown as a plain number: the share of trades that must win for the group to break even at that group's own average win and average loss.
// Everything here is measured at the buy or after it, from the ledger only; no market data is guessed. Groups under 10 trades are marked early. This report changes no rule.
const MT = require('./move-timing');
const { readJsonl, EXCLUDED, avg } = MT;
const fin = Number.isFinite, num = x => (x === null || x === undefined || x === '' ? NaN : Number(x));
const $ = x => fin(x) ? (x < 0 ? '-$' : '+$') + Math.abs(x).toFixed(2) : 'n/a';
const pct = (k, n) => n ? Math.round(100 * k / n) + '%' : '-';
const isStop = c => /contract stop/i.test(String(c.how || ''));
function stats(T) {
  const n = T.length, W = T.filter(t => t.pnl > 0.005), L = T.filter(t => t.pnl <= 0.005), net = T.reduce((s, t) => s + t.pnl, 0);
  const aw = W.length ? avg(W.map(t => t.pnl)) : NaN, al = L.length ? avg(L.map(t => t.pnl)) : NaN;
  const be = fin(aw) && fin(al) && aw - al > 0 ? -al / (aw - al) : NaN; // win share w where w*aw + (1-w)*al = 0
  return { n, w: W.length, net, per: n ? net / n : NaN, aw, al, be, stops: T.filter(t => isStop(t.c)).length, stopNet: T.filter(t => isStop(t.c)).reduce((s, t) => s + t.pnl, 0) };
}
const row = (label, T) => {
  const s = stats(T);
  return `  ${label.padEnd(24)} n ${String(s.n).padStart(3)}  won ${String(s.w).padStart(3)} (${pct(s.w, s.n).padStart(4)})  net ${$(s.net).padStart(8)}  per trade ${$(s.per).padStart(7)}  avg win ${$(s.aw)}  avg loss ${$(s.al)}  break-even win rate ${fin(s.be) ? Math.round(s.be * 100) + '%' : 'n/a'}  stops ${s.stops}${s.n < 10 ? '  early' : ''}`;
};
function build(ledger, o = {}) {
  const edges = (o.edges && o.edges.length ? o.edges : [59, 62, 65]).slice().sort((a, b) => a - b);
  let closed = ledger.filter(r => r.mode === 'live' && r.type === 'closed' && (o.all || !EXCLUDED.includes(r.ts)) && fin(Date.parse(r.ts)));
  if (o.since) closed = closed.filter(r => Date.parse(r.ts) >= Date.parse(o.since));
  if (o.until) closed = closed.filter(r => Date.parse(r.ts) < Date.parse(o.until));
  const T = closed.map(c => ({ c, pnl: num(c.pnl), entry: num(c.entry) * 100, up: c.side === 'yes' })).filter(t => fin(t.pnl) && fin(t.entry));
  const out = [`ENTRY PRICE REPORT  (${T.length} closed Live trades${o.since ? ' since ' + o.since : ''}${o.until ? ' before ' + o.until : ''})`];
  if (!T.length) { out.push('', '  none yet'); return out.join('\n'); }
  const label = i => i === 0 ? `up to ${edges[0]}c` : i === edges.length ? `${edges[edges.length - 1] + 1}c and up` : `${edges[i - 1] + 1} to ${edges[i]}c`;
  const grp = t => { const i = edges.findIndex(e => Math.round(t.entry) <= e); return i < 0 ? edges.length : i; };
  out.push('', 'BY ENTRY PRICE');
  for (let i = 0; i <= edges.length; i++) { const g = T.filter(t => grp(t) === i); if (g.length) out.push(row(label(i), g)); }
  out.push('', 'BY SIDE');
  out.push(row('UP', T.filter(t => t.up)), row('DOWN', T.filter(t => !t.up)));
  out.push('', 'BY ENTRY PRICE AND SIDE');
  for (let i = 0; i <= edges.length; i++) for (const [nm, up] of [['UP', true], ['DOWN', false]]) { const g = T.filter(t => grp(t) === i && t.up === up); if (g.length) out.push(row(`${label(i)} ${nm}`, g)); }
  const s = stats(T);
  out.push('', `ALL TRADES  ${row('all', T).trim()}`);
  out.push(T.length < 40 ? 'Under 40 trades: groups are small, so treat any gap as a lead, not a rule.' : 'Check any gap on a later batch before using it.');
  out.push('Entry price is only one input; a cheaper entry also changes what a win pays. Judge by net per trade, not by win rate alone. This report changes no rule.');
  return out.join('\n');
}
module.exports = { build, stats };
if (require.main === module) {
  const a = process.argv.slice(2), arg = k => { const i = a.indexOf(k); return i >= 0 ? a[i + 1] : undefined; };
  const edges = (arg('--edges') || '').split(',').map(Number).filter(n => fin(n) && n > 0);
  console.log(build(readJsonl(arg('--ledger') || '/var/lib/spread-guard/trades-ledger.jsonl'), { since: arg('--since'), until: arg('--until'), all: a.includes('--all'), edges }));
}
