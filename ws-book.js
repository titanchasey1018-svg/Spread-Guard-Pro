'use strict';
// v321: read-only local order book kept from Kalshi's orderbook_delta WebSocket stream.
// It is only recorded next to the REST book; no entry or exit decision reads it.
const NativeWebSocket = require('ws');
const URL = 'wss://external-api-ws.kalshi.com/trade-api/ws/v2';
const PATH = '/trade-api/ws/v2';
const PING_MS = 10000, DEAD_MS = 25000, KEEP_MS = 120000, MAX_TICKERS = 8, RESUB_MS = 1500;
const f = x => { const n = Number(x); return Number.isFinite(n) ? n : null; };

// One market's book: price -> size per side. Same shape out as the REST orderbook_fp.
class LocalBook {
  constructor() { this.yes = new Map(); this.no = new Map(); this.ready = false; this.lastMs = null; this.clock = null; }
  snapshot(msg, nowMs) {
    const load = (m, rows) => { m.clear(); for (const r of Array.isArray(rows) ? rows : []) { const p = f(r?.[0]), s = f(r?.[1]); if (p !== null && s !== null && s > 0) m.set(p, s); } };
    load(this.yes, msg.yes_dollars_fp); load(this.no, msg.no_dollars_fp);
    this.ready = true; this.lastMs = nowMs; this.clock = f(msg.clock);
  }
  delta(msg, nowMs) {
    if (!this.ready) return false; // a delta before a snapshot cannot be applied
    const m = msg.side === 'yes' ? this.yes : msg.side === 'no' ? this.no : null, p = f(msg.price_dollars), d = f(msg.delta_fp);
    if (!m || p === null || d === null) return false;
    const next = (m.get(p) || 0) + d;
    if (next > 1e-9) m.set(p, next); else m.delete(p);
    this.lastMs = nowMs; this.clock = f(msg.clock) ?? this.clock; return true;
  }
  asRest() { return { yes_dollars: [...this.yes], no_dollars: [...this.no] }; }
}

