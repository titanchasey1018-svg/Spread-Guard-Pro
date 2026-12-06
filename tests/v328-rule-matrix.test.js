'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const S = require('../server.js');
const app = fs.readFileSync(path.join(__dirname, '..', 'public', 'app.js'), 'utf8');
const mk = (side, nowDiff) => ({ b: { settings: { mode: 'paper' }, quote: { upBid: 70, downBid: 30, upAsk: 71, downAsk: 31 }, cm150Hist: [], crowdSentiment: { upSmoothPct: 70, downSmoothPct: 30 },
  open: { side, count: 15, avg: 0.58, fee: 0.2, peakRealNet: 3, cm150Armed: true, cm150Barrier: 2.1, cm150SpotMs: 0 } }, m: { nowDiff } });
test('v328: exit checks keep their first three rows and add fast drop and contract stop', () => {
  const { b, m } = mk('yes', 4); const r = S.evaluateCm150Matrix(b, m, {}), ec = r.exitChecks;
  assert.match(ec[0].label, /Net now/); assert.match(ec[1].label, /Barrier/); assert.match(ec[2].label, /Break-even/);
  assert.ok(ec.some(x => /Fast drop/.test(x.label))); const cs = ec.find(x => /Contract stop/.test(x.label)); assert.equal(cs.val, 'OFF');
});
test('v328: the barrier row shows the bid in cents and the spot row shows the distance to the $10 limit', () => {
  const { b, m } = mk('yes', -4); const ec = S.evaluateCm150Matrix(b, m, {}).exitChecks;
  const fl = S.cm150FloorBid(b, 2.1); assert.ok(fl > 58 && fl < 99);
  assert.ok(ec[1].val.includes(`sells at ${fl}c or less`));
  assert.match(S.cm150SpotGapText(b, m), /spot -\$4 vs target \(\$6 short of the \$10 limit\)/);
  assert.match(S.cm150SpotGapText(mk('yes', -13).b, { nowDiff: -13 }), /\$3 past the \$10 limit/);
  assert.match(S.cm150SpotGapText(mk('no', 13).b, { nowDiff: 13 }), /\$3 past/);
});
test('v328: the summary says what blocks a side', () => {
  assert.match(app, /sideState/); assert.match(app, /WAIT \(\$\{bad\[0\]\.label\}, now \$\{bad\[0\]\.val\}\)/);
});
