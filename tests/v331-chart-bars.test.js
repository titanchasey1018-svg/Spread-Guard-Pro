const test = require('node:test'), assert = require('node:assert'), fs = require('node:fs'), vm = require('node:vm');
function run(state) {
  let t = 1e6; const el = { innerHTML: '', textContent: '', className: '' }; const els = { contractChartPlot: el, contractChartReadout: { textContent: '' }, contractChartBadge: { textContent: '', className: '' } };
  const ctx = { window: {}, document: { getElementById: id => els[id] }, Date: { now: () => t }, Math, Number, Array, Object, String, Boolean }; ctx.window = ctx;
  vm.createContext(ctx); vm.runInContext(fs.readFileSync('public/contract-chart.js', 'utf8'), ctx);
  for (let i = 0; i < 3; i++) { t += 1000; ctx.ContractChart.render({ ...state, serverTime: t }); }
  return { html: el.innerHTML, readout: els.contractChartReadout.textContent, t };
}
const mq = { upBid: 60, upAsk: 66, downBid: 34, downAsk: 40 };
const base = { market: { ticker: 'M' }, quote: { ticker: 'M', upBid: 62, upAsk: 64, downBid: 36, downAsk: 38 }, settings: { mode: 'live' } };
const open = { side: 'yes', count: 15, avg: 0.58, fee: 0.3, cm150Armed: true, cm150Barrier: 2.1, peakRealNet: 3, cm150BreachMs: 1500, cm150SpotMs: 0 };
test('v331: real book in use: source note with age, and a grey shown-quote line', () => {
  const r = run({ ...base, quote: { ...base.quote, source: 'book', bookTs: 1e6 + 2600, marketQuote: mq }, openTrade: open, liveTrial: { on: true, realBook: true } });
  assert.match(r.readout, /Bid source: real order book \(0\.4s old\), grey dots = shown quote/); assert.match(r.html, /stroke="#94a3b8"/);
});
test('v331: holding with the real-book option on but the shown quote in use gives a warning, no real line', () => {
  const r = run({ ...base, quote: { ...base.quote, source: 'market' }, openTrade: open, liveTrial: { on: true, realBook: true } });
  assert.match(r.readout, /Bid source: SHOWN quote, the real book is not in use right now/); assert.ok(!/stroke="#94a3b8"/.test(r.html));
  assert.match(run(base).readout, /Bid source: shown quote$/);
});
test('v331: timer bars show floor breach, spot reversal and contract stop progress', () => {
  const r = run({ ...base, quote: { ...base.quote, source: 'book', bookTs: 1e6 + 3000, marketQuote: mq }, openTrade: { ...open, cm150SpotMs: 2000, stopState: { since: 1e6 + 3000 - 400 } }, liveTrial: { on: true, realBook: true, contractStop: true, stopSize: 10 } });
  assert.match(r.html, /Floor breach.*1\.5 \/ 3\.0s/s); assert.match(r.html, /Spot reversal.*2\.0 \/ 3\.0s/s); assert.match(r.html, /Contract stop.*0\.4 \/ 1\.0s/s);
  const n = run({ ...base, openTrade: { ...open, cm150Armed: false } }); assert.ok(!/Floor breach/.test(n.html));
  assert.ok(!/Floor breach|Spot reversal|Contract stop/.test(run(base).html));
});
