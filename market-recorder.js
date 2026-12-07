'use strict';
// v335. Read-only record of a whole 15-minute market, kept only if a buy happens in it.
// About once a second the bot's current market is sampled from data it already holds (no extra network reads). The samples sit in memory;
// when the market ends they are written to disk if there was a buy in that market and thrown away otherwise. Either way one short summary line is written.
// Never used in an entry or exit decision. A write problem is swallowed and must never interrupt trading.
// Rows are [seconds since the market opened, Coinbase price, Coinbase gap to target, Kalshi index gap to target, UP bid, UP ask, DOWN bid, DOWN ask, Binance 3s change, ready 1/0 (the same readiness flag the exit rules use)], null when not held.
const FILE = '/var/lib/spread-guard/market-records.jsonl', SUM_FILE = '/var/lib/spread-guard/market-summaries.jsonl';
const COLS = ['t', 'spot', 'nowGap', 'kalshiGap', 'upBid', 'upAsk', 'downBid', 'downAsk', 'binance3s', 'ready'];
const NOBUY_FILE = '/var/lib/spread-guard/nobuy-records.jsonl', NOBUY_EVERY_S = 5, NOBUY_MAX_BYTES = 5 * 1024 * 1024;
const MAX_ROWS = 1100, FRESH_QUOTE_MS = 10000, LATE_MS = 20000, PARTIAL_AFTER_S = 5;
const num = x => (x === null || x === undefined || x === '' ? null : Number.isFinite(Number(x)) ? Math.round(Number(x) * 100) / 100 : null);
function start({ bots, sampleOf, write, writeSummary, writeNoBuy = null, noBuyRoom = () => true, version, everyMs = 1000, now = Date.now, setIntervalFn = setInterval, defer = setImmediate }) {
  const st = new WeakMap();
  const fresh = ticker => ({ ticker, openTime: null, closeTime: null, rows: [], buy: null, hi: null, lo: null, first: null, last: null, truncated: false, sampleMsMax: 0, sampleMsSum: 0, samples: 0, strike: null, mode: null, ran: false, armed: false, phase: null });
  const finalize = (b, s) => {
    if (!s || !s.ticker) return;
    const first = s.rows[0], partial = !!(first && first[0] > PARTIAL_AFTER_S);
    const sum = { type: 'marketsum', ts: new Date(now()).toISOString(), version: version || null, ticker: s.ticker, bought: !!s.buy, samples: s.samples, partialStart: partial, truncated: s.truncated,
      spotOpen: s.first, spotHigh: s.hi, spotLow: s.lo, spotLast: s.last, sampleMsMax: Math.round(s.sampleMsMax * 100) / 100, sampleMsAvg: s.samples ? Math.round(s.sampleMsSum / s.samples * 100) / 100 : null, writeMs: null };
    const rec = s.buy ? { type: 'marketrec', ts: sum.ts, version: version || null, ticker: s.ticker, mode: s.mode, tradeId: s.buy.tradeId, side: s.buy.side, buyAtS: s.buy.atS, openTime: s.openTime, closeTime: s.closeTime,
      strike: s.strike, partialStart: partial, truncated: s.truncated, cols: COLS, rows: s.rows } : null;
    // v338: markets with no buy are kept only as a thin copy (one row about every 5 s) in a separate file, and only if the bot was running at some point in the market.
    // The bot does not record why it skipped, so no reason is stored: only facts that were visible (mode, running, armed, phase). Writing stops at a file size cap; nothing is deleted.
    let thin = null;
    if (!s.buy && writeNoBuy && s.ran && s.rows.length) {
      let nextT = -Infinity; const keep = [];
      for (const r of s.rows) if (r[0] >= nextT) { keep.push(r); nextT = r[0] + NOBUY_EVERY_S; }
      thin = { type: 'nobuyrec', ts: sum.ts, version: version || null, ticker: s.ticker, mode: s.mode, running: s.ran, armed: s.armed, phase: s.phase, openTime: s.openTime, closeTime: s.closeTime,
        strike: s.strike, partialStart: partial, truncated: s.truncated, everyS: NOBUY_EVERY_S, cols: COLS, rows: keep };
    }
    defer(() => {
      try { if (thin && noBuyRoom()) writeNoBuy(thin); } catch {}
      try { if (rec) { const t0 = now(); write(rec); sum.writeMs = now() - t0; } } catch {}
      try { writeSummary(sum); } catch {}
    });
  };
  const tick = () => {
    for (const b of Object.values(bots() || {})) {
      try {
        if (!b) continue;
        const mk = b.market, nowMs = now();
        let s = st.get(b);
        if (s && s.ticker && (!mk || mk.ticker !== s.ticker || (Number.isFinite(s.closeTime) && nowMs > s.closeTime + LATE_MS))) { finalize(b, s); s = null; st.delete(b); }
        if (!mk || !mk.ticker || (Number.isFinite(mk.closeTime) && nowMs > mk.closeTime)) continue;
        const q = b.quote;
        if (!q || q.ticker !== mk.ticker || !(nowMs - Number(q.ts) <= FRESH_QUOTE_MS)) continue;
        if (!s) { s = fresh(mk.ticker); s.openTime = Number.isFinite(mk.openTime) ? mk.openTime : null; s.closeTime = Number.isFinite(mk.closeTime) ? mk.closeTime : null; st.set(b, s); }
        const t0 = now(), x = sampleOf(b) || {};
        const base = s.openTime !== null ? s.openTime : t0;
        const t = Math.round((t0 - base) / 100) / 10;
        if (s.rows.length >= MAX_ROWS) s.truncated = true;
        else s.rows.push([t, num(x.spot), num(x.nowGap), num(x.kalshiGap), num(x.upBid), num(x.upAsk), num(x.downBid), num(x.downAsk), num(x.binance), num(x.ready)]);
        s.strike = s.strike ?? num(mk.strike); s.mode = b.settings?.mode || null; if (b.running) s.ran = true; if (b.armedLive) s.armed = true; s.phase = b.phase || null;
        const p = num(x.spot); if (p !== null) { if (s.first === null) s.first = p; s.last = p; s.hi = s.hi === null ? p : Math.max(s.hi, p); s.lo = s.lo === null ? p : Math.min(s.lo, p); }
        const o = b.open;
        if (o && o.ticker === mk.ticker && !s.buy) s.buy = { tradeId: o.tradeId || null, side: o.side === 'yes' ? 'UP' : o.side === 'no' ? 'DOWN' : null, atS: Math.round(((Number.isFinite(o.startedAt) ? o.startedAt : t0) - base) / 100) / 10 };
        const ms = now() - t0; s.samples++; s.sampleMsSum += ms; s.sampleMsMax = Math.max(s.sampleMsMax, ms);
      } catch {}
    }
  };
  const h = setIntervalFn(tick, everyMs); h?.unref?.();
  return { tick, stop: () => clearInterval(h) };
}
module.exports = { FILE, SUM_FILE, NOBUY_FILE, NOBUY_MAX_BYTES, COLS, MAX_ROWS, start };
