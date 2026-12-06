const test = require('node:test'), assert = require('node:assert'), fs = require('node:fs'), os = require('node:os'), path = require('node:path'), cp = require('node:child_process');
const { build, prepare } = require('../scripts/loss-anatomy');
let k = 0;
const C = (id, side, entry, exit, pnl, how = 'spot-reversal exit', hold = 60) => ({ type: 'closed', mode: 'live', ts: `2026-12-05T1${k++}:00:00.000Z`, tradeId: id, side, count: 10, entry, exit, pnl, fees: 0.2, how, holdSeconds: hold });
const P = (id, bids) => ({ type: 'path', tradeId: id, path: bids.map(([t, b]) => [t, b, 0, 30, null, null, null, 40]) });
const led = [C('w', 'yes', 0.60, 0.72, 1.0, 'contract profit trailing exit'), C('l', 'yes', 0.60, 0.30, -3.2), C('d', 'yes', 0.60, 0.70, 0.8, 'contract profit trailing exit')];
const paths = [
  P('w', [[0, 60], [10, 66], [30, 72]]),              // never dips: a stop never fires
  P('l', [[0, 60], [10, 52], [20, 45], [40, 30]]),    // falls 30c: stop at 10c sells at 45... first bid at or below 50 is 45
  P('d', [[0, 60], [10, 49], [20, 58], [40, 70]]),    // dips 11c then recovers to win: a 10c stop would hurt
];
test('replay: a stop sells the first recorded bid at or below the limit and keeps actual fees', () => {
  const r = build(led, paths, []);
  assert.match(r, /actual result on these 3 trades: -\$1\.40 \(2 wins\)/);
  // stop 10: l sells at 45 => (45-60)*10/100 - 0.2 = -1.70 (vs -3.2: helped 1.50); d sells at 49 => -1.10-0.2 = -1.30 (vs 0.8: hurt 2.10)
  assert.match(r, /stop 10c: stops fire on 2\/3; replay result -\$2\.00 \(-\$0\.60 against actual\); helped 1 \(saved \$1\.50\), hurt 1 \(cost \$2\.10\), of which 1 were real winners/);
  assert.match(r, /stop 15c: stops fire on 1\/3/);
});
test('anatomy: winners and losers split, share of the loss after -10c', () => {
  const r = build(led, paths, []);
  assert.match(r, /winners: 2 \(early\)/); assert.match(r, /losers: 1 \(early\)/);
  assert.match(r, /ever -10c: 1\/2 \(50%\)/); assert.match(r, /ever -10c: 1\/1 \(100%\)/);
  assert.match(r, /67% of the final loss came after the first -10c/);
  assert.match(r, /early, a lead and not a rule/);
});
test('stop sizes are configurable, empty input is handled, and the command line and full report run it', () => {
  assert.match(build(led, paths, [], { stops: [5] }), /stop  5c/); assert.match(build([], [], []), /no recorded paths yet/);
  const d = fs.mkdtempSync(path.join(os.tmpdir(), 'la-')), l = path.join(d, 'l'), p = path.join(d, 'p'), b = path.join(d, 'b');
  fs.writeFileSync(l, led.map(x => JSON.stringify(x)).join('\n') + '\n'); fs.writeFileSync(p, paths.map(x => JSON.stringify(x)).join('\n') + '\n'); fs.writeFileSync(b, '');
  const run = (s, extra) => cp.execFileSync(process.execPath, [path.join(__dirname, '../scripts/' + s), '--ledger', l, '--paths', p, '--book', b, ...extra], { encoding: 'utf8' });
  assert.match(run('loss-anatomy.js', ['--stops', '7,9']), /stop  7c[\s\S]*stop  9c/);
  assert.match(run('full-report.js', []), /LOSS ANATOMY/); assert.ok(!/LOSS ANATOMY/.test(run('full-report.js', ['--no-anatomy'])));
});
