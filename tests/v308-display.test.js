const test = require('node:test'), assert = require('node:assert'), fs = require('node:fs'), os = require('node:os'), path = require('node:path'), { execFileSync } = require('node:child_process');
test('report skips the phantom row unless --all, and notes the pre-ledger trade', () => {
  const f = path.join(os.tmpdir(), 'v308-' + process.pid + '.jsonl');
  const rows = [
    { type: 'closed', ts: '2026-12-05T08:00:30.250Z', ticker: 'KXBTC15M-26DEC050300-00', mode: 'live', side: 'no', count: 14, entry: 0.82, exit: 1, pnl: 2.52, fees: 0 },
    { type: 'closed', ts: '2026-12-05T13:24:38.222Z', ticker: 'X', mode: 'live', side: 'no', count: 14, entry: 0.62, exit: 0.41, pnl: -3.41, fees: 0.5, how: 'spot-reversal exit' }];
  fs.writeFileSync(f, rows.map(r => JSON.stringify(r)).join('\n') + '\n');
  const run = a => execFileSync(process.execPath, ['scripts/ledger-report.js', f, '--mode', 'live', ...a]).toString();
  const out = run([]); assert.match(out, /closed 1 \|/); assert.match(out, /net \$-3\.41/); assert.match(out, /excluded 1/); assert.match(out, /predates the ledger/);
  assert.match(run(['--all']), /closed 2 \|/); fs.unlinkSync(f);
});
test('server labels spot-reversal exits and quiets the trial position-lag message', () => {
  const s = fs.readFileSync('server.js', 'utf8');
  assert.match(s, /spot-reversal exit/); assert.match(s, /Exchange position not in the recorded fills yet/);
});
