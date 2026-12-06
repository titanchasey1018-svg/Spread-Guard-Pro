const test = require('node:test'), assert = require('node:assert'), fs = require('node:fs'), os = require('node:os'), path = require('node:path'), cp = require('node:child_process');
const { build, stats } = require('../scripts/full-report');
const C = (ts, side, entry, exit, pnl, how, extra = {}) => ({ type: 'closed', mode: 'live', ts, side, count: 14, entry, exit, pnl, fees: 0.3, how, ticker: 'T' + ts, tradeId: 'id' + ts, version: 'abc1234', ...extra });
const sell = (ts, tradeId, src, bid) => ({ type: 'order', mode: 'live', action: 'sell', ts, tradeId, ticker: 'x', side: 'UP', bidCents: bid, filled: 14, avgPriceYes: '0.55', quoteSource: src });
const rows = [
  C('2026-12-05T10:00:00.000Z', 'yes', 0.6, 0.7, 1.4, 'contract profit trailing exit'),
  C('2026-12-05T11:00:00.000Z', 'yes', 0.6, 0.5, -1.4, 'spot-reversal exit'),
  C('2026-12-05T12:00:00.000Z', 'no', 0.62, 0.4, -3, 'spot-reversal exit'),
  C('2026-12-05T08:00:30.250Z', 'yes', 0.69, 0.9, 2.52, 'phantom'),
  sell('2026-12-05T11:00:00.000Z', 'id2026-12-05T11:00:00.000Z', 'book', 52),
  sell('2026-12-05T12:00:00.000Z', 'id2026-12-05T12:00:00.000Z', 'market', 45),
  { type: 'event', mode: 'live', ts: '2026-12-05T11:00:01.000Z', kind: 'real-book-read-failed' },
];
const book = [{ type: 'bookpath', tradeId: 'abcdef123', ts: '2026-12-05T11:00:00.000Z', side: 'UP', t: 1, realBid: 80, shownBid: 85 }, { type: 'bookpath', tradeId: 'abcdef123', t: 2, realBid: 91, shownBid: 82 }];
test('stats: averages and break-even rate', () => {
  const s = stats([{ pnl: 2 }, { pnl: -3 }, { pnl: -3 }]);
  assert.equal(s.wins, 1); assert.equal(Math.round(s.net * 100), -400); assert.equal(Math.round(s.be * 100), 60);
});
test('report groups by exit type and pricing source, skips the phantom row', () => {
  const r = build(rows, book);
  assert.match(r, /ALL\s+n   3 /); assert.ok(!/ phantom$/m.test(r));
  assert.match(r, /spot-reversal exit\s+n   2/); assert.match(r, /real-book\s+n   1/);
  assert.match(r, /real-book-read-failed 1/); assert.match(r, /largest gap 9c/); assert.match(r, /peak real bid 91/);
  assert.match(build(rows, book, { all: true }), /ALL\s+n   4 /);
  assert.match(build(rows, book, { since: '2026-12-05T11:30:00.000Z' }), /ALL\s+n   1 /);
});
test('runs from the command line against files and handles empty input', () => {
  const d = fs.mkdtempSync(path.join(os.tmpdir(), 'fr-')), l = path.join(d, 'l.jsonl'), b = path.join(d, 'b.jsonl');
  fs.writeFileSync(l, rows.map(x => JSON.stringify(x)).join('\n') + '\n'); fs.writeFileSync(b, '');
  const o = cp.execFileSync(process.execPath, [path.join(__dirname, '../scripts/full-report.js'), '--ledger', l, '--book', b], { encoding: 'utf8' });
  assert.match(o, /BY EXIT TYPE/); assert.match(o, /no book path rows yet/);
  fs.writeFileSync(l, ''); assert.match(build([], []), /ALL\s+n   0/);
});
test('v314: order rows keep the quote source, and the report does not call unlabelled sells market', () => {
  const TL = require('../trade-ledger');
  assert.equal(TL.orderRow({}, { action: 'sell', quoteSource: 'book' }).quoteSource, 'book');
  assert.equal(TL.orderRow({}, { action: 'sell', quoteSource: 'market' }).quoteSource, 'market');
  assert.equal(TL.orderRow({}, { action: 'sell', quoteSource: 'x' }).quoteSource, null);
  const r = build([C('2026-12-05T11:00:00.000Z', 'yes', 0.6, 0.5, -1.4, 'x'), { type: 'order', mode: 'live', action: 'sell', ts: '2026-12-05T11:00:00.000Z', tradeId: 'id2026-12-05T11:00:00.000Z', bidCents: 50, filled: 14, avgPriceYes: '0.5' }], []);
  assert.match(r, /unlabelled\s+n   1/);
});
