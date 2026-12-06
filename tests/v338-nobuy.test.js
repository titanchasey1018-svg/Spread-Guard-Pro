const test = require('node:test'), assert = require('node:assert'), fs = require('node:fs');
const MR = require('../market-recorder'), NB = require('../scripts/nobuy-report');
function rig(extra = {}, running = true) {
  const out = { thin: [], recs: [], sums: [] }; let clock = 1_000_000;
  const b = { market: { ticker: 'M1', openTime: 1_000_000, closeTime: 1_900_000, strike: 100 }, quote: { ticker: 'M1', ts: clock }, settings: { mode: 'live' }, open: null, running, armedLive: true, phase: 'WATCHING' };
  const r = MR.start({ bots: () => ({ a: b }), sampleOf: () => ({ spot: 100, nowGap: 1, kalshiGap: 2, upBid: 50, upAsk: 52, downBid: 47, downAsk: 49 }), write: x => out.recs.push(x), writeSummary: x => out.sums.push(x), writeNoBuy: x => out.thin.push(x),
    now: () => clock, setIntervalFn: () => ({ unref() {} }), defer: fn => fn(), ...extra });
  const adv = ms => { clock += ms; b.quote.ts = clock; };
  return { out, b, r, adv };
}
const end = (b, r) => { b.market = { ticker: 'M2', openTime: 1, closeTime: 2 }; b.quote.ticker = 'M2'; r.tick(); };
test('no buy while running: thin copy about every 5 s with facts only', () => {
  const { out, b, r, adv } = rig(); for (let i = 0; i < 21; i++) { r.tick(); adv(1000); } end(b, r);
  assert.equal(out.thin.length, 1); const x = out.thin[0]; assert.equal(x.type, 'nobuyrec'); assert.equal(x.rows.length, 5); assert.equal(x.running, true); assert.equal(x.armed, true); assert.equal(x.phase, 'WATCHING');
  assert.equal(Object.keys(x).includes('reason'), false); assert.equal(out.recs.length, 0);
});
test('not saved when bot never ran, when a buy happened, or when the file is full; write errors swallowed', () => {
  let g = rig({}, false); for (let i = 0; i < 4; i++) { g.r.tick(); g.adv(1000); } end(g.b, g.r); assert.equal(g.out.thin.length, 0);
  g = rig(); g.r.tick(); g.adv(1000); g.b.open = { ticker: 'M1', side: 'yes', tradeId: 'T', startedAt: 1_001_000 }; g.r.tick(); end(g.b, g.r); assert.equal(g.out.thin.length, 0); assert.equal(g.out.recs.length, 1);
  g = rig({ noBuyRoom: () => false }); g.r.tick(); end(g.b, g.r); assert.equal(g.out.thin.length, 0); assert.equal(g.out.sums.length, 1);
  g = rig({ writeNoBuy: () => { throw new Error('disk'); } }); g.r.tick(); end(g.b, g.r); assert.equal(g.out.sums.length, 1);
});
test('report: outcome only when seen to the end, ceiling count, nothing guessed', () => {
  const rows = [[0, 1, 1, 1, 50, 60, 40, 50], [100, 1, 1, 1, 55, 65, 40, 50], [880, 1, 1, 8, 97, 99, 2, 3]];
  const unclear = [[0, 1, 1, 1, 50, 60, 40, 50], [300, 1, 1, 1, 90, 92, 8, 10]];
  const t = NB.build([{ type: 'nobuyrec', ts: 'a', rows }, { type: 'nobuyrec', ts: 'b', rows: unclear }]);
  assert.match(t, /outcome clear in 1 of 2/); assert.match(t, /offered at or under 69c at some sampled moment: 1 of 1/); assert.match(t, /UP won 1, DOWN won 0/);
  assert.match(NB.build([]), /nothing recorded yet/); assert.equal(NB.outcome([[880, 1, 1, 8, 50, 52, 50, 52]]), null);
});
test('server wiring and size cap', () => {
  const s = fs.readFileSync(__dirname + '/../server.js', 'utf8'); assert.match(s, /writeNoBuy: r => appendNoBuy\(r\)/); assert.match(s, /NOBUY_MAX_BYTES/);
});
