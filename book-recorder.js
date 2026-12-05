'use strict';
// v311: read-only record of the REAL order book about once a second while a Live trial position is open.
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
function sampleRow(open, side, x, d) {
  const top = topOfBook(x.book, side);
  return { type: 'bookpath', ts: new Date(d.nowMs).toISOString(), version: d.version || null, tradeId: open.tradeId || null, ticker: open.ticker || null, side,
    t: Math.round((d.nowMs - (open.startedAt || d.nowMs)) / 100) / 10, realBid: top.bid, realBidSize: top.bidSize, realAsk: top.ask, realAskSize: top.askSize,
    shownBid: num(d.shownBid), shownAsk: num(d.shownAsk), spot: num(d.spot), readMs: num(x.ms), error: x.error || null };
}
function start({ bots, active, spotOf, readBook, write, version, everyMs = 1000, setIntervalFn = setInterval }) {
  const busy = new WeakSet();
  const tick = () => {
    for (const b of Object.values(bots() || {})) {
      try {
        const o = b?.open;
        if (!b || !b.running || !o || !o.ticker || !active(b) || b.market?.ticker !== o.ticker || busy.has(b)) continue;
        const side = o.side === 'yes' ? 'UP' : 'DOWN', q = b.quote?.marketQuote || b.quote || {}; // the market snapshot, even when the real book is overlaid
        busy.add(b);
        const t0 = Date.now();
        (async () => readBook(b, o.ticker))().then(book => ({ book, ms: Date.now() - t0 }), e => ({ error: e.message, ms: Date.now() - t0 }))
          .then(x => { try { write(sampleRow(o, side, x, { nowMs: t0, version, shownBid: side === 'UP' ? q.upBid : q.downBid, shownAsk: side === 'UP' ? q.upAsk : q.downAsk, spot: spotOf ? spotOf(b) : b.fairValue?.nowDiff })); } catch {} })
          .finally(() => busy.delete(b));
      } catch {}
    }
  };
  const h = setIntervalFn(tick, everyMs); h?.unref?.();
  return { tick, stop: () => clearInterval(h) };
}
module.exports = { FILE, topOfBook, sampleRow, start };
