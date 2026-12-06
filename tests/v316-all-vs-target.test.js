const test = require('node:test'), assert = require('node:assert'), fs = require('node:fs'), os = require('node:os'), path = require('node:path'), cp = require('node:child_process');
const { build, prepare, crossings, gapSeries } = require('../scripts/all-vs-target');
const closed = (id, side, entry, pnl) => ({ type: 'closed', mode: 'live', ts: '2026-12-05T12:00:00.000Z', tradeId: id, side, entry, pnl });
// sample: [t, bid, net, coinbaseNow, kalshiNow, ask, xspread, allVsTarget]
const S = (t, bid, now, all) => [t, bid, 0, now, null, null, null, all];
const P = (id, rows) => ({ type: 'path', tradeId: id, path: rows });
test('gap series keeps only samples with an All vs target value', () => {
  assert.deepEqual(gapSeries([S(0, 60, 30, 20), [1, 60, 0, 30, null, null, null, null]]), [{ t: 0, all: 20, now: 30 }]);
});
test('entry buckets use the side of the contract; DOWN flips the sign', () => {
  const led = [closed('u', 'yes', 0.6, 2), closed('d', 'no', 0.6, -2)];
  const t = prepare(led, [P('u', [S(0, 60, 40, 40), S(10, 66, 40, 40)]), P('d', [S(0, 60, -10, -40), S(10, 55, -10, -40)])], []);
  assert.equal(t.find(x => x.side === 'UP').fav0, 40); assert.equal(t.find(x => x.side === 'DOWN').fav0, 40);
  const r = build(led, [P('u', [S(0, 60, 40, 40), S(10, 66, 40, 40)]), P('d', [S(0, 60, -10, -40), S(10, 55, -10, -40)])], [], { b: false });
  assert.match(r, /25 to 50 in favor\s+n  2/); assert.ok(!/COMPARE/.test(r));
});
test('crossings: up and down, direction-adjusted changes, cooldown and horizon', () => {
  const rows = []; // all crosses above 25 at t=10, back to or below at t=100; bid rises by 6c in the 30s after the up-cross
  for (let t = 0; t <= 140; t += 5) rows.push(S(t, t < 15 ? 60 : t < 40 ? 66 : t < 105 ? 66 : 58, 0, t >= 10 && t < 100 ? 30 : 20));
  rows.splice(3, 0, S(11, 60, 0, 20), S(12, 60, 0, 30)); // chatter inside the cooldown must not count twice
  const tr = prepare([closed('u', 'yes', 0.6, 1)], [P('u', rows.sort((a, z) => a[0] - z[0]))], [])[0];
  const ev = crossings([tr], 25);
  assert.equal(ev.filter(e => e.dir === 'up').length >= 1, true);
  const up = ev.find(e => e.dir === 'up'); assert.equal(up.d[30] > 0, true);
  const down = ev.filter(e => e.dir === 'down').pop(); assert.ok(down); assert.equal(down.d[30] < 0 || down.d[30] === undefined, true);
  const dTr = prepare([closed('d', 'no', 0.6, 1)], [P('d', rows)], [])[0];
  assert.equal(crossings([dTr], 25).find(e => e.dir === 'up').d[30] < 0, true, 'a rising bid is the wrong way for a DOWN contract');
});
test('report text and command line, including the single-test switches', () => {
  const d = fs.mkdtempSync(path.join(os.tmpdir(), 'av-')), l = path.join(d, 'l'), p = path.join(d, 'p'), b = path.join(d, 'b');
  fs.writeFileSync(l, JSON.stringify(closed('u', 'yes', 0.6, 1)) + '\n'); fs.writeFileSync(p, JSON.stringify(P('u', [S(0, 60, 40, 40), S(30, 70, 40, 40)])) + '\n'); fs.writeFileSync(b, '');
  const run = (s, extra) => cp.execFileSync(process.execPath, [path.join(__dirname, '../scripts/' + s), '--ledger', l, '--paths', p, '--book', b, ...extra], { encoding: 'utf8' });
  assert.match(run('all-vs-target.js', []), /TEST A[\s\S]*TEST B[\s\S]*COMPARE/);
  assert.ok(!/TEST B/.test(run('all-vs-target.js', ['--test-a']))); assert.ok(!/TEST A/.test(run('all-vs-target.js', ['--test-b'])));
  assert.match(run('full-report.js', []), /ALL VS TARGET TESTS/); assert.ok(!/ALL VS TARGET TESTS/.test(run('full-report.js', ['--no-alltests'])));
  assert.match(build([], [], []), /no recorded paths yet/);
});
