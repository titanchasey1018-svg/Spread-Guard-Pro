const test = require('node:test'), assert = require('node:assert'), fs = require('node:fs'), os = require('node:os'), path = require('node:path'), cp = require('node:child_process');
const S = require('../scripts/profit-step-replay');
let k = 0;
const C = (id, entry, exit, pnl, hold, how = 'contract profit trailing exit') => ({ type: 'closed', mode: 'live', ts: `2026-12-05T1${k++}:00:00.000Z`, tradeId: id, side: 'yes', count: 15, entry, exit, pnl, fees: 0.5, how, holdSeconds: hold });
const P = (id, bids) => ({ type: 'path', tradeId: id, path: bids.map(([t, b]) => [t, Math.round(b), 0, 30, null, null, null, 40]) });
const up = []; for (let t = 0; t <= 60; t++) up.push([t, t <= 20 ? 58 + t * 1.35 : 85 - (t - 20) * 0.55]); // peak 85c at 20 s, then a slow slide
const wob = []; for (let t = 0; t <= 40; t++) wob.push([t, t <= 20 ? 58 + t * 1.35 : (t >= 24 && t <= 25 ? 76 : t < 24 ? 85 : 85 + (t - 25) * 0.5)]); // 2 s dip under the floor, then new highs
const los = [[0, 58], [10, 50], [30, 40]];
const led = [C('w', 0.58, 0.55, 0.9, 60), C('r', 0.58, 0.90, 4.0, 40), C('l', 0.58, 0.40, -3.0, 30, 'spot-reversal exit')];
const paths = [P('w', up), P('r', wob), P('l', los)];
const num = (r, label) => Number(new RegExp(label + '\\s+result\\s+(-?)\\$([0-9.]+)').exec(r).slice(1).reduce((s, x, i) => i ? s * (s === '-' ? 1 : 1) : x, '') + 0) || 0;
test('giveback: peak, result and share kept for a winner', () => {
  const r = S.build(led, paths, []); assert.match(r, /winners 2 \(early\)/); assert.match(r, /contract profit trailing exit\s+2 winners/);
});
test('a higher floor keeps more of the peak on a slide, and a fixed lock only fires when the peak reaches it', () => {
  const T = S.prepare(led, paths, [], {}), w = T.find(t => t.c.tradeId === 'w');
  const at = keep => S.run(w, { keep: S.flat(keep) }).net;
  assert.ok(at(0.70) < at(0.80) && at(0.80) < at(0.90)); assert.ok(at(0.70) > 0.9, 'sells before the real slide result');
  assert.ok(S.run(w, { fixed: 3 }) && S.run(w, { fixed: 3 }).net >= 3); assert.equal(S.run(w, { fixed: 4 }), null, 'peak never reaches +$4');
});
test('a 2 second dip under the floor that recovers does not sell, a loser that never arms is unchanged', () => {
  const T = S.prepare(led, paths, [], {}), r = T.find(t => t.c.tradeId === 'r'), l = T.find(t => t.c.tradeId === 'l');
  assert.equal(S.run(r, { keep: S.flat(0.7) }), null, "a 2 s dip that recovers does not sell");
  assert.equal(S.run(l, { keep: S.flat(0.9) }), null);
});
test('trades the variant does not change keep their real result; report lines and CLI run', () => {
  const rep = S.build(led, paths, []); assert.match(rep, /trades that were sold by a rule: 3; actual result \$1\.90 \(2 wins\)/); assert.match(rep, /real rule replayed on them: .*this gap is the replay's own error/);
  assert.match(rep, /fixed lock: sell at \+\$5\s+result/); assert.match(S.build([], [], []), /no recorded paths yet/);
  const d = fs.mkdtempSync(path.join(os.tmpdir(), 'ps-')), l = path.join(d, 'l'), p = path.join(d, 'p'), b = path.join(d, 'b');
  fs.writeFileSync(l, led.map(x => JSON.stringify(x)).join('\n') + '\n'); fs.writeFileSync(p, paths.map(x => JSON.stringify(x)).join('\n') + '\n'); fs.writeFileSync(b, '');
  const out = cp.execFileSync(process.execPath, [path.join(__dirname, '../scripts/profit-step-replay.js'), '--ledger', l, '--paths', p, '--book', b], { encoding: 'utf8' });
  assert.match(out, /PART 2: PROFIT FLOOR REPLAY/);
});
test('v324 fidelity: verdicts per trade, summary lines, and the per-trade table only with the flag', () => {
  const rep = S.build(led, paths, []); assert.match(rep, /PART 3: REPLAY FIDELITY/); assert.match(rep, /add --fidelity for the per-trade table/);
  assert.match(rep, /bid at the real exit time against the real sell price: median gap/); assert.match(rep, /entry-fee estimate is/);
  const full = S.build(led, paths, [], { fidelity: true }); assert.match(full, /per trade \(date, side/); assert.match(full, /spot-reversal exit.*replay none.*neither fired \(ok\)/);
  const lines = S.fidelity(S.prepare(led, paths, [], {}), {}).join('\n'); assert.match(lines, /replay fired (\d+) s early|real profit exit, replay did not fire|same \(within 3 s\)|replay fired after the real exit/);
});

test('v325: held-to-expiry trades are set aside, variants are compared with the real-rule replay, mismatches get a barrier diagnostic', () => {
  const E = { ...C('e', 0.58, 1.0, 6.0, null, 'won'), holdSeconds: null };
  const L2 = [...led, E], P2 = [...paths, P('e', up)];
  const rep = S.build(L2, P2, []);
  assert.match(rep, /trades that were sold by a rule: 3; actual result \$1\.90 \(2 wins\)/, 'the settled trade is not in the main result');
  assert.match(rep, /HELD TO EXPIRY \(set aside, the bot sold none of these\): 1 trades, real result \$6\.00/);
  assert.match(rep, /keep 90% of the peak\s+would have sold early on 1\/1/); assert.match(rep, /fixed lock: sell at \+\$5\s+would have sold early on 0\/1/);
  assert.match(rep, /each row: result, and the change against the real-rule replay/);
  const T = S.prepare(L2, P2, [], {}); assert.equal(S.settled(T.find(t => t.c.tradeId === 'e')), true); assert.equal(S.settled(T.find(t => t.c.tradeId === 'w')), false);
  const d = S.diag(T.find(t => t.c.tradeId === 'w')); assert.ok(d.armed != null && d.pk > 3 && d.longest >= 3, 'the slide stays under the floor long enough');
  const full = S.build(L2, P2, [], { fidelity: true }); assert.match(full, /barrier saw: armed at/);
});

test('v326: a variant that does not sell before the real-rule replay changes nothing (+$0.00, fired 0, better 0, worse 0)', () => {
  const rep = S.build(led, paths, []);
  const row = rep.split('\n').find(l => /fixed lock: sell at \+\$5/.test(l) && /result/.test(l) && /fired/.test(l));
  assert.match(row, /fired 0; better 0 \(\+\$0\.00\), worse 0 \(-\$0\.00\), winners cut 0/);
  assert.match(row, /\(\+\$0\.00\)/);
  assert.equal(typeof S.vary, 'function');
});
