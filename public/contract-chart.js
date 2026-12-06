'use strict';
(() => {
  const MAX_PTS = 300;
  const hist = { ticker: null, pts: [] };
  const feeFor = (c, p) => Math.ceil(0.07 * c * p * (1 - p) * 100) / 100;

  function solveTargetBid(count, totalCost, targetNet, isLive) {
    for (let cents = 1; cents <= 99; cents++) {
      const p = cents / 100;
      const fee = isLive ? feeFor(count, p) : 0;
      const net = count * p - fee - totalCost;
      if (net >= targetNet) return cents;
    }
    return 99;
  }

  let lastDraw = 0;
  function render(state) { try {
    const tNow = Date.now();
    if (tNow - lastDraw < 900) return;
    lastDraw = tNow;
    const plot = document.getElementById('contractChartPlot');
    const readout = document.getElementById('contractChartReadout');
    const badge = document.getElementById('contractChartBadge');
    if (!plot || !readout || !badge) return;

    const q = state?.quote;
    const mkt = state?.market;
    const fv = state?.fairValue;
    const ot = state?.openTrade || state?.open; // v322: the server sends the open trade as openTrade
    const own = ot && ot.count > 0 ? ot : null;
    if (!q || !mkt || q.ticker !== mkt.ticker) {
      badge.textContent = 'WAITING';
      readout.textContent = 'Waiting for live Kalshi contract quotes…';
      return;
    }

    if (hist.ticker !== mkt.ticker) {
      hist.ticker = mkt.ticker;
      hist.pts = [];
    }

    const now = state.serverTime || Date.now();
    const last = hist.pts.at(-1);
    if (!last || now - last.t >= 400) {
      hist.pts.push({
        t: now,
        upBid: Number.isFinite(Number(q.upBid)) ? Number(q.upBid) : null,
        upAsk: Number.isFinite(Number(q.upAsk)) ? Number(q.upAsk) : null,
        downBid: Number.isFinite(Number(q.downBid)) ? Number(q.downBid) : null,
        downAsk: Number.isFinite(Number(q.downAsk)) ? Number(q.downAsk) : null,
        upFair: Number.isFinite(fv?.upFair) ? Number(fv.upFair) : null,
        downFair: Number.isFinite(fv?.downFair) ? Number(fv.downFair) : null,
        // v331: while the real order book is in use, keep the quote the app would have shown, to see the difference
        upShown: q.source === 'book' && Number.isFinite(Number(q.marketQuote?.upBid)) ? Number(q.marketQuote.upBid) : null,
        downShown: q.source === 'book' && Number.isFinite(Number(q.marketQuote?.downBid)) ? Number(q.marketQuote.downBid) : null,
        real: q.source === 'book',
      });
      while (hist.pts.length > MAX_PTS) hist.pts.shift();
    }

    const focusSide = own ? (own.side === 'yes' ? 'UP' : 'DOWN') : ((q.upAsk || 0) >= (q.downAsk || 0) ? 'UP' : 'DOWN');
    const bidKey = focusSide === 'UP' ? 'upBid' : 'downBid';
    const askKey = focusSide === 'UP' ? 'upAsk' : 'downAsk';
    const fairKey = focusSide === 'UP' ? 'upFair' : 'downFair';
    const curBid = q[bidKey];
    const curAsk = q[askKey];
    const curFair = fv?.[fairKey];
    const edge = Number.isFinite(curFair) && Number.isFinite(curAsk) ? (curFair - curAsk) : null;
    const spread = Number.isFinite(curBid) && Number.isFinite(curAsk) ? Math.max(0, curAsk - curBid) : null;

    badge.textContent = `${focusSide} ${curBid ?? '--'}¢ / ${curAsk ?? '--'}¢${edge != null ? ` · Edge ${edge >= 0 ? '+' : ''}${edge.toFixed(1)}¢` : ''}`;
    badge.className = 'tag ' + (edge != null && edge >= 1.5 && spread <= 3 ? 'good' : spread != null && spread <= 3 ? 'info' : 'warn');

    const W = 680, H = 195, L = 38, R = W - 14, T = 16, B = H - 22;
    const pts = hist.pts.filter(p => Number.isFinite(p[bidKey]) || Number.isFinite(p[askKey]));
    if (pts.length < 2) {
      readout.textContent = `Collecting ${focusSide} contract ticks (${curBid ?? '--'}¢ bid / ${curAsk ?? '--'}¢ ask)…`;
      return;
    }

    const t0 = pts[0].t, t1 = Math.max(t0 + 1000, pts.at(-1).t);
    const x = t => L + ((t - t0) / (t1 - t0)) * (R - L);
    const y = c => B - ((Math.max(1, Math.min(99, c)) - 1) / 98) * (B - T);

    const lineCol = focusSide === 'UP' ? '#4ade80' : '#f87171';
    let svg = `<svg viewBox="0 0 ${W} ${H}" style="width:100%;height:auto;display:block;background:rgba(10,15,24,0.65);border-radius:10px;">`;

    for (const c of new Array(20, 50, 80)) {
      const yy = y(c);
      svg += `<line x1="${L}" x2="${R}" y1="${yy}" y2="${yy}" stroke="rgba(148,163,184,0.16)" stroke-dasharray="${c === 50 ? '4 4' : '2 4'}"/>`;
      svg += `<text x="${L - 5}" y="${yy + 3}" fill="#64748b" font-size="10" text-anchor="end" font-family="ui-monospace,monospace">${c}¢</text>`;
    }

    const y78 = y(78), y52 = y(52);
    svg += `<rect x="${L}" y="${y78}" width="${R - L}" height="${y52 - y78}" fill="rgba(56,189,248,0.06)"/>`;

    let posNote = '';
    if (own) {
      const isLive = state.settings?.mode === 'live';
      const entryCents = Math.round(own.avg * 100);
      const totalCost = own.entryCostTotal ?? (own.avg * own.count + (own.fee || 0));
      const targetDollars = Number(state.settings?.netProfit?.[isLive ? 'live' : 'paper']?.upDollars ?? 1.5);
      const beCents = solveTargetBid(own.count, totalCost, 0.01, isLive);
      const tgtCents = solveTargetBid(own.count, totalCost, targetDollars, isLive);

      const drawLevel = (c, col, dash, lbl) => {
        const yy = y(c);
        svg += `<line x1="${L}" x2="${R}" y1="${yy}" y2="${yy}" stroke="${col}" stroke-width="1.3" stroke-dasharray="${dash}"/>`;
        svg += `<text x="${R - 4}" y="${Math.max(T + 10, yy - 4)}" fill="${col}" font-size="10" font-weight="800" text-anchor="end" font-family="ui-monospace,monospace">${lbl}</text>`;
      };
      drawLevel(entryCents, '#e2e8f0', '3 3', `ENTRY ${entryCents}¢`);
      drawLevel(beCents, '#fbbf24', '5 3', `BE ${beCents}¢`);
      drawLevel(tgtCents, '#34d399', '0', `+${targetDollars.toFixed(2)} @ ${tgtCents}¢`);
      // v322: the Crowd Momentum barrier, drawn at the real bid where it would sell (net after both fees).
      const bidFor = net => solveTargetBid(own.count, totalCost, net, true);
      if (own.cm150Armed && Number.isFinite(Number(own.cm150Barrier))) {
        const fl = bidFor(Number(own.cm150Barrier));
        drawLevel(fl, '#fb923c', '0', `FLOOR +$${Number(own.cm150Barrier).toFixed(2)} sells at ${fl}¢ or less`);
        posNote += ` · Floor ${fl}¢`;
      }
      if (Number.isFinite(Number(own.peakRealNet)) && Number(own.peakRealNet) > 0) drawLevel(bidFor(Number(own.peakRealNet)), '#a78bfa', '2 3', `PEAK ${bidFor(Number(own.peakRealNet))}¢`);
      const lt = state.liveTrial;
      if (lt && lt.on && lt.contractStop) { const sc = Math.max(1, entryCents - Number(lt.stopSize || 10)); drawLevel(sc, '#f87171', '6 3', `STOP ${sc}¢`); }
      const trailCents = Number(state.safety?.contractProfit?.stopCents || state.open?.profitTrail?.stopCents);
      if (Number.isFinite(trailCents) && trailCents >= 1 && trailCents <= 99) {
        drawLevel(Math.round(trailCents), '#f472b6', '4 2', `TRAIL ${Math.round(trailCents)}¢`);
      }
      posNote = ` · Holding ${own.count}x ${focusSide} @ ${entryCents}¢ · BE ${beCents}¢ · Target ${tgtCents}¢` + posNote;
    }

    const fairPts = pts.filter(p => Number.isFinite(p[fairKey])).map(p => `${x(p.t).toFixed(1)},${y(p[fairKey]).toFixed(1)}`).join(' ');
    const askPts = pts.filter(p => Number.isFinite(p[askKey])).map(p => `${x(p.t).toFixed(1)},${y(p[askKey]).toFixed(1)}`).join(' ');
    const shownKey = focusSide === 'UP' ? 'upShown' : 'downShown';
    const shownPts = pts.filter(p => Number.isFinite(p[shownKey])).map(p => `${x(p.t).toFixed(1)},${y(p[shownKey]).toFixed(1)}`).join(' ');
    const bidPts = pts.filter(p => Number.isFinite(p[bidKey])).map(p => `${x(p.t).toFixed(1)},${y(p[bidKey]).toFixed(1)}`).join(' ');
    if (fairPts) svg += `<polyline fill="none" stroke="#38bdf8" stroke-opacity="0.75" stroke-width="1.4" stroke-dasharray="4 3" points="${fairPts}"/>`;
    if (askPts) svg += `<polyline fill="none" stroke="${lineCol}" stroke-opacity="0.45" stroke-width="1.3" stroke-dasharray="2 3" points="${askPts}"/>`;
    if (shownPts) svg += `<polyline fill="none" stroke="#94a3b8" stroke-opacity="0.7" stroke-width="1" stroke-dasharray="1 3" points="${shownPts}"/>`;
    if (bidPts) svg += `<polyline fill="none" stroke="${lineCol}" stroke-width="2.2" points="${bidPts}"/>`;

    const lastPt = pts.at(-1);
    if (Number.isFinite(lastPt[bidKey])) {
      svg += `<circle cx="${x(lastPt.t).toFixed(1)}" cy="${y(lastPt[bidKey]).toFixed(1)}" r="3.5" fill="${lineCol}"/>`;
    }

    svg += `</svg>`;
    // v331: timer bars for the exits that need a held breach. Display only; the server keeps the real timers.
    let bars = '';
    if (own) {
      const bar = (label, ms, need, col) => { const sec = Math.max(0, Number(ms) || 0) / 1000, pct = Math.max(0, Math.min(100, (sec / need) * 100));
        return `<div style="display:flex;align-items:center;gap:6px;margin-top:3px;font:10px ui-monospace,monospace;color:#94a3b8;"><span style="width:118px;">${label}</span><span style="flex:1;height:6px;border-radius:3px;background:#1e293b;overflow:hidden;"><span style="display:block;height:100%;width:${pct.toFixed(0)}%;background:${pct >= 100 ? '#ef4444' : col};"></span></span><span style="width:62px;text-align:right;">${sec.toFixed(1)} / ${need.toFixed(1)}s</span></div>`; };
      if (own.cm150Armed) bars += bar('Floor breach', own.cm150BreachMs, 3, '#fb923c');
      const sr = state.settings?.cm150SpotReversalEnabled !== false && (state.settings?.mode === 'paper' || state.liveTrial?.on);
      if (sr) bars += bar('Spot reversal', own.cm150SpotMs, 3, '#a78bfa');
      if (state.liveTrial?.on && state.liveTrial?.contractStop) bars += bar('Contract stop', own.stopState?.since ? Math.max(0, now - own.stopState.since) : 0, 1, '#f87171');
    }
    plot.innerHTML = svg + bars;
    const fairNote = Number.isFinite(curFair) ? ` · Fair N(d2) ${curFair.toFixed(1)}¢ (cyan)` : '';
    const age = q.source === 'book' && Number.isFinite(Number(q.bookTs)) ? Math.max(0, (now - Number(q.bookTs)) / 1000) : null;
    const srcNote = q.source === 'book' ? ` · Bid source: real order book${age != null ? ` (${age.toFixed(1)}s old)` : ''}, grey dots = shown quote`
      : (own && state.liveTrial?.on && state.liveTrial?.realBook ? ' · Bid source: SHOWN quote, the real book is not in use right now' : ' · Bid source: shown quote');
    readout.textContent = `${focusSide} Bid ${curBid ?? '--'}¢ (solid) · Ask ${curAsk ?? '--'}¢${fairNote}${posNote}${srcNote}`;
  } catch (_) {} }
  window.ContractChart = { render };
})();
