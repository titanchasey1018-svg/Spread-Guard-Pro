#!/usr/bin/env node
'use strict';
// v323. Read-only. Usage: node scripts/profit-step-replay.js [--since ISO] [--all] [--fidelity] [--ledger F] [--paths F] [--book F]
// Part 1: winner giveback (how much of each winner's peak profit was kept).
// Part 2: replay of the contract-profit barrier on each trade's recorded bid path, with other floors and step ladders.
// The replay runs the same rules as the bot's +$1.50 barrier (arms at +$1.50 peak, floor must be breached for 3 s, fast drop of $0.50 within 1.2 s of the peak
// or net at or below +$0.75 sells at once) and only changes how much of the peak the floor keeps. A variant sells at the recorded bid with no extra slippage.
// If a variant has not sold by the time the bot really exited, the real result is used (nothing after the real exit is known). Nothing here changes a bot rule.
const MT = require('./move-timing');
const { readJsonl, EXCLUDED, med } = MT;
const pct = x => (Number.isFinite(x) ? Math.round(x * 100) + '%' : '-');
const LP = require('./loss-anatomy');
const $ = x => (x < 0 ? '-$' : '$') + Math.abs(x).toFixed(2);
const fee = (c, p) => Math.ceil(0.07 * c * p * (1 - p) * 100) / 100;
// Net profit in dollars if sold at `bid` cents.
const netAt = (t, bid) => (bid / 100 - t.entry / 100) * t.n - t.entryFee - fee(t.n, bid / 100);
const STEP = 0.5; // seconds; the bid is held at its last recorded value between samples
function grid(t) {
  const out = [], s = t.s; let i = 0, last = null;
  const end = Number.isFinite(t.hold) && t.hold > 0 ? t.hold : s.length ? s[s.length - 1][0] : 0;
  for (let x = 0; x <= end + 1e-9; x += STEP) { while (i < s.length && s[i][0] <= x + 1e-9) last = s[i++][1]; if (last != null) out.push([Math.round(x * 10) / 10, last]); }
  return out;
}
// keepFn(peak) gives the share of the peak the floor keeps; fixed(X) sells the first time net reaches X.
const flat = k => peak => k;
const ladder = rungs => peak => { let k = rungs.base; for (const [from, keep] of rungs.steps) if (peak >= from) k = keep; return k; };
function run(t, mode) {
  let pk = 0, pkAt = 0, armed = false, breach = 0, prev = null;
  for (const [x, bid] of t.g) {
    const net = netAt(t, bid), dt = prev == null ? 0 : x - prev; prev = x;
    if (mode.fixed != null) { if (net >= mode.fixed) return { x, bid, net }; continue; }
    if (net > pk) { pk = net; pkAt = x; }
    if (pk >= 1.5) armed = true;
    if (!armed) continue;
    if (net <= 0.75 || (pk - net >= 0.5 && x - pkAt <= 1.2)) return { x, bid, net };
    const floor = Math.max(1.5, Math.round(pk * mode.keep(pk) * 100) / 100);
    if (net <= floor) { breach += dt; if (breach >= 3) return { x, bid, net }; } else breach = 0;
  }
  return null;
}
function prepare(ledger, paths, books, opts) {
  return LP.prepare(ledger, paths, books, opts).map(t => {
    const exitFee = fee(t.n, t.exit / 100), ef = t.fees - exitFee;
    const o = { ...t, entryFee: ef > 0 ? ef : fee(t.n, t.entry / 100) }; o.g = grid(o); return o;
  });
}
function giveback(T) {
  const out = ['PART 1: WINNER GIVEBACK (peak profit seen on the recorded bids against what was kept)'];
  const W = T.filter(t => t.win && t.g.length);
  if (!W.length) return [...out, 'no winners with a recorded path yet'];
  const rows = W.map(t => { const pk = Math.max(...t.g.map(([, b]) => netAt(t, b))); return { t, pk, kept: pk > 0 ? t.pnl / pk : null, left: pk - t.pnl }; });
  out.push(`winners ${W.length}${W.length < 15 ? ' (early)' : ''}: median peak ${$(med(rows.map(r => r.pk)))}, median result ${$(med(rows.map(r => r.t.pnl)))}, median share of peak kept ${pct(med(rows.map(r => r.kept)))}; peak minus result totals ${$(rows.reduce((x, r) => x + r.left, 0))}`);
  const by = new Map(); for (const r of rows) (by.get(r.t.how) || by.set(r.t.how, []).get(r.t.how)).push(r);
  for (const [how, a] of by) out.push(`  ${how.padEnd(28)} ${String(a.length).padStart(2)} winners, median kept ${pct(med(a.map(r => r.kept)))}, peak minus result ${$(a.reduce((x, r) => x + r.left, 0))}`);
  out.push('  (peak uses the recorded bid with no slippage, so part of the gap is the real sell slippage and fees)');
  return out;
}
function modes(opts) {
  const m = [['real rule: keep 70% (fidelity check)', { keep: flat(0.70) }]];
  for (const k of [0.75, 0.80, 0.85, 0.90]) m.push([`keep ${Math.round(k * 100)}% of the peak`, { keep: flat(k) }]);
  const rungs = opts.steps || { base: 0.70, steps: [[3, 0.75], [5, 0.80], [8, 0.85]] };
  m.push([`step ladder ${rungs.steps.map(([a, k]) => `$${a}+:${Math.round(k * 100)}%`).join(' ')} (base ${Math.round(rungs.base * 100)}%)`, { keep: ladder(rungs) }]);
  for (const x of [3, 4, 5]) m.push([`fixed lock: sell at +$${x}`, { fixed: x }]);
  return m;
}
function replay(T, opts = {}) {
  const out = ['PART 2: PROFIT FLOOR REPLAY (the bot\'s barrier on each recorded bid path; compare with what really happened)'];
  const real = T.reduce((x, t) => x + t.pnl, 0);
  out.push(`actual result on these ${T.length} trades: ${$(real)} (${T.filter(t => t.win).length} wins)`);
  for (const [label, mode] of modes(opts)) {
    let net = 0, fired = 0, helped = 0, hurt = 0, gain = 0, cost = 0, winnersCut = 0;
    for (const t of T) {
      const r = t.g.length ? run(t, mode) : null;
      if (!r || (Number.isFinite(t.hold) && r.x > t.hold + 1e-9)) { net += t.pnl; continue; }
      const d = r.net - t.pnl; fired++; net += r.net;
      if (d > 0.005) { helped++; gain += d; } else if (d < -0.005) { hurt++; cost += -d; if (t.win) winnersCut++; }
    }
    out.push(`  ${label.padEnd(60)} result ${$(net).padStart(8)} (${net - real >= 0 ? '+' : ''}${$(net - real)}); changed ${fired}; better ${helped} (+${$(gain)}), worse ${hurt} (-${$(cost)}), winners cut ${winnersCut}`);
  }
  const rs = T.filter(t => t.src === 'real').length;
  out.push(`bid paths: real ${rs}, shown ${T.length - rs} (the shown bid can lag by seconds)`);
  out.push('read the first row as the check: if the real rule does not land near the actual result, the other rows are less reliable');
  out.push(T.length < 15 ? 'fewer than 15 trades: early, a lead and not a rule' : 'check any variant on a later batch before using it');
  return out;
}
// v324: per trade, the real exit against the replay of the bot's real rule, and why they differ.
function fidelity(T, opts = {}) {
  const out = ['PART 3: REPLAY FIDELITY (the real 70% rule replayed on each path, against what the bot really did)'];
  const rows = T.filter(t => t.g.length).map(t => {
    const r = run(t, { keep: flat(0.70) }), hold = Number.isFinite(t.hold) ? t.hold : null, last = t.g[t.g.length - 1], profitExit = /profit|trail/i.test(t.how);
    const dx = r && hold != null ? r.x - hold : null;
    let verdict;
    if (!r) verdict = profitExit ? 'real profit exit, replay did not fire' : 'neither fired (ok)';
    else if (hold == null) verdict = 'no hold time';
    else if (dx > 1e-9) verdict = profitExit ? 'replay fired after the real exit' : 'replay fired after the real exit (ok)';
    else if (dx >= -3) verdict = profitExit ? 'same (within 3 s)' : 'replay fired within 3 s of a non-profit exit';
    else verdict = profitExit ? `replay fired ${Math.abs(dx).toFixed(0)} s early` : `replay fired ${Math.abs(dx).toFixed(0)} s before a non-profit exit (bot did not)`;
    return { t, r, hold, last, verdict, align: last ? Math.abs(last[1] - t.exit) : null, est: last ? netAt(t, t.exit) - t.pnl : null };
  });
  const groups = new Map(); for (const x of rows) { const k = x.verdict.replace(/\d+ s/g, 'N s'); (groups.get(k) || groups.set(k, []).get(k)).push(x); }
  for (const [k, a] of [...groups].sort((p, q) => q[1].length - p[1].length)) out.push(`  ${String(a.length).padStart(3)} trades: ${k}  (real-book path ${a.filter(x => x.t.src === 'real').length}, shown-bid path ${a.filter(x => x.t.src !== 'real').length})`);
  out.push(`bid at the real exit time against the real sell price: median gap ${f2(med(rows.filter(x => x.align != null).map(x => x.align)))}c (a large gap means the path and the fills are not in step)`);
  out.push(`net at the real sell price using my fee estimate against the ledger result: median ${$(med(rows.filter(x => x.est != null).map(x => x.est)))}, so the replay's entry-fee estimate is ${Math.abs(med(rows.filter(x => x.est != null).map(x => x.est))) < 0.1 ? 'close' : 'off'}`);
  if (opts.fidelity) {
    out.push('per trade (date, side, how it really ended, path, held s, real sell c, last recorded bid c, real result, replay exit s / bid c / net, verdict):');
    for (const x of rows) out.push(`  ${x.t.c.ts.slice(5, 16)} ${x.t.side.padEnd(4)} ${x.t.how.slice(0, 22).padEnd(22)} ${x.t.src.padEnd(5)} ${String(x.hold ?? '-').padStart(4)}s sell ${f2(x.t.exit)} last ${x.last ? x.last[1] : '-'} real ${$(x.t.pnl).padStart(7)}  replay ${x.r ? `${x.r.x}s ${x.r.bid}c ${$(x.r.net)}` : 'none'}  ${x.verdict}`);
  } else out.push('add --fidelity for the per-trade table');
  return out;
}
const f2 = x => (Number.isFinite(x) ? (Math.round(x * 10) / 10).toString() : '-');
function build(ledger, paths, books, opts = {}) {
  const T = prepare(ledger, paths, books, opts), out = [`WINNER GIVEBACK AND PROFIT-STEP REPLAY  (${T.length} Live trades with a recorded path)`];
  if (T.length) out.push(...giveback(T), ...replay(T, opts), ...fidelity(T, opts)); else out.push('no recorded paths yet');
  return out.join('\n');
}
module.exports = { build, prepare, giveback, replay, fidelity, run, netAt, grid, flat, ladder };
if (require.main === module) {
  const x = process.argv.slice(2), val = k => { const i = x.indexOf(k); return i >= 0 ? x[i + 1] : null; };
  console.log(build(readJsonl(val('--ledger') || '/var/lib/spread-guard/trades-ledger.jsonl'), readJsonl(val('--paths') || '/var/lib/spread-guard/trade-paths.jsonl'), readJsonl(val('--book') || '/var/lib/spread-guard/book-paths.jsonl'), { all: x.includes('--all'), since: val('--since'), fidelity: x.includes('--fidelity') }));
}
