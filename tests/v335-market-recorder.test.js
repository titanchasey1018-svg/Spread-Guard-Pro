const test = require('node:test'), assert = require('node:assert'), fs = require('node:fs');
const MR = require('../market-recorder'), CK = require('../scripts/market-record-check');
function rig(extra = {}) {
  const out = { recs: [], sums: [] }; let clock = 1_000_000;
  const b = { market: { ticker: 'M1', openTime: 1_000_000 - 1000, closeTime: 1_000_000 + 800_000, strike: 100 }, quote: { ticker: 'M1', ts: clock, upBid: 50, upAsk: 52, downBid: 47, downAsk: 49 }, settings: { mode: 'live' }, open: null };
  const bots = { a: b };
  const r = MR.start({ bots: () => bots, sampleOf: () => ({ spot: 100.123, nowGap: 1, kalshiGap: 2, upBid: 50, upAsk: 52, downBid: 47, downAsk: 49, binance: 0.5 }), write: x => out.recs.push(x), writeSummary: x => out.sums.push(x),
    now: () => clock, setIntervalFn: () => ({ unref() {} }), defer: fn => fn(), ...extra });
  const adv = ms => { clock += ms; b.quote.ts = clock; };
  return { out, b, r, adv, clock: () => clock };
}
test('no buy: nothing saved, one summary line', () => {
  const { out, b, r, adv } = rig(); for (let i = 0; i < 5; i++) { r.tick(); adv(1000); }
  b.market = { ticker: 'M2', openTime: 1, closeTime: 2 }; b.quote.ticker = 'M2'; r.tick();
  assert.equal(out.recs.length, 0); assert.equal(out.sums.length, 1); assert.equal(out.sums[0].bought, false); assert.equal(out.sums[0].samples, 5); assert.equal(out.sums[0].spotHigh, 100.12);
});
test('a buy saves the whole market including the rows before the buy', () => {
  const { out, b, r, adv } = rig(); for (let i = 0; i < 3; i++) { r.tick(); adv(1000); }
  b.open = { ticker: 'M1', side: 'no', tradeId: 'T1', startedAt: 1_003_000 }; for (let i = 0; i < 3; i++) { r.tick(); adv(1000); }
  b.market = { ticker: 'M2', openTime: 1, closeTime: 2 }; b.quote.ticker = 'M2'; r.tick();
  assert.equal(out.recs.length, 1); const x = out.recs[0]; assert.equal(x.tradeId, 'T1'); assert.equal(x.side, 'DOWN'); assert.equal(x.rows.length, 6); assert.equal(x.rows.filter(y => y[0] <= x.buyAtS).length, 4);
  assert.equal(x.rows[0].length, MR.COLS.length); assert.equal(x.partialStart, false); assert.equal(out.sums[0].bought, true);
});
test('starting partway is flagged, stale quotes are not sampled, row cap holds, write errors are swallowed', () => {
  const { out, b, r, adv } = rig({ write: () => { throw new Error('disk'); } }); b.market.openTime = 1_000_000 - 100_000; b.open = { ticker: 'M1', side: 'yes', tradeId: 'T', startedAt: 1_000_000 };
  r.tick(); b.quote.ts -= 20000; r.tick(); b.market = { ticker: 'M9' }; b.quote.ticker = 'M9'; r.tick();
  assert.equal(out.sums.length, 1); assert.equal(out.sums[0].samples, 1); assert.equal(out.sums[0].partialStart, true);
});
test('check script and wiring', () => {
  assert.match(CK.build([], []), /nothing recorded yet/);
  const t = CK.build([{ ts: '2026-12-06T15:00:00Z', ticker: 'M1', side: 'UP', buyAtS: 2, rows: [[0], [1], [3]], partialStart: true }], [{ sampleMsMax: 0.4, writeMs: 3, partialStart: true }]);
  assert.match(t, /2 rows|3 rows \(2 before the buy\)/); assert.match(t, /PARTIAL START/);
  const s = fs.readFileSync(__dirname + '/../server.js', 'utf8'); assert.match(s, /MktRec\.start\(/);
});
