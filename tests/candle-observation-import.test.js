'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const { MINUTE, parseCandles, trendSnapshot, snapshotAt, annotateTrade, annotationCsv } =
  require('../scripts/candle-observation-engine.cjs');
const { VolatilityCandles } = require('../volatility-candles');

const start = 60_000_000;
const row = (minute, low = 100 + minute) =>
  [(start + minute * MINUTE) / 1000, low, low + 3, low + 1, low + 2, 1];

test('candle engine orders, deduplicates, and waits for completed minutes', () => {
  const end = start + 3 * MINUTE;
  const rows = [row(2), row(1), row(3), row(0), row(1)];
  assert.deepEqual(parseCandles(rows, end + 1999).map(c => c.startAt), [start, start + MINUTE]);
  assert.deepEqual(parseCandles(rows, end + 2000).map(c => c.startAt),
    [start, start + MINUTE, start + 2 * MINUTE]);
  assert.throws(() => parseCandles([...rows, row(1, 90)], end + 2000), /Conflicting duplicate/);
  assert.throws(() => parseCandles([[1, 2, 3, 4, 5, 6]], end + 2000), /bounds or timestamp/);
});

test('snapshots use receipt time and expire without rewriting synthetic trade results', () => {
  const end = start + 3 * MINUTE;
  const received = end + 3000;
  const snap = trendSnapshot(parseCandles([row(0), row(1), row(2)], received), received);
  assert.equal(snap.state, 'UP');
  assert.equal(snapshotAt([snap], received - 1, start).state, 'NOT_OBSERVED');
  assert.equal(snapshotAt([snap], received, start).state, 'UP');
  assert.equal(snapshotAt([snap], snap.validUntilAt + 1, start).state, 'NO_DATA');
  const annotation = annotateTrade({
    tradeId: 'mock-"candle"', ticker: 'MOCK', side: 'no', realizedPnl: -2, entry: { entryAt: received },
  }, [snap], start);
  assert.equal(annotation.shadowGate, 'WOULD_BLOCK');
  assert.equal(annotation.observationOnly, true);
  assert.equal(annotation.actualRealizedPnl, -2);
  assert.match(annotationCsv([annotation]), /"mock-""candle"""/);
});

test('volatility feed parses synthetic Coinbase depth-free candle responses without a stub', async () => {
  const at = start + 16 * MINUTE + 3000;
  let fetches = 0;
  const feed = new VolatilityCandles({
    asset: 'ETH',
    now: () => at,
    fetchImpl: async url => {
      fetches++;
      assert.equal(new URL(url).pathname, '/products/ETH-USD/candles');
      return { ok: true, json: async () => Array.from({ length: 17 }, (_, i) => row(i)) };
    },
  });
  assert.equal(feed.snapshot().ready, false);
  await feed.pending;
  const snap = feed.snapshot();
  assert.equal(fetches, 1);
  assert.equal(snap.observedAt, at);
  assert.equal(snap.candles.length, 16);
  assert.equal(snap.candles.at(-1).endAt, start + 16 * MINUTE);
  assert.equal(snap.ready, true);
  assert.equal(snap.atr, 3);
});
