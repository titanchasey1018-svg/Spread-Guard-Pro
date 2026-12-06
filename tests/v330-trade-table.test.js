'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs'), os = require('node:os'), path = require('node:path'), cp = require('node:child_process');
const T = require('../scripts/trade-table');
let k = 0;
const C = (id, pnl, hold, how = 'contract profit trailing exit', side = 'yes') => ({ type: 'closed', mode: 'live', ts: `2026-12-07T1${k++}:00:00.000Z`, tradeId: id, side, count: 15, entry: 0.58, exit: 0.8, pnl, fees: 0.5, how, holdSeconds: hold });
const P = (id, bids) => ({ type: 'path', tradeId: id, path: bids.map(([t, b]) => [t, Math.round(b), 0, 30, null, null, null, 40]) });
const up = []; for (let t = 0; t <= 60; t++) up.push([t, t <= 20 ? 58 + t * 1.35 : 85 - (t - 20) * 0.55]);
const led = [C('w', 1.2, 60), C('x', 6, null, 'won'), C('n', -3, 30, 'spot-reversal exit', 'no')];
const paths = [P('w', up)];
test('v330: one row per Live trade; trades without a path or hold time stay in with blanks', () => {
  const R = T.rows(led, paths, []); assert.equal(R.length, 3);
  const w = R.find(r => r.trade_id === 'w'), x = R.find(r => r.trade_id === 'x'), n = R.find(r => r.trade_id === 'n');
  assert.equal(w.side, 'UP'); assert.equal(w.win, 1); assert.equal(w.held_to_expiry, 0); assert.equal(w.path_src, 'shown'); assert.ok(w.peak_net > 3); assert.equal(w.replay70_fired, 1); assert.ok(w.replay70_exit_s > 20);
  assert.equal(x.held_to_expiry, 1); assert.equal(x.hold_s, ''); assert.equal(x.entry_utc, ''); assert.equal(x.path_src, ''); assert.equal(x.peak_net, ''); assert.equal(x.replay70_fired, '');
  assert.equal(n.side, 'DOWN'); assert.equal(n.win, 0);
});
test('v330: times: entry is close minus hold, weekday columns fill in', () => {
  const w = T.rows(led, paths, []).find(r => r.trade_id === 'w'); assert.equal(w.entry_utc, new Date(Date.parse(w.close_utc) - 60000).toISOString());
  assert.equal(w.utc_weekday, 'Mon'); if (w.et_date) { assert.match(w.et_date, /^2026-12-0[67]$/); assert.ok(Number.isInteger(w.et_hour)); }
});
test('v330: CSV has a header, one line per trade, quotes awkward text, and the CLI is read-only', () => {
  const R = T.rows([C('q', 1, 10, 'a, "b" exit')], [], []), out = T.csv(R).split('\n'); assert.equal(out.length, 2); assert.equal(out[0].split(',').length, T.COLS.length); assert.match(out[1], /"a, ""b"" exit"/);
  assert.match(T.summary(T.rows(led, paths, [])), /3 Live trades \(2 wins\), 1 with a recorded path, 1 held to expiry/);
  const d = fs.mkdtempSync(path.join(os.tmpdir(), 'tt-')), l = path.join(d, 'l'), p = path.join(d, 'p'), b = path.join(d, 'b');
  fs.writeFileSync(l, led.map(x => JSON.stringify(x)).join('\n') + '\n'); fs.writeFileSync(p, paths.map(x => JSON.stringify(x)).join('\n') + '\n'); fs.writeFileSync(b, '');
  const run = a => cp.execFileSync(process.execPath, [path.join(__dirname, '../scripts/trade-table.js'), '--ledger', l, '--paths', p, '--book', b, ...a], { encoding: 'utf8' });
  assert.equal(run([]).trim().split('\n').length, 4); assert.match(run(['--summary']), /^trade table: 3 Live trades/);
  assert.deepEqual(fs.readdirSync(d).sort(), ['b', 'l', 'p']);
});
