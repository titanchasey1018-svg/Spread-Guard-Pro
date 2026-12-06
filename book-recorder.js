'use strict';
// v311 (v317 adds before-buy and after-exit rows): read-only record of the REAL order book about once a second while a Live trial position is open.
// Never used in an entry or exit decision. Rows go to their own file, one line per sample.
const FILE = '/var/lib/spread-guard/book-paths.jsonl';
const num = x => Number.isFinite(Number(x)) ? Number(x) : null;
const best = rows => {
  if (!Array.isArray(rows)) return null;
  const lv = rows.map(r => Array.isArray(r) ? [Number(r[0]), Number(r[1])] : null).filter(r => r && Number.isFinite(r[0]) && Number.isFinite(r[1]) && r[0] > 0 && r[0] < 1);
  if (!lv.length) return null;
  return lv.reduce((a, z) => (z[0] > a[0] ? z : a));
};
// Own-contract best bid and ask in cents, from Kalshi's bid-only book. UP: bid = best YES bid, ask = 100 - best NO bid.
function topOfBook(book, side) {
  const y = best(book?.yes_dollars), n = best(book?.no_dollars);
  const own = side === 'UP' ? y : n, opp = side === 'UP' ? n : y;
  return { bid: own ? Math.round(own[0] * 10000) / 100 : null, bidSize: own ? own[1] : null, ask: opp ? Math.round((1 - opp[0]) * 10000) / 100 : null, askSize: opp ? opp[1] : null };
}
// v321: the WebSocket book's own-side top of book at the same moment, for comparison only.
function wsFields(w, side) {
  if (!w || !w.book) return { wsBid: null, wsAsk: null, wsBidSize: null, wsAskSize: null, wsAgeMs: null };
  const t = topOfBook(w.book, side);
  return { wsBid: t.bid, wsAsk: t.ask, wsBidSize: t.bidSize, wsAskSize: t.askSize, wsAgeMs: num(w.ageMs) };
}
function sampleRow(open, side, x, d) {
  const top = topOfBook(x.book, side);
  return { type: 'bookpath', ts: new Date(d.nowMs).toISOString(), version: d.version || null, tradeId: open.tradeId || null, ticker: open.ticker || null, side,
    t: Math.round((d.nowMs - (open.startedAt || d.nowMs)) / 100) / 10, realBid: top.bid, realBidSize: top.bidSize, realAsk: top.ask, realAskSize: top.askSize,
    shownBid: num(d.shownBid), shownAsk: num(d.shownAsk), spot: num(d.spot), all: num(d.all), readMs: num(x.ms), error: x.error || null, ...wsFields(d.ws, side) };
}
// v317: both sides' top of book from one read, for the rows kept before a buy.
function bothSides(book) { const u = topOfBook(book, 'UP'), d = topOfBook(book, 'DOWN'); return { upBid: u.bid, upAsk: u.ask, downBid: d.bid, downAsk: d.ask }; }
const r1 = x => Math.round(x * 10) / 10;
function start({ wsWant, wsRead, bots, active, spotOf, allOf, readBook, write, version, everyMs = 1000, now = Date.now, preMs = 10000, keepPreMs = 15000, postMs = 60000, setIntervalFn = setInterval }) {
  const busy = new WeakSet(), st = new WeakMap();
  const S = b => st.get(b) || st.set(b, { pre: [], ref: null, tail: null, flushed: null }).get(b);
  const read = (b, ticker, done) => {
    busy.add(b); const t0 = now();
    (async () => readBook(b, ticker))().then(book => ({ book, ms: now() - t0 }), e => ({ error: e.message, ms: now() - t0 }))
      .then(x => { try { done(x, t0); } catch {} }).finally(() => busy.delete(b));
  };
  const gaps = b => ({ spot: spotOf ? spotOf(b) : b.fairValue?.nowDiff, all: allOf ? allOf(b) : null });
  const tick = () => {
    for (const b of Object.values(bots() || {})) {
      try {
        if (!b || !b.running || !active(b)) continue;
        if (wsWant) wsWant(b, b.open?.ticker || b.market?.ticker); // v321: keep the WebSocket book on the market being watched (read-only)
        if (busy.has(b)) continue;
        const s = S(b), o = b.open, mk = b.market?.ticker, q = b.quote?.marketQuote || b.quote || {}; // the market snapshot, even when the real book is overlaid
        if (o && o.ticker) { // a trial position is open: the v311 path, plus the saved before-buy rows once per trade
          const side = o.side === 'yes' ? 'UP' : 'DOWN';
          s.ref = { tradeId: o.tradeId || null, ticker: o.ticker, side, startedAt: o.startedAt || now() }; s.tail = null;
          if (mk !== o.ticker) continue;
          if (o.tradeId && s.flushed !== o.tradeId) {
            s.flushed = o.tradeId;
            for (const r of s.pre) if (r.ticker === o.ticker && r._ms >= s.ref.startedAt - preMs && r._ms <= s.ref.startedAt + 2000) { const { _ms, ...row } = r; write({ ...row, tradeId: o.tradeId, side, t: r1((_ms - s.ref.startedAt) / 1000) }); }
            s.pre = [];
          }
          read(b, o.ticker, (x, t0) => write(sampleRow(o, side, x, { ws: wsRead ? wsRead(b, o.ticker) : null, nowMs: t0, version, shownBid: side === 'UP' ? q.upBid : q.downBid, shownAsk: side === 'UP' ? q.upAsk : q.downAsk, ...gaps(b) })));
          continue;
        }
        if (s.ref) { s.tail = { ...s.ref, endMs: now(), until: now() + postMs }; s.ref = null; s.pre = []; } // the position just closed: keep watching this market
        if (s.tail) {
          const tl = s.tail;
          if (now() > tl.until || mk !== tl.ticker) s.tail = null;
          else { read(b, tl.ticker, (x, t0) => { const top = topOfBook(x.book, tl.side), g = gaps(b);
            write({ type: 'bookpost', ts: new Date(t0).toISOString(), version: version || null, tradeId: tl.tradeId, ticker: tl.ticker, side: tl.side, t: r1((t0 - tl.endMs) / 1000),
              realBid: top.bid, realBidSize: top.bidSize, realAsk: top.ask, realAskSize: top.askSize, shownBid: num(tl.side === 'UP' ? q.upBid : q.downBid), shownAsk: num(tl.side === 'UP' ? q.upAsk : q.downAsk), spot: num(g.spot), all: num(g.all), readMs: num(x.ms), error: x.error || null, ...wsFields(wsRead ? wsRead(b, tl.ticker) : null, tl.side) }); }); continue; }
        }
        if (!mk) continue; // flat: keep a short in-memory buffer; it is written only if a buy follows
        read(b, mk, (x, t0) => { if (x.error || !x.book) return; const g = gaps(b);
          s.pre.push({ type: 'bookpre', ts: new Date(t0).toISOString(), version: version || null, ticker: mk, ...bothSides(x.book), spot: num(g.spot), all: num(g.all), readMs: num(x.ms), _ms: t0 });
          while (s.pre.length && s.pre[0]._ms < t0 - keepPreMs) s.pre.shift(); });
      } catch {}
    }
  };
  const h = setIntervalFn(tick, everyMs); h?.unref?.();
  return { tick, stop: () => clearInterval(h) };
}
module.exports = { FILE, wsFields, topOfBook, bothSides, sampleRow, start };
