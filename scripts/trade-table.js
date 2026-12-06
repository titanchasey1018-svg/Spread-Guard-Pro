#!/usr/bin/env node
'use strict';
// v330. Read-only. Usage: node scripts/trade-table.js [--since ISO] [--all] [--ledger F] [--paths F] [--book F] [--summary]  > /tmp/trade-table.csv
// One CSV row per Live trade, joining the ledger, the recorded price path and the replay of the real +$1.50 trailing barrier, so any two things can be compared
// in one place (a spreadsheet, or another script). Blank means not recorded or not applicable; nothing is guessed. Nothing here changes a bot rule or writes a file.
const MT = require('./move-timing');
const PS = require('./profit-step-replay');
const { readJsonl, EXCLUDED } = MT;
const COLS = ['close_utc', 'entry_utc', 'et_date', 'et_weekday', 'et_hour', 'utc_weekday', 'trade_id', 'side', 'contracts', 'entry_c', 'exit_c', 'pnl', 'fees', 'win', 'how',
  'hold_s', 'held_to_expiry', 'path_src', 'path_samples', 'entry_spot_gap_for_side', 'best_move_c', 'best_move_at_s', 'worst_move_c', 'worst_move_at_s',
  'first_minus5c_s', 'first_minus10c_s', 'first_plus5c_s', 'first_plus10c_s', 'peak_net', 'replay70_fired', 'replay70_exit_s', 'replay70_net'];
const DAYS = ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'];
function etParts(ms) { // America/New_York date, weekday and hour; blank if this Node build has no time zone data
  try {
    const p = Object.fromEntries(new Intl.DateTimeFormat('en-US', { timeZone: 'America/New_York', year: 'numeric', month: '2-digit', day: '2-digit', weekday: 'short', hour: '2-digit', hourCycle: 'h23' }).formatToParts(new Date(ms)).map(x => [x.type, x.value]));
    return { date: `${p.year}-${p.month}-${p.day}`, wd: p.weekday, hr: Number(p.hour) };
  } catch { return null; }
}
const r2 = x => (Number.isFinite(x) ? Math.round(x * 100) / 100 : '');
const r1 = x => (Number.isFinite(x) ? Math.round(x * 10) / 10 : '');
function rows(ledger, paths, books, opts = {}) {
  let closed = ledger.filter(r => r.mode === 'live' && r.type === 'closed' && (opts.all || !EXCLUDED.includes(r.ts)));
  if (opts.since) closed = closed.filter(r => Date.parse(r.ts) >= Date.parse(opts.since));
  const P = new Map(PS.prepare(ledger, paths, books, opts).map(t => [t.c.tradeId, t]));
  return closed.map(c => {
    const t = P.get(c.tradeId), end = Date.parse(c.ts), h = Number(c.holdSeconds), hasHold = Number.isFinite(h) && h > 0, et = Number.isFinite(end) ? etParts(end) : null;
    const pnl = Number(c.pnl), rep = t && t.g.length ? PS.run(t, { keep: PS.flat(0.70) }) : null, a = t && t.a;
    const peak = t && t.g.length ? Math.max(...t.g.map(([, b]) => PS.netAt(t, b))) : null;
    const f = a ? a.first : {};
    return {
      close_utc: c.ts, entry_utc: hasHold && Number.isFinite(end) ? new Date(end - h * 1000).toISOString() : '', et_date: et ? et.date : '', et_weekday: et ? et.wd : '', et_hour: et ? et.hr : '',
      utc_weekday: Number.isFinite(end) ? DAYS[new Date(end).getUTCDay()] : '', trade_id: c.tradeId, side: c.side === 'yes' ? 'UP' : c.side === 'no' ? 'DOWN' : '', contracts: c.count ?? '',
      entry_c: r1(Number(c.entry) * 100), exit_c: r1(Number(c.exit) * 100), pnl: r2(pnl), fees: r2(Number(c.fees)), win: Number.isFinite(pnl) ? (pnl > 0.005 ? 1 : 0) : '', how: c.how || '',
      hold_s: hasHold ? h : '', held_to_expiry: hasHold ? 0 : 1, path_src: t ? t.src : '', path_samples: a ? a.n : '', entry_spot_gap_for_side: a && a.favGap != null ? r1(a.favGap) : '',
      best_move_c: a ? r1(a.mfe) : '', best_move_at_s: a ? r1(a.tMfe) : '', worst_move_c: a ? r1(a.mae) : '', worst_move_at_s: a ? r1(a.tMae) : '',
      first_minus5c_s: f['-5'] != null ? r1(f['-5']) : '', first_minus10c_s: f['-10'] != null ? r1(f['-10']) : '', first_plus5c_s: f['+5'] != null ? r1(f['+5']) : '', first_plus10c_s: f['+10'] != null ? r1(f['+10']) : '',
      peak_net: peak != null ? r2(peak) : '', replay70_fired: t && t.g.length ? (rep ? 1 : 0) : '', replay70_exit_s: rep ? r1(rep.x) : '', replay70_net: rep ? r2(rep.net) : ''
    };
  });
}
const esc = v => { const s = String(v ?? ''); return /[",\n]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s; };
function csv(R) { return [COLS.join(','), ...R.map(r => COLS.map(k => esc(r[k])).join(','))].join('\n'); }
function summary(R) {
  const w = R.filter(r => r.win === 1).length, p = R.filter(r => r.path_src).length, e = R.filter(r => r.held_to_expiry === 1).length, tz = R.filter(r => r.et_date).length;
  return `trade table: ${R.length} Live trades (${w} wins), ${p} with a recorded path, ${e} held to expiry (no hold time), ${tz} with a New York time; ${COLS.length} columns, blank = not recorded`;
}
module.exports = { rows, csv, summary, COLS };
if (require.main === module) {
  const x = process.argv.slice(2), val = k => { const i = x.indexOf(k); return i >= 0 ? x[i + 1] : null; };
  const R = rows(readJsonl(val('--ledger') || '/var/lib/spread-guard/trades-ledger.jsonl'), readJsonl(val('--paths') || '/var/lib/spread-guard/trade-paths.jsonl'), readJsonl(val('--book') || '/var/lib/spread-guard/book-paths.jsonl'), { all: x.includes('--all'), since: val('--since') });
  console.log(x.includes('--summary') ? summary(R) : csv(R));
}
