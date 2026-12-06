const test = require('node:test'), assert = require('node:assert'), fs = require('node:fs'), os = require('node:os'), path = require('node:path'), { execFileSync } = require('node:child_process');
const R = require('../book-recorder');
const book = { yes_dollars: [['0.40', '5'], ['0.46', '7']], no_dollars: [['0.52', '9'], ['0.50', '2']] };
test('top of book in own-contract cents', () => {
  assert.deepEqual(R.topOfBook(book, 'UP'), { bid: 46, bidSize: 7, ask: 48, askSize: 9 });
  assert.deepEqual(R.topOfBook(book, 'DOWN'), { bid: 52, bidSize: 9, ask: 54, askSize: 7 });
  assert.deepEqual(R.topOfBook(null, 'UP'), { bid: null, bidSize: null, ask: null, askSize: null });
});
test('records one row per read while a trial position is open, never overlaps, ignores other states', async () => {
  const rows = []; let reads = 0, release;
  const open = { tradeId: 't1', ticker: 'T', side: 'no', startedAt: Date.now() - 5000 };
  const b = { running: true, open, market: { ticker: 'T' }, quote: { downBid: 57, downAsk: 58 }, fairValue: { nowDiff: 12.5 } };
  let on = true;
  const rec = R.start({ bots: () => ({ x: b }), active: () => on, version: 'abc', setIntervalFn: () => null,
    readBook: () => { reads++; return new Promise(r => { release = () => r(book); }); }, write: r => rows.push(r) });
  rec.tick(); rec.tick(); assert.equal(reads, 1, 'no overlapping reads');
  release(); await new Promise(r => setTimeout(r, 10));
  assert.equal(rows.length, 1); assert.equal(rows[0].realBid, 52); assert.equal(rows[0].shownBid, 57); assert.equal(rows[0].spot, 12.5); assert.equal(rows[0].side, 'DOWN'); assert.ok(rows[0].t >= 4.9);
  on = false; rec.tick(); assert.equal(reads, 1, 'trial off: no read');
  on = true; b.open = null; rec.tick(); assert.equal(reads, 2, 'position closed: the v317 after-exit watch reads');
  b.open = open; b.market = { ticker: 'OTHER' }; rec.tick(); assert.equal(reads, 2, 'other market: no new read');
});
test('a failed read is logged as an error row, not thrown', async () => {
  const rows = []; const open = { tradeId: 't', ticker: 'T', side: 'yes', startedAt: Date.now() };
  const rec = R.start({ bots: () => ({ x: { running: true, open, market: { ticker: 'T' } } }), active: () => true, setIntervalFn: () => null,
    readBook: async () => { throw new Error('429'); }, write: r => rows.push(r) });
  rec.tick(); await new Promise(r => setTimeout(r, 10));
  assert.equal(rows[0].error, '429'); assert.equal(rows[0].realBid, null);
});
test('report prints the gap between shown and real bids', () => {
  const f = path.join(os.tmpdir(), 'v311-' + process.pid + '.jsonl');
  const mk = (t, real, shown) => JSON.stringify({ type: 'bookpath', ts: '2026-12-05T14:00:00Z', tradeId: 'abcdef123', ticker: 'T', side: 'DOWN', t, realBid: real, shownBid: shown, spot: 3 });
  fs.writeFileSync(f, [mk(1, 60, 60), mk(2, 49, 57), mk(3, 47, 47)].join('\n') + '\n');
  const out = execFileSync(process.execPath, ['scripts/book-path-report.js', f]).toString();
  assert.match(out, /samples 3/); assert.match(out, /largest gap between the shown bid and the real bid: 8c/); fs.unlinkSync(f);
});
test('server wires the recorder for the trial only', () => {
  const s = fs.readFileSync('server.js', 'utf8');
  assert.match(s, /BookRec\.start\(/); assert.match(s, /active: x => LiveTrial\.active\(x\)/);
});
