'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const { ContractCounter } = require('../contract-counter');
const OPEN = Date.parse('2026-11-30T23:00:00Z'), CLOSE = OPEN + 900000, TK = 'KXBTC15M-T';
const M = { ticker: TK, openTime: OPEN, closeTime: CLOSE };
// n trades, newest first, 1000 per page, cursor 'p<i>' until the last page returns ''.
function fakeApi(n, calls) {
  const all = Array.from({ length: n }, (_, i) => ({ ticker: TK, trade_id: 't' + i, count_fp: '1.00',
    taker_outcome_side: i % 4 === 0 ? 'no' : 'yes', created_time: new Date(OPEN + 1000 + (n - i)).toISOString() }));
  return async (env, path) => {
    const q = new URLSearchParams(path.split('?')[1]); calls.push(q.get('cursor') || '');
    const start = q.get('cursor') ? Number(q.get('cursor').slice(1)) : 0;
    const minMs = Number(q.get('min_ts')) * 1000, pool = all.filter(r => Date.parse(r.created_time) >= minMs);
    const rows = pool.slice(start, start + 1000), nxt = start + 1000;
    return { trades: rows, cursor: nxt < pool.length ? 'p' + nxt : '' };
  };
}
async function run(counter, clock, ticks) {
  for (let i = 0; i < ticks; i++) { await counter.kick('d', M); clock.t += 1100; }
}
test('a market with 20,000 trades completes over several ticks with an exact count', async () => {
  const clock = { t: OPEN + 600000 }, calls = [];
  const c = new ContractCounter(fakeApi(20000, calls), { clock: () => clock.t });
  await c.kick('d', M);
  assert.equal(c.snapshot('d', M).status, 'loading');
  assert.ok(c.snapshot('d', M).pages > 0);
  await run(c, clock, 6);
  const s = c.snapshot('d', M);
  assert.equal(s.status, 'ready'); assert.equal(s.total, 20000); assert.equal(s.down, 5000); assert.equal(s.up, 15000);
  assert.equal(calls.length, 20);
});
test('a market over the page safety limit is flagged, not partially shown', async () => {
  const clock = { t: OPEN + 600000 }, calls = [];
  const c = new ContractCounter(fakeApi(20000, calls), { clock: () => clock.t, maxTotalPages: 8 });
  await run(c, clock, 30);
  assert.equal(c.snapshot('d', M).status, 'incomplete');
});
test('a rate-limited tick resumes from the same page', async () => {
  const clock = { t: OPEN + 600000 }, calls = [], api = fakeApi(12000, calls);
  let fail = true;
  const req = async (e, p) => { if (fail && calls.length === 5) { fail = false; const er = Error('429'); er.status = 429; throw er; } return api(e, p); };
  const c = new ContractCounter(req, { clock: () => clock.t });
  await c.kick("d", M); clock.t += 16000; await run(c, clock, 30);
  const s = c.snapshot('d', M);
  assert.equal(s.status, 'ready'); assert.equal(s.total, 12000);
  assert.equal(calls.filter(x => x === 'p5000').length, 1);
});
test('small market still finishes in one tick', async () => {
  const clock = { t: OPEN + 60000 }, calls = [];
  const c = new ContractCounter(fakeApi(300, calls), { clock: () => clock.t });
  await c.kick('d', M);
  assert.equal(c.snapshot('d', M).status, 'ready');
});
