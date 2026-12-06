'use strict';
// v336. Read-only. Reads the whole-market records saved by v335 (and, to mark the sale, the trade ledger). Writes nothing and changes no rule.
const fs = require('node:fs');
const REC_MAX_BYTES = 6 * 1024 * 1024, LEDGER_MAX_BYTES = 4 * 1024 * 1024, MAX_LIST = 40;
function tailLines(file, maxBytes, io = fs) {
  let fd; try { fd = io.openSync(file, 'r'); } catch { return []; }
  try {
    const size = io.fstatSync(fd).size, len = Math.min(size, maxBytes), buf = Buffer.alloc(len);
    io.readSync(fd, buf, 0, len, size - len);
    const lines = buf.toString('utf8').split('\n'); if (size > len) lines.shift(); // the first line is cut in half
    return lines.filter(Boolean);
  } catch { return []; } finally { try { io.closeSync(fd); } catch {} }
}
const parse = lines => lines.map(l => { try { return JSON.parse(l); } catch { return null; } }).filter(Boolean);
const records = (file, io) => parse(tailLines(file, REC_MAX_BYTES, io)).filter(r => r.type === 'marketrec' && Array.isArray(r.rows));
function closedFor(ledgerFile, tradeId, io) {
  if (!tradeId) return null;
  const c = parse(tailLines(ledgerFile, LEDGER_MAX_BYTES, io)).reverse().find(r => r.type === 'closed' && r.tradeId === tradeId);
  return c ? { pnl: c.pnl ?? null, how: c.how || null, holdSeconds: c.holdSeconds ?? null, entry: c.entry ?? null, exit: c.exit ?? null, count: c.count ?? null } : null;
}
// Newest first, without the row data.
function list(file, io) {
  return records(file, io).reverse().slice(0, MAX_LIST).map(r => ({ ticker: r.ticker, ts: r.ts, side: r.side, tradeId: r.tradeId, buyAtS: r.buyAtS, rows: r.rows.length, partialStart: !!r.partialStart, truncated: !!r.truncated, mode: r.mode || null }));
}
function get(file, ledgerFile, ticker, io) {
  const r = records(file, io).reverse().find(x => x.ticker === ticker); if (!r) return null;
  const closed = closedFor(ledgerFile, r.tradeId, io);
  return { ...r, closed, soldAtS: closed && Number.isFinite(Number(closed.holdSeconds)) && Number.isFinite(Number(r.buyAtS)) ? Math.round((Number(r.buyAtS) + Number(closed.holdSeconds)) * 10) / 10 : null };
}
module.exports = { tailLines, records, list, get, closedFor };
