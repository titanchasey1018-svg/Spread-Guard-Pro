'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs'), os = require('node:os'), path = require('node:path'), cp = require('node:child_process');
const M = require('../scripts/macro-window-report');
const R = (ts, pnl, hold, how = 'contract profit trailing exit') => ({ type: 'closed', mode: 'live', ts, tradeId: ts, side: 'yes', pnl, holdSeconds: hold, how });
const led = [R('2026-12-07T13:40:00.000Z', 1.5, 120), R('2026-12-07T15:00:00.000Z', -3, 60, 'spot-reversal exit'), R('2026-12-07T13:27:00.000Z', -2, 300, 'spot-reversal exit'), R('2026-12-07T18:00:00.000Z', 6, null, 'won')];
const cal = '2026-12-07T13:30:00Z,Test release';
test('v329: no calendar means no release windows are assumed', () => {
  const r = M.build(led, ''); assert.match(r, /no calendar given/); assert.match(r, /trades by day of the week/); assert.doesNotMatch(r, /in a release window/);
});
test('v329: overlap with the window, outside, and held-to-expiry trades are separated', () => {
  const r = M.build(led, cal);
  assert.match(r, /in a release window\s+2 trades,\s+1 wins, result\s+-\$0\.50/); assert.match(r, /outside every release window\s+1 trades,\s+0 wins, result\s+-\$3\.00/);
  assert.match(r, /start not recorded \(held to expiry\)\s+1 trades.*\(not classified\)/); assert.match(r, /fewer than 15 trades/);
  const r2 = M.build(led, cal, { before: 0, after: 10 }); assert.match(r2, /in a release window\s+1 trades,\s+1 wins/);
  const r3 = M.build(led, cal, { before: 0, after: 1 }); assert.match(r3, /in a release window\s+0 trades/);
});
test('v329: calendar rows without a UTC time are skipped, not guessed', () => {
  const c = M.parseCalendar('2026-12-07T08:30:00,no zone\n2026-12-07T13:30:00Z,ok\n# note\nnot a time,x');
  assert.equal(c.events.length, 1); assert.equal(c.bad.length, 2);
  assert.equal(M.parseCalendar('[{"time":"2026-12-07T13:30:00Z","label":"a"},{"time":"soon"}]').events.length, 1);
});
test('v329: the CLI runs read-only on a ledger and a calendar file', () => {
  const d = fs.mkdtempSync(path.join(os.tmpdir(), 'mw-')), l = path.join(d, 'l'), c = path.join(d, 'c');
  fs.writeFileSync(l, led.map(x => JSON.stringify(x)).join('\n') + '\n'); fs.writeFileSync(c, cal + '\n');
  const out = cp.execFileSync(process.execPath, [path.join(__dirname, '../scripts/macro-window-report.js'), '--ledger', l, '--calendar', c], { encoding: 'utf8' });
  assert.match(out, /MACRO WINDOW REPORT/); assert.match(out, /in a release window/);
  assert.match(cp.execFileSync(process.execPath, [path.join(__dirname, '../scripts/macro-window-report.js'), '--ledger', l], { encoding: 'utf8' }), /no calendar given/);
});
