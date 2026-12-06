const test = require('node:test'), assert = require('node:assert'), fs = require('node:fs'), os = require('node:os'), path = require('node:path');
const V = require('../market-record-view');
const d = fs.mkdtempSync(path.join(os.tmpdir(), 'mv-')), rec = path.join(d, 'r'), led = path.join(d, 'l');
const R = (tk, id) => ({ type: 'marketrec', ts: '2026-12-06T20:15:00Z', ticker: tk, tradeId: id, side: 'UP', buyAtS: 100, rows: [[0, 1, 2, 3, 50, 52, 47, 49, 0.1], [1, 1, 2, 3, 51, 53, 46, 48, null]] });
test('list is newest first without rows; get joins the ledger and gives the approximate sale time', () => {
  fs.writeFileSync(rec, [R('A', 'ta'), R('B', 'tb'), 'broken'].map(x => typeof x === 'string' ? x : JSON.stringify(x)).join('\n') + '\n');
  fs.writeFileSync(led, JSON.stringify({ type: 'closed', tradeId: 'tb', pnl: 1.5, how: 'won', holdSeconds: 40, entry: 0.55, exit: 0.7 }) + '\n');
  const l = V.list(rec); assert.deepEqual(l.map(x => x.ticker), ['B', 'A']); assert.equal(l[0].rows, 2); assert.equal(l[0].rows_ , undefined);
  const g = V.get(rec, led, 'B'); assert.equal(g.soldAtS, 140); assert.equal(g.closed.pnl, 1.5); assert.equal(g.rows.length, 2);
  assert.equal(V.get(rec, led, 'A').soldAtS, null); assert.equal(V.get(rec, led, 'nope'), null);
});
test('missing files give empty results, and a huge file is read only from its tail', () => {
  assert.deepEqual(V.list(path.join(d, 'none')), []); assert.equal(V.get(path.join(d, 'none'), led, 'x'), null);
  const big = path.join(d, 'big'), line = JSON.stringify(R('Z', 'z')); fs.writeFileSync(big, (line + '\n').repeat(120000));
  assert.ok(V.list(big).length <= 40);
});
test('endpoint and page are wired and the page only reads', () => {
  const s = fs.readFileSync(__dirname + '/../server.js', 'utf8'), h = fs.readFileSync(__dirname + '/../public/market-view.html', 'utf8');
  assert.match(s, /\/api\/market-records/); assert.match(h, /\/api\/market-records/); assert.doesNotMatch(h, /method:\s*'POST'/);
});