class WsBook {
  constructor({ signHeaders, WebSocket = NativeWebSocket, now = Date.now, enabled = true, setIntervalFn = setInterval, clearIntervalFn = clearInterval } = {}) {
    Object.assign(this, { signHeaders, WebSocket, now, enabled, setIntervalFn, clearIntervalFn });
    this.books = new Map(); this.wanted = new Map(); this.creds = null; this.ws = null; this.sid = null; this.seq = null;
    this.retryAt = 0; this.attempts = 0; this.blocked = false; this.subscribed = new Set(); this.lastSubAt = -Infinity; this.cmdId = 0; this.lastRxMs = null; this.timer = null;
    this.stats = { status: 'idle', reason: '', messages: 0, snapshots: 0, deltas: 0, gaps: 0, reconnects: 0 };
  }
  // Called about once a second per bot. Ensures a connection and asks for this ticker.
  want(creds, ticker) {
    if (!this.enabled || !creds || !ticker || this.blocked) return;
    if (this.creds && this.creds !== creds) this.close();
    this.creds = creds; this.wanted.set(ticker, this.now());
    if (this.wanted.size > MAX_TICKERS) for (const [t, ms] of [...this.wanted].sort((a, b) => a[1] - b[1]).slice(0, this.wanted.size - MAX_TICKERS)) this.wanted.delete(t);
    if (!this.ws && this.now() >= this.retryAt) this.connect();
    else this.sync();
  }
  close() {
    const ws = this.ws; this.ws = null; this.sid = null; this.seq = null; this.subscribed.clear(); this.books.clear();
    if (this.timer) { this.clearIntervalFn(this.timer); this.timer = null; }
    try { ws?.terminate(); } catch {}
  }
  fail(reason, backoff = true) {
    this.stats.status = 'reconnecting'; this.stats.reason = reason;
    this.close();
    this.retryAt = this.now() + (backoff ? Math.min(30000, 2000 * 2 ** Math.min(this.attempts++, 4)) : 1000);
    this.stats.reconnects++;
  }
  connect() {
    let ws;
    try { ws = new this.WebSocket(URL, { headers: this.signHeaders(this.creds, 'GET', PATH), handshakeTimeout: 10000 }); }
    catch { this.stats.status = 'unavailable'; this.stats.reason = 'could not sign the connection'; this.retryAt = this.now() + 60000; return; }
    this.ws = ws; this.stats.status = 'connecting'; this.lastRxMs = this.now();
    const cur = () => this.ws === ws;
    ws.on('open', () => { if (cur()) this.sync(); });
    ws.on('message', raw => { if (cur()) this.onMessage(raw); });
    ws.on('unexpected-response', (_q, res) => { if (!cur()) { res.resume(); return; } if ([401, 403].includes(res.statusCode)) { this.blocked = true; this.stats.status = 'no_access'; this.stats.reason = 'access denied'; } res.resume(); this.close(); });
    ws.on('error', () => { if (cur()) this.fail('connection error'); });
    ws.on('close', () => { if (cur()) this.fail('connection closed'); });
    ws.on('pong', () => { this.lastRxMs = this.now(); });
    this.timer = this.setIntervalFn(() => {
      if (!cur()) return;
      this.purge();
      if (this.now() - this.lastRxMs > DEAD_MS) { this.fail('no data for 25 s'); return; }
      try { ws.ping(); } catch {}
    }, PING_MS); this.timer?.unref?.();
  }
  purge() { const t = this.now(); for (const [k, ms] of this.wanted) if (t - ms > KEEP_MS) { this.wanted.delete(k); this.books.delete(k); } }
  // Subscribe to tickers not yet on the stream. A repeated subscribe adds markets to the same subscription.
  sync() {
    const ws = this.ws; if (!ws || ws.readyState !== 1 || this.now() - this.lastSubAt < RESUB_MS) return;
    const add = [...this.wanted.keys()].filter(t => !this.subscribed.has(t)); if (!add.length) return;
    this.lastSubAt = this.now(); for (const t of add) this.subscribed.add(t);
    try { ws.send(JSON.stringify({ id: ++this.cmdId, cmd: 'subscribe', params: { channels: ['orderbook_delta'], market_tickers: add } })); } catch { this.fail('send failed'); }
  }
  onMessage(raw) {
    let d; try { d = JSON.parse(raw.toString()); } catch { return; }
    const t = this.now(); this.lastRxMs = t; this.stats.messages++;
    if (d.type === 'error') { const code = d.msg?.code; this.stats.reason = `error ${code ?? '?'}`; if (code === 9) { this.blocked = true; this.stats.status = 'no_access'; this.close(); } else if (code === 27) { this.subscribed.clear(); } return; }
    if (d.type === 'subscribed') { if (Number.isFinite(d.msg?.sid)) this.sid = d.msg.sid; this.stats.status = 'live'; this.attempts = 0; return; }
    if (d.type !== 'orderbook_snapshot' && d.type !== 'orderbook_delta') return;
    if (Number.isFinite(d.seq)) { // snapshots and deltas share one sequence per subscription
      if (this.seq !== null && d.seq !== this.seq + 1) { this.stats.gaps++; this.fail('sequence gap', false); return; }
      this.seq = d.seq;
    }
    const m = d.msg || {}, tk = m.market_ticker; if (!tk) return;
    let b = this.books.get(tk);
    if (d.type === 'orderbook_snapshot') { if (!b) this.books.set(tk, b = new LocalBook()); b.snapshot(m, t); this.stats.snapshots++; this.stats.status = 'live'; }
    else if (b && b.delta(m, t)) this.stats.deltas++;
    else if (!b || !b.ready) { /* delta for a market with no snapshot yet: ignore */ }
  }
  // The local book for a ticker in REST shape, or null if not ready. ageMs is time since the last change; a quiet book is normal.
  read(ticker) {
    const b = this.books.get(ticker);
    if (!this.ws || !b || !b.ready || this.stats.status !== 'live' || this.now() - this.lastRxMs > DEAD_MS) return null;
    return { book: b.asRest(), ageMs: this.now() - b.lastMs, quietMs: this.now() - this.lastRxMs };
  }
}
module.exports = { URL, PATH, LocalBook, WsBook };
