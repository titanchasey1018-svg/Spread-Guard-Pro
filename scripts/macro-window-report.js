#!/usr/bin/env node
'use strict';
// v329. Read-only. Usage: node scripts/macro-window-report.js --calendar FILE [--before 5] [--after 30] [--since ISO] [--all] [--ledger F]
// Compares Live trades that overlapped a scheduled US data release window with the rest. This script contains NO release dates:
// you supply them in a calendar file (JSON [{"time":"ISO UTC","label":"..."}] or lines "ISO UTC,label"), copied from the official release schedule.
// Without a calendar it reports only what the ledger covers (days of the week) and makes no claim about releases. Nothing here changes a bot rule.
const MT = require('./move-timing');
const { readJsonl, EXCLUDED } = MT;
const $ = x => (x < 0 ? '-$' : '$') + Math.abs(x).toFixed(2);
const DAYS = ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'];
function parseCalendar(text) {
  const out = [], bad = [], t = String(text || '').trim();
  if (!t) return { events: out, bad };
  let rows;
  if (t[0] === '[') { try { rows = JSON.parse(t); } catch { return { events: out, bad: ['the calendar file is not valid JSON'] }; } }
  else rows = t.split(/\r?\n/).filter(l => l.trim() && !l.trim().startsWith('#')).map(l => { const i = l.indexOf(','); return { time: (i < 0 ? l : l.slice(0, i)).trim(), label: i < 0 ? '' : l.slice(i + 1).trim() }; });
  for (const r of rows) { const ms = Date.parse(r && r.time); if (/Z$|[+-]\d\d:?\d\d$/.test(String(r && r.time)) && Number.isFinite(ms)) out.push({ ms, label: r.label || 'release' }); else bad.push(String(r && r.time)); }
  return { events: out.sort((a, b) => a.ms - b.ms), bad };
}
// A trade's span is entry (close time minus hold) to close. Trades with no hold time were held to expiry: the start is not recorded, so they are not classified.
function spans(ledger, opts = {}) {
  const closed = ledger.filter(r => r.mode === 'live' && r.type === 'closed' && (opts.all || !EXCLUDED.includes(r.ts)) && (!opts.since || r.ts >= opts.since));
  return closed.map(r => { const end = Date.parse(r.ts), h = Number(r.holdSeconds); return { r, end, start: Number.isFinite(h) && h > 0 ? end - h * 1000 : null, pnl: Number(r.pnl) || 0 }; });
}
function classify(S, events, beforeMin, afterMin) {
  const inW = [], out = [], unk = [];
  for (const s of S) {
    if (s.start == null) { unk.push(s); continue; }
    const ev = events.find(e => s.start <= e.ms + afterMin * 60000 && s.end >= e.ms - beforeMin * 60000);
    if (ev) inW.push({ ...s, ev }); else out.push(s);
  }
  return { inW, out, unk };
}
const sum = a => a.reduce((x, s) => x + s.pnl, 0), wins = a => a.filter(s => s.pnl > 0).length;
const line = (name, a) => `  ${name.padEnd(34)} ${String(a.length).padStart(3)} trades, ${String(wins(a)).padStart(2)} wins, result ${$(sum(a)).padStart(8)}, per trade ${a.length ? $(sum(a) / a.length) : '-'}`;
function build(ledger, calendarText, opts = {}) {
  const S = spans(ledger, opts), out = ['MACRO WINDOW REPORT  (' + S.length + ' Live trades)'];
  if (!S.length) return [...out, 'no Live trades in the ledger yet'].join('\n');
  const days = new Map(); for (const s of S) { const d = DAYS[new Date(s.end).getUTCDay()]; days.set(d, (days.get(d) || 0) + 1); }
  const first = new Date(Math.min(...S.map(s => s.end))).toISOString(), last = new Date(Math.max(...S.map(s => s.end))).toISOString();
  out.push(`ledger coverage: ${first.slice(0, 16)}Z to ${last.slice(0, 16)}Z; trades by day of the week (UTC): ${DAYS.map(d => `${d} ${days.get(d) || 0}`).join(', ')}`);
  const { events, bad } = parseCalendar(calendarText);
  if (!calendarText) { out.push('no calendar given (--calendar FILE): no release windows are assumed. Put the official release times in a file, one per line: ISO time with Z, a comma, a label.'); return out.join('\n'); }
  if (bad.length) out.push(`skipped ${bad.length} calendar row(s) with no valid UTC time: ${bad.slice(0, 3).join(' | ')}`);
  const before = Number.isFinite(opts.before) ? opts.before : 5, after = Number.isFinite(opts.after) ? opts.after : 30;
  if (!events.length) { out.push('the calendar has no usable events'); return out.join('\n'); }
  const first_ = Math.min(...S.map(s => s.start ?? s.end)), last_ = Math.max(...S.map(s => s.end));
  const covered = events.filter(e => e.ms + after * 60000 >= first_ && e.ms - before * 60000 <= last_);
  out.push(`window: ${before} min before to ${after} min after each release; ${events.length} releases in the calendar, ${covered.length} inside the ledger's dates`);
  const c = classify(S, events, before, after);
  out.push(line('in a release window', c.inW), line('outside every release window', c.out));
  if (c.unk.length) out.push(line('start not recorded (held to expiry)', c.unk) + '  (not classified)');
  const by = new Map(); for (const s of c.inW) (by.get(s.ev.label) || by.set(s.ev.label, []).get(s.ev.label)).push(s);
  for (const [k, a] of by) out.push(line('  ' + k, a));
  for (const s of c.inW) out.push(`    ${s.r.ts.slice(5, 16)} ${String(s.r.side || '').padEnd(4)} ${String(s.r.how || '').slice(0, 24).padEnd(24)} ${$(s.pnl).padStart(7)}  near ${s.ev.label} ${new Date(s.ev.ms).toISOString().slice(5, 16)}Z`);
  out.push(c.inW.length < 15 || c.out.length < 15 ? `fewer than 15 trades in a group (${c.inW.length} in windows, ${c.out.length} outside): early, a lead and not a rule` : 'check on a later batch before using this');
  return out.join('\n');
}
module.exports = { build, parseCalendar, spans, classify };
if (require.main === module) {
  const x = process.argv.slice(2), val = k => { const i = x.indexOf(k); return i >= 0 ? x[i + 1] : null; };
  const cal = val('--calendar'); let text = '';
  if (cal) { try { text = require('fs').readFileSync(cal, 'utf8'); } catch (e) { console.log(`cannot read the calendar file: ${e.code || e.message}`); process.exit(0); } }
  console.log(build(readJsonl(val('--ledger') || '/var/lib/spread-guard/trades-ledger.jsonl'), text, { all: x.includes('--all'), since: val('--since'), before: val('--before') != null ? Number(val('--before')) : undefined, after: val('--after') != null ? Number(val('--after')) : undefined }));
}
