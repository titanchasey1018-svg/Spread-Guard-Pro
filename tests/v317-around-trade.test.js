const test = require('node:test'), assert = require('node:assert'), fs = require('node:fs'), os = require('node:os'), path = require('node:path'), cp = require('node:child_process');
const R = require('../book-recorder');
const book = { yes_dollars: [['0.46', '7']], no_dollars: [['0.52', '9']] };
const tickAll = async (rec, n = 1) => { for (let i = 0; i < n; i++) { rec.tick(); await new Promise(r => setTimeout(r, 2)); } };
function harness(extra = {}) {
  let clock = 1_000_000; const rows = [], reads = [];
  const b = { running: true, open: null, market: { ticker: 'T' }, quote: { upBid: 45, upAsk: 47, downBid: 53, downAsk: 55 }, ...extra };
  let on = true;
  const rec = R.start({ bots: () => ({ x: b }), active: () => on, version: 'v', setIntervalFn: () => null, now: () => clock, spotOf: () => 31.5, allOf: () => 40.2,
    readBook: async (_, tk) => { reads.push(tk); return book; }, write: r => rows.push(r) });
  return { b, rows, reads, rec, adv: ms => { clock += ms; }, clock: () => clock, off: () => { on = false; } };
}
test('flat: reads into memory only, writes nothing until a buy; the 10 seconds before the buy are saved with negative times', async () => {
  const h = harness();
  for (let i = 0; i < 20; i++) { await tickAll(h.rec); h.adv(1000); }
  assert.equal(h.rows.length, 0); assert.equal(h.reads.length, 20);
  h.b.open = { tradeId: 'tr1', ticker: 'T', side: 'yes', startedAt: h.clock() };
  await tickAll(h.rec);
  const pre = h.rows.filter(r => r.type === 'bookpre');
  assert.ok(pre.length >= 9 && pre.length <= 11, 'about ten seconds, got ' + pre.length);
  assert.ok(pre.every(r => r.t <= 0.1 && r.t >= -10.1 && r.tradeId === 'tr1'));
  assert.deepEqual([pre[0].upBid, pre[0].upAsk, pre[0].downBid, pre[0].downAsk], [46, 48, 52, 54]);
  assert.equal(pre[0].all, 40.2); assert.equal(pre[0].spot, 31.5);
  assert.ok(h.rows.some(r => r.type === 'bookpath'), 'the open-position record still runs');
  const n = h.rows.filter(r => r.type === 'bookpre').length; await tickAll(h.rec); assert.equal(h.rows.filter(r => r.type === 'bookpre').length, n, 'saved once per trade');
});
test('before-buy rows from another market are not saved', async () => {
  const h = harness(); for (let i = 0; i < 5; i++) { await tickAll(h.rec); h.adv(1000); }
  h.b.market = { ticker: 'N' }; h.b.open = { tradeId: 'tr2', ticker: 'N', side: 'no', startedAt: h.clock() }; await tickAll(h.rec);
  assert.equal(h.rows.filter(r => r.type === 'bookpre').length, 0);
});
test('after the exit: about 60 seconds of rows for the held side, then it stops; a market change also stops it', async () => {
  const h = harness(); h.b.open = { tradeId: 'tr3', ticker: 'T', side: 'no', startedAt: h.clock() };
  await tickAll(h.rec); h.adv(5000); h.b.open = null;
  for (let i = 0; i < 70; i++) { await tickAll(h.rec); h.adv(1000); }
  const post = h.rows.filter(r => r.type === 'bookpost');
  assert.ok(post.length >= 59 && post.length <= 62, 'got ' + post.length);
  assert.ok(post.every(r => r.tradeId === 'tr3' && r.side === 'DOWN' && r.realBid === 52 && r.realAsk === 54 && r.all === 40.2));
  assert.ok(post[0].t <= 1 && post[post.length - 1].t >= 58 && post[post.length - 1].t <= 61);
  const h2 = harness(); h2.b.open = { tradeId: 'tr4', ticker: 'T', side: 'yes', startedAt: h2.clock() }; await tickAll(h2.rec); h2.b.open = null; await tickAll(h2.rec); h2.adv(1000); h2.b.market = { ticker: 'NEXT' };
  await tickAll(h2.rec); assert.equal(h2.rows.filter(r => r.type === 'bookpost').length, 1, 'stops when the market rolls');
});
test('trial off or bot stopped: no reads at all; failed reads are not buffered', async () => {
  const h = harness(); h.off(); await tickAll(h.rec, 3); assert.equal(h.reads.length, 0);
  const rows = [], rec = R.start({ bots: () => ({ x: { running: true, open: null, market: { ticker: 'T' } } }), active: () => true, setIntervalFn: () => null, readBook: async () => { throw new Error('429'); }, write: r => rows.push(r) });
  await tickAll(rec, 3); assert.equal(rows.length, 0);
});
test('around-trade report shows bids before and after one trade', () => {
  const d = fs.mkdtempSync(path.join(os.tmpdir(), 'at-')), b = path.join(d, 'b'), l = path.join(d, 'l');
  const rows = [{ type: 'bookpre', tradeId: 'a', t: -10, upBid: 40, downBid: 58, upAsk: 42, downAsk: 60, spot: 30, all: 31 }, { type: 'bookpre', tradeId: 'a', t: -1, upBid: 44, downBid: 54, upAsk: 46, downAsk: 56, spot: 33, all: 35 },
    { type: 'bookpath', tradeId: 'a', side: 'UP', t: 20, realBid: 52 }, { type: 'bookpost', tradeId: 'a', side: 'UP', t: 1, realBid: 50, realAsk: 52, spot: 10, all: 12 }, { type: 'bookpost', tradeId: 'a', side: 'UP', t: 31, realBid: 58, realAsk: 60, spot: 40, all: 42 }];
  fs.writeFileSync(b, rows.map(x => JSON.stringify(x)).join('\n') + '\n'); fs.writeFileSync(l, JSON.stringify({ type: 'closed', mode: 'live', ts: '2026-12-05T12:00:00.000Z', tradeId: 'a', side: 'yes', entry: 0.46, exit: 0.5, pnl: -1 }) + '\n');
  const o = cp.execFileSync(process.execPath, [path.join(__dirname, '../scripts/book-around-report.js'), '--book', b, '--ledger', l], { encoding: 'utf8' });
  assert.match(o, /before the buy/); assert.match(o, /-1s 44c \$35/); assert.ok(!/\d\.\d{3}/.test(o.split('\n')[1])); assert.match(o, /after the exit/); assert.match(o, /\+30s/); assert.match(o, /58/);
});
