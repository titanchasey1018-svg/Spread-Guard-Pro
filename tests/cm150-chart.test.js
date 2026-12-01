'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const src = fs.readFileSync(path.join(__dirname, '..', 'public', 'now-chart.js'), 'utf8');

// Minimal fake DOM: records every SVG element and text drawn.
function fakeDom() {
  const all = [];
  const mk = (name) => {
    const n = { name, attrs: {}, children: [], dataset: {}, style: {}, textContent: '', listeners: {},
      setAttribute(k, v) { this.attrs[k] = String(v); }, getAttribute(k) { return this.attrs[k]; },
      append(...c) { this.children.push(...c); }, appendChild(c) { this.children.push(c); return c; },
      addEventListener() {}, removeEventListener() {}, focus() {}, replaceChildren() { this.children = []; },
      querySelector() { return null; }, querySelectorAll() { return []; }, getBoundingClientRect() { return { width: 640, height: 240, left: 0, top: 0 }; },
      set innerHTML(v) { this.children = []; }, get innerHTML() { return ''; }, classList: { add() {}, remove() {}, toggle() {} } };
    all.push(n); return n;
  };
  return { all, document: { createElementNS: (ns, name) => mk(name), createElement: mk } };
}
function run(matrix, withStair) {
  const dom = fakeDom();
  const sandbox = { document: dom.document, window: { __lastSgState: { smoothMatrix: matrix, settings: {} } } };
  sandbox.globalThis = sandbox; sandbox.window.window = sandbox.window;
  const fn = new Function('document', 'window', src.replace(/\}\)\(globalThis\);\s*$/, '})(window);') + '\nreturn window.NowChart;');
  const NowChart = fn(dom.document, sandbox.window);
  const t0 = 1_000_000_000_000, now = t0 + 120000;
  const points = []; for (let i = 0; i <= 60; i++) points.push({ t: t0 + i * 2000, now: -100 + i * 0.3, position: t0 + 30000, stair: withStair ? -101.79 : undefined, ballBarrier: -226 + i });
  const container = dom.document.createElement('div'), readout = dom.document.createElement('div');
  NowChart.draw(container, readout, points, { startedAt: t0 + 30000, side: 'yes' }, 3, now, null, withStair ? { level: -101.79 } : null, null, [], {}, [{ id: 'b', at: t0 + 30000, side: 'yes', now: -101.79, price: 0.6 }]);
  const texts = dom.all.filter(n => n.name === 'text').map(n => n.textContent);
  return texts.join(' | ');
}
const CM = { profile: 'Crowd Momentum +$1.50', exitChecks: [{ val: '+$2.10 / +$0.70' }, { pass: false }, { pass: true }, {}] };

test('Crowd Momentum position hides BARRIER and $ BAR labels and shows its own exit status', () => {
  const t = run(CM, true);
  assert.ok(!/BARRIER/.test(t)); assert.ok(!/ BAR /.test(t));
  assert.match(t, /CM net \/ peak \+\$2\.10 \/ \+\$0\.70/);
  assert.match(t, /Barrier \+\$1\.50 waiting · Break-even ARMED/);
});
test('other profiles keep the old barrier labels and show no CM status', () => {
  const t = run({ profile: 'Work 2', exitChecks: [{ val: 'x' }] }, true);
  assert.match(t, /BARRIER/); assert.match(t, /BAR /); assert.ok(!/CM net/.test(t));
  const t2 = run(null, true);
  assert.match(t2, /BARRIER/);
});
