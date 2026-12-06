const test = require('node:test'), assert = require('node:assert'), fs = require('node:fs'), { EventEmitter } = require('node:events');
const { LocalBook, WsBook } = require('../ws-book'); const R = require('../book-recorder');
class FakeWS extends EventEmitter { constructor(url, o) { super(); this.url = url; this.opts = o; this.sent = []; this.readyState = 1; FakeWS.last = this; } send(s) { this.sent.push(JSON.parse(s)); } ping() {} terminate() { this.dead = true; } }
const snap = (tk, seq, yes, no) => JSON.stringify({ type: 'orderbook_snapshot', sid: 1, seq, msg: { market_ticker: tk, clock: 5, yes_dollars_fp: yes, no_dollars_fp: no } });
const dlt = (tk, seq, side, p, d) => JSON.stringify({ type: 'orderbook_delta', sid: 1, seq, msg: { market_ticker: tk, clock: 9, price_dollars: p, delta_fp: d, side } });
const make = () => { let t = 1000; const w = new WsBook({ signHeaders: () => ({ h: 1 }), WebSocket: FakeWS, now: () => t, setIntervalFn: () => ({ unref() {} }), clearIntervalFn() {} }); return { w, adv: ms => { t += ms; } }; };
test('local book applies snapshot then deltas, drops empty levels, and matches the REST top of book', () => {
  const b = new LocalBook(); assert.equal(b.delta({ side: 'yes', price_dollars: '0.5', delta_fp: '3' }, 0), false);
  b.snapshot({ yes_dollars_fp: [['0.5000', '10.00'], ['0.6000', '4.00']], no_dollars_fp: [['0.3000', '7.00']] }, 1);
  b.delta({ side: 'yes', price_dollars: '0.6000', delta_fp: '-4.00' }, 2); b.delta({ side: 'yes', price_dollars: '0.5500', delta_fp: '2.00' }, 3);
  const top = R.topOfBook(b.asRest(), 'UP'); assert.equal(top.bid, 55); assert.equal(top.ask, 70);
  assert.equal(R.topOfBook(b.asRest(), 'DOWN').bid, 30);
});
test('connection signs the handshake, subscribes once per ticker, and serves a book after the snapshot', () => {
  const { w } = make(); w.want({ id: 1 }, 'MK-1'); const ws = FakeWS.last; assert.deepEqual(ws.opts.headers, { h: 1 });
  ws.emit('open'); assert.deepEqual(ws.sent[0].params, { channels: ['orderbook_delta'], market_tickers: ['MK-1'] });
  assert.equal(w.read('MK-1'), null, 'no book before the first snapshot');
  ws.emit('message', JSON.stringify({ type: 'subscribed', id: 1, msg: { channel: 'orderbook_delta', sid: 1 } }));
  ws.emit('message', snap('MK-1', 1, [['0.4000', '5.00']], [['0.5000', '5.00']])); ws.emit('message', dlt('MK-1', 2, 'yes', '0.4500', '1.00'));
  const r = w.read('MK-1'); assert.equal(R.topOfBook(r.book, 'UP').bid, 45); w.want({ id: 1 }, 'MK-1'); assert.equal(ws.sent.length, 1, 'no repeat subscribe');
});
test('a sequence gap drops the connection and the books, so nothing stale is served', () => {
  const { w } = make(); w.want({ id: 1 }, 'MK-1'); const ws = FakeWS.last; ws.emit('open');
  ws.emit('message', snap('MK-1', 1, [['0.4000', '5.00']], [['0.5000', '5.00']])); assert.ok(w.read('MK-1'));
  ws.emit('message', dlt('MK-1', 3, 'yes', '0.4500', '1.00')); assert.equal(ws.dead, true); assert.equal(w.read('MK-1'), null); assert.equal(w.stats.gaps, 1);
});
test('access denied stops retrying, and no credentials or no ticker does nothing', () => {
  const { w } = make(); w.want(null, 'MK-1'); w.want({ id: 1 }, ''); assert.equal(FakeWS.last === undefined || !w.ws, true);
  w.want({ id: 1 }, 'MK-1'); w.ws.emit('message', JSON.stringify({ type: 'error', msg: { code: 9 } })); assert.equal(w.blocked, true); assert.equal(w.ws, null);
});
test('a quiet connection is treated as dead after 25 s and stale reads return null', () => {
  const { w, adv } = make(); w.want({ id: 1 }, 'MK-1'); w.ws.emit('open'); w.ws.emit('message', snap('MK-1', 1, [['0.4', '1']], [['0.5', '1']])); assert.ok(w.read('MK-1'));
  adv(26000); assert.equal(w.read('MK-1'), null);
});
test('recorder rows carry the WebSocket fields and never change the REST fields', () => {
  const ws = { book: { yes_dollars: [['0.4500', '3']], no_dollars: [['0.5000', '4']] }, ageMs: 120 };
  const row = R.sampleRow({ tradeId: 't' }, 'UP', { book: { yes_dollars: [['0.4400', '2']], no_dollars: [['0.5000', '4']] }, ms: 80 }, { nowMs: 1, ws });
  assert.equal(row.realBid, 44); assert.equal(row.wsBid, 45); assert.equal(row.wsAgeMs, 120); assert.equal(R.sampleRow({ tradeId: 't' }, 'UP', { book: null }, { nowMs: 1 }).wsBid, null);
});
test('read-only: no decision code reads the WebSocket book', () => {
  const s = fs.readFileSync('server.js', 'utf8'); assert.equal((s.match(/wsBook/g) || []).length, 3, 'wsBook appears only in the recorder hook');
  assert.ok(!/ws-book/.test(fs.readFileSync('live-trial.js', 'utf8')));
});
