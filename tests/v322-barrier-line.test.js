const test = require('node:test'), assert = require('node:assert'), fs = require('node:fs'), vm = require('node:vm');
function run(state) {
  let t = 1e6; const el = { innerHTML: '', textContent: '', className: '' }; const els = { contractChartPlot: el, contractChartReadout: { textContent: '' }, contractChartBadge: { textContent: '', className: '' } };
  const ctx = { window: {}, document: { getElementById: id => els[id] }, Date: { now: () => t }, Math, Number, Array, Object, String, Boolean, Date2: null }; ctx.window = ctx;
  vm.createContext(ctx); vm.runInContext(fs.readFileSync('public/contract-chart.js', 'utf8'), ctx);
  for (let i = 0; i < 3; i++) { t += 1000; ctx.ContractChart.render({ ...state, serverTime: t }); }
  return { svg: el.innerHTML, readout: els.contractChartReadout.textContent };
}
const base = { market: { ticker: 'M' }, quote: { ticker: 'M', upBid: 62, upAsk: 64, downBid: 36, downAsk: 38 }, settings: { mode: 'live' } };
const open = { side: 'yes', count: 15, avg: 0.58, fee: 0.3, cm150Armed: true, cm150Barrier: 4.23, peakRealNet: 6.04 };
test('armed barrier shows a floor line at the bid where it sells, plus peak, using the server openTrade field', () => {
  const r = run({ ...base, openTrade: open }); assert.match(r.svg, /FLOOR \+\$4\.23 sells at \d+¢ or less/); assert.match(r.svg, /PEAK \d+¢/); assert.match(r.readout, /Floor \d+¢/);
  const fl = Number(/sells at (\d+)¢/.exec(r.svg)[1]), pk = Number(/PEAK (\d+)¢/.exec(r.svg)[1]); assert.ok(fl > 58 && fl < pk, `floor ${fl} between entry and peak ${pk}`);
  const fee = (c, p) => Math.ceil(0.07 * c * p * (1 - p) * 100) / 100, net = c => 15 * c / 100 - fee(15, c / 100) - (0.58 * 15 + 0.3);
  assert.ok(net(fl) >= 4.23 && net(fl - 1) < 4.23, 'floor is the lowest bid whose net reaches the floor');
});
test('not armed: no floor line; contract stop line only when the trial option is on', () => {
  const r = run({ ...base, openTrade: { ...open, cm150Armed: false, cm150Barrier: undefined } }); assert.ok(!/FLOOR/.test(r.svg));
  assert.ok(!/STOP \d+¢/.test(r.svg)); const s = run({ ...base, openTrade: open, liveTrial: { on: true, contractStop: true, stopSize: 10 } }); assert.match(s.svg, /STOP 48¢/);
});
test('no position: no barrier lines and the chart still draws', () => { const r = run(base); assert.ok(!/FLOOR|PEAK|STOP/.test(r.svg)); assert.match(r.svg, /<svg/); });
