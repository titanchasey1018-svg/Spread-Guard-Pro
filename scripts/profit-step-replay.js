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
// v325: trades held to expiry (no hold time) are set aside from the main replay, and every variant is compared with the replay of the real rule.
const settled = t => !(Number.isFinite(t.hold) && t.hold > 0);
function outcome(t, mode) { // the variant's result on one trade: its sale if it fired before the real exit, else the real result
  const r = t.g.length ? run(t, mode) : null;
  if (!r || (!settled(t) && r.x > t.hold + 1e-9)) return { net: t.pnl, fired: false };
  return { net: r.net, fired: true, x: r.x };
}
// v326: a variant counts as changing a trade only if it sells strictly before the real-rule replay would (or the replay never sold);
// otherwise the trade keeps the real-rule replay result, so a variant that does nothing shows +$0.00 and fired 0.
function vary(t, mode, baseMode, baseNet) {
  const o = outcome(t, mode); if (!o.fired) return { net: baseNet, fired: false };
  const b = outcome(t, baseMode);
  return !b.fired || o.x < b.x - 1e-9 ? o : { net: baseNet, fired: false };
}
function replay(T, opts = {}) {
  const out = ['PART 2: PROFIT FLOOR REPLAY (the bot\'s barrier on each recorded bid path; every variant is compared with the replay of the real rule)'];
  const N = T.filter(t => !settled(t)), E = T.filter(settled);
  const real = N.reduce((x, t) => x + t.pnl, 0), all = modes(opts), base = N.map(t => outcome(t, all[0][1]).net), baseSum = base.reduce((x, y) => x + y, 0);
  out.push(`trades that were sold by a rule: ${N.length}; actual result ${$(real)} (${N.filter(t => t.win).length} wins)`);
  out.push(`real rule replayed on them: ${$(baseSum)} (${baseSum - real >= 0 ? '+' : ''}${$(baseSum - real)} against actual; this gap is the replay's own error)`);
  out.push('each row: result, and the change against the real-rule replay (the effect of the variant alone)');
  for (const [label, mode] of all.slice(1)) {
    let net = 0, fired = 0, better = 0, worse = 0, gain = 0, cost = 0, cut = 0;
    N.forEach((t, i) => { const o = vary(t, mode, all[0][1], base[i]); net += o.net; if (o.fired) fired++; const d = o.net - base[i]; if (d > 0.005) { better++; gain += d; } else if (d < -0.005) { worse++; cost += -d; if (t.win) cut++; } });
    out.push(`  ${label.padEnd(54)} result ${$(net).padStart(8)} (${net - baseSum >= 0 ? '+' : ''}${$(net - baseSum)}); fired ${fired}; better ${better} (+${$(gain)}), worse ${worse} (-${$(cost)}), winners cut ${cut}`);
  }
  if (E.length) {
    out.push(`HELD TO EXPIRY (set aside, the bot sold none of these): ${E.length} trades, real result ${$(E.reduce((x, t) => x + t.pnl, 0))}`);
    for (const [label, mode] of all) { const o = E.map(t => ({ t, o: outcome(t, mode) })), f = o.filter(x => x.o.fired); out.push(`  ${label.padEnd(54)} would have sold early on ${f.length}/${E.length}, changing the result by ${$(f.reduce((x, y) => x + y.o.net - y.t.pnl, 0))}`); }
  }
  const rs = T.filter(t => t.src === 'real').length;
  out.push(`bid paths: real ${rs}, shown ${T.length - rs} (the shown bid can lag by seconds)`);
  out.push(N.length < 15 ? 'fewer than 15 trades: early, a lead and not a rule' : 'check any variant on a later batch before using it');
  return out;
}
// What the barrier saw on one path: when it armed, the peak, and the longest stretch under the floor (it needs 3.0 s).
function diag(t, mode = { keep: flat(0.70) }) {
  let pk = 0, pkAt = 0, armed = null, run3 = 0, longest = 0, prev = null, floorAtLongest = null, atLongest = null;
  for (const [x, bid] of t.g) {
    const net = netAt(t, bid), dt = prev == null ? 0 : x - prev; prev = x;
    if (net > pk) { pk = net; pkAt = x; } if (pk >= 1.5 && armed == null) armed = x;
    if (armed == null) continue;
    const floor = Math.max(1.5, Math.round(pk * mode.keep(pk) * 100) / 100);
    if (net <= floor) { run3 += dt; if (run3 > longest) { longest = run3; floorAtLongest = floor; atLongest = x; } } else run3 = 0;
  }
  return { pk, pkAt, armed, longest, floor: floorAtLongest, at: atLongest };
}
// v324: per trade, the real exit against the replay of the bot's real rule, and why they differ.
function fidelity(T, opts = {}) {
  const out = ['PART 3: REPLAY FIDELITY (the real 70% rule replayed on each path, against what the bot really did)'];
  const rows = T.filter(t => t.g.length && !settled(t)).map(t => {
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
    for (const x of rows) { out.push(`  ${x.t.c.ts.slice(5, 16)} ${x.t.side.padEnd(4)} ${x.t.how.slice(0, 22).padEnd(22)} ${x.t.src.padEnd(5)} ${String(x.hold ?? '-').padStart(4)}s sell ${f2(x.t.exit)} last ${x.last ? x.last[1] : '-'} real ${$(x.t.pnl).padStart(7)}  replay ${x.r ? `${x.r.x}s ${x.r.bid}c ${$(x.r.net)}` : 'none'}  ${x.verdict}`);
      if (/early|did not fire/.test(x.verdict)) { const d = diag(x.t); out.push(`      barrier saw: armed at ${d.armed ?? '-'}s, peak ${$(d.pk)} at ${d.pkAt}s, longest time under the floor ${f2(d.longest)}s${d.floor != null ? ` (floor ${$(d.floor)} at ${d.at}s)` : ''}; needs 3.0s`); } }
  } else out.push('add --fidelity for the per-trade table');
  return out;
}
const f2 = x => (Number.isFinite(x) ? (Math.round(x * 10) / 10).toString() : '-');
function build(ledger, paths, books, opts = {}) {
  const T = prepare(ledger, paths, books, opts), out = [`WINNER GIVEBACK AND PROFIT-STEP REPLAY  (${T.length} Live trades with a recorded path)`];
  if (T.length) out.push(...giveback(T), ...replay(T, opts), ...fidelity(T, opts)); else out.push('no recorded paths yet');
  return out.join('\n');
}
module.exports = { vary, build, prepare, giveback, replay, fidelity, diag, settled, run, netAt, grid, flat, ladder };
if (require.main === module) {
  const x = process.argv.slice(2), val = k => { const i = x.indexOf(k); return i >= 0 ? x[i + 1] : null; };
  console.log(build(readJsonl(val('--ledger') || '/var/lib/spread-guard/trades-ledger.jsonl'), readJsonl(val('--paths') || '/var/lib/spread-guard/trade-paths.jsonl'), readJsonl(val('--book') || '/var/lib/spread-guard/book-paths.jsonl'), { all: x.includes('--all'), since: val('--since'), fidelity: x.includes('--fidelity') }));
}
