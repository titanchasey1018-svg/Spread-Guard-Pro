const test = require('node:test'), assert = require('node:assert'), fs = require('node:fs'), os = require('node:os'), path = require('node:path'), cp = require('node:child_process');
const { build, analyse } = require('../scripts/move-timing');
const closed = (id, side, entry, pnl) => ({ type: 'closed', mode: 'live', ts: '2026-12-05T12:00:00.000Z', tradeId: id, side, entry, pnl });
const P = (id, rows) => ({ type: 'path', tradeId: id, path: rows });
test('moves, first times and the first 4c dip from a peak', () => {
  const c = closed('a', 'yes', 0.60, 1.5);
  const p = P('a', [[0, 60, 0, 40], [10, 66, 0, 40], [25, 71, 0, 40], [40, 95, 0, 40], [50, 93, 0, 40], [60, 90, 0, 40]]);
  const a = analyse(c, [p], []);
  assert.equal(a.mfe, 35); assert.equal(a.tMfe, 40); assert.equal(a.first['+5'], 10); assert.equal(a.first['+10'], 25); assert.equal(a.first['-5'], undefined);
  assert.deepEqual({ t: a.dip.t, peak: a.dip.peak, bid: a.dip.bid }, { t: 60, peak: 95, bid: 90 });
  assert.equal(a.favGap, 40); assert.equal(a.side, 'UP');
});
test('DOWN trades flip the spot gap; a single wobble under 4c is not a dip; real bids win over shown', () => {
  const c = closed('b', 'no', 0.60, -2);
  const p = P('b', [[0, 60, 0, 120], [20, 55, 0, 120], [30, 52, 0, 120]]);
  const a = analyse(c, [p], []);
  assert.equal(a.favGap, -120); assert.equal(a.first['-5'], 20); assert.equal(a.dip, null);
  const bk = [0, 5, 10, 15, 20].map((t, i) => ({ type: 'bookpath', tradeId: 'b', t, realBid: 60 + i }));
  const r = analyse(c, [p], bk); assert.equal(r.src, 'real'); assert.equal(r.mfe, 4);
});
test('report text, small-sample warning, and a trade with no path is skipped', () => {
  const led = [closed('a', 'yes', 0.60, 1.5), closed('z', 'no', 0.6, -1)];
  const r = build(led, [P('a', [[0, 60, 0, 40], [30, 70, 0, 40]])], []);
  assert.match(r, /1 of 2 trades have a recorded path/); assert.match(r, /UP: 1 trades\s+\(n under 15: early\)/); assert.match(r, /reached \+10c: 1\/1/);
  assert.match(build([], [], []), /no recorded paths yet/);
});
test('runs from the command line and through the full report', () => {
  const d = fs.mkdtempSync(path.join(os.tmpdir(), 'mt-')), l = path.join(d, 'l'), p = path.join(d, 'p'), b = path.join(d, 'b');
  fs.writeFileSync(l, JSON.stringify(closed('a', 'yes', 0.6, 1)) + '\n'); fs.writeFileSync(p, JSON.stringify(P('a', [[0, 60, 0, 10], [20, 68, 0, 10]])) + '\n'); fs.writeFileSync(b, '');
  const run = (s, extra) => cp.execFileSync(process.execPath, [path.join(__dirname, '../scripts/' + s), '--ledger', l, '--paths', p, '--book', b, ...extra], { encoding: 'utf8' });
  assert.match(run('move-timing.js', []), /MOVE TIMING/);
  assert.match(run('full-report.js', []), /MOVE TIMING/); assert.ok(!/MOVE TIMING/.test(run('full-report.js', ['--no-moves'])));
});
