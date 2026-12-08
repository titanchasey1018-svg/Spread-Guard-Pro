const test = require('node:test'), assert = require('node:assert'), fs = require('node:fs');
const L = require('../live-trial');
const on = (x = {}) => ({ settings: { mode: 'live' }, liveTrial: { on: true, ...x } });
const cfg = { size: 10, confirmMs: 1000 };
test('stop fires only after the bid stays at or below entry minus size for the confirm time', () => {
  const st = {}; const e = 65;
  assert.equal(L.contractStop(st, 56, e, 0, cfg).sell, false, '9c down: not yet');
  assert.equal(L.contractStop(st, 55, e, 1000, cfg).sell, false, 'first reading at the limit starts the clock');
  assert.equal(L.contractStop(st, 54, e, 1500, cfg).sell, false);
  const r = L.contractStop(st, 53, e, 2100, cfg); assert.equal(r.sell, true); assert.equal(r.limit, 55); assert.equal(r.bid, 53); assert.ok(r.seconds >= 1);
});
test('a single dip reading does not stop out, and the clock resets when the bid recovers', () => {
  const st = {};
  L.contractStop(st, 54, 65, 0, cfg); assert.ok(st.since === 0 || st.since === null || typeof st.since === 'number');
  assert.equal(L.contractStop(st, 60, 65, 600, cfg).sell, false); assert.equal(st.since, null);
  assert.equal(L.contractStop(st, 54, 65, 900, cfg).sell, false); assert.equal(L.contractStop(st, 54, 65, 1700, cfg).sell, false, 'only 800 ms since the new first reading');
  assert.equal(L.contractStop(st, 54, 65, 1950, cfg).sell, true);
});
test('bad input never sells', () => {
  for (const [bid, ent] of [[NaN, 65], [0, 65], [50, NaN], [50, 0], [-3, 65]]) assert.equal(L.contractStop({}, bid, ent, 5000, cfg).sell, false);
  assert.equal(L.contractStop(null, 50, 65, 5000, cfg).sell, false);
});
test('the recorded -10c losers stop out and the usual winner dip does not (v319 data shape)', () => {
  const run = (bids, e) => { const st = {}; let t = 0; for (const b of bids) { const r = L.contractStop(st, b, e, t, cfg); if (r.sell) return r.bid; t += 500; } return null; };
  assert.equal(run([65, 60, 54, 52, 50, 45], 65), 50);      // loser: 54 starts the clock at the limit; 1 s later the bid is 50
  assert.equal(run([65, 61, 60, 63, 70, 80], 65), null);    // winner dips 5c: untouched
});
test('options: stop size 6 to 15, needs real-book, off by default, turning real-book off needs the stop off', () => {
  assert.equal(L.stopOn(on({ realBook: true })), false); assert.equal(L.stopOn(on({ realBook: true, contractStop: true })), true);
  assert.equal(L.stopOn(on({ contractStop: true })), false, 'needs real-book');
  assert.deepEqual(L.parseOptions({ realBook: true, contractStop: true }, {}).options, { realBook: true, dipExit: false, dipMinBid: 90, dipDrop: 4, contractStop: true, stopSize: 10, pauseDown: false, noTrail: false });
  assert.ok(L.parseOptions({ contractStop: true }, {}).error.includes('needs real-book'));
  for (const bad of [5, 16, 7.5, 'x']) assert.ok(L.parseOptions({ stopSize: bad }, { realBook: true }).error, String(bad));
  for (const ok of [6, 10, 15]) assert.equal(L.parseOptions({ stopSize: ok }, { realBook: true }).options.stopSize, ok);
  assert.ok(L.parseOptions({ realBook: false }, { realBook: true, contractStop: true }).error);
  assert.equal(L.parseOptions({ realBook: false, contractStop: false, dipExit: false }, { realBook: true, contractStop: true }).options.realBook, false);
});
test('server and screen wiring', () => {
  const s = fs.readFileSync('server.js', 'utf8'), a = fs.readFileSync('public/app.js', 'utf8'), h = fs.readFileSync('public/index.html', 'utf8');
  assert.match(s, /LiveTrial\.stopOn\(b\) && b\.running && b\.quote\?\.source === 'book'/);
  assert.match(s, /'contract-stop' \? 'contract stop'/); assert.match(s, /contractStop: b\.liveTrial\.contractStop === true/);
  assert.ok(s.indexOf("LiveTrial.stopOn(b)") < s.indexOf("LiveTrial.dipOn(b) && b.running"), 'stop is checked before the dip exit');
  assert.ok(!/spot-reversal/i.test(s.slice(s.indexOf('Contract stop ('), s.indexOf('Contract stop (') + 260)), 'the stop reason must not match the spot-reversal label');
  assert.match(a, /stopToggle/); assert.match(a, /contractStop: false/); assert.match(h, /id="stopSize"/); assert.match(h, /app\.js\?v=\d+/);
});
