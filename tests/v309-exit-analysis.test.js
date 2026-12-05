const test = require('node:test'), assert = require('node:assert'), fs = require('node:fs'), os = require('node:os'), path = require('node:path'), { execFileSync } = require('node:child_process');
test('exit analysis splits a loss into decision loss and slippage', () => {
  const f = path.join(os.tmpdir(), 'v309-' + process.pid + '.jsonl');
  const base = { mode: 'live', ticker: 'T', side: 'DOWN' };
  const rows = [
    { ...base, type: 'order', action: 'sell', ts: '2026-12-05T13:54:13.489Z', bidCents: 52, filled: 0, tradeId: 'a' },
    { ...base, type: 'order', action: 'sell', ts: '2026-12-05T13:54:20.251Z', bidCents: 33, filled: 14, avgPriceYes: 0.66, tradeId: 'a' },
    { ...base, type: 'book', action: 'sell', when: 'at-send', ts: '2026-12-05T13:54:13.500Z', quotedBidCents: 52, levels: [{ bidCents: 40, size: 5 }] },
    { type: 'closed', mode: 'live', ts: '2026-12-05T13:54:20.818Z', ticker: 'T', side: 'no', tradeId: 'a', count: 14, entry: 0.63, exit: 0.34, pnl: -4.51, exitReason: 'x' }];
  fs.writeFileSync(f, rows.map(r => JSON.stringify(r)).join('\n') + '\n');
  const out = execFileSync(process.execPath, ['scripts/exit-analysis.js', f]).toString();
  assert.match(out, /attempts 2, first at displayed bid 52c/); assert.match(out, /filled 34c/);
  assert.match(out, /decided \(before any sell\): \$-1\.54/); assert.match(out, /first attempt and fill: \$-2\.52/);
  assert.match(out, /40 vs 52/); fs.unlinkSync(f);
});
test('exit analysis counts held-to-settlement trades in the total and uses the real bid', () => {
  const f = path.join(os.tmpdir(), 'v310-' + process.pid + '.jsonl');
  const base = { mode: 'live', ticker: 'T', side: 'DOWN' };
  const rows = [
    { ...base, type: 'order', action: 'sell', ts: '2026-12-05T13:54:13.489Z', bidCents: 52, filled: 14, avgPriceYes: 0.55, tradeId: 'a' },
    { ...base, type: 'book', action: 'sell', when: 'at-send', ts: '2026-12-05T13:54:13.500Z', quotedBidCents: 52, levels: [{ bidCents: 45, size: 5 }] },
    { type: 'closed', mode: 'live', ts: '2026-12-05T13:54:14.000Z', ticker: 'T', side: 'no', tradeId: 'a', count: 14, entry: 0.63, exit: 0.45, pnl: -2.52 },
    { type: 'closed', mode: 'live', ts: '2026-12-05T16:45:33.237Z', ticker: 'U', side: 'yes', tradeId: 'b', count: 15, entry: 0.63, exit: 1, pnl: 5.31, exitReason: 'won' }];
  fs.writeFileSync(f, rows.map(r => JSON.stringify(r)).join('\n') + '\n');
  const out = execFileSync(process.execPath, ['scripts/exit-analysis.js', f]).toString();
  assert.match(out, /trades 2 \(1 sold, 1 held to settlement\) \| net \$2\.79/); assert.match(out, /loss at decision \$-2\.52; wait cost \$-?0\.00/); fs.unlinkSync(f);
});
