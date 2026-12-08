'use strict';
/**
 * Mirrors the centralized account's positions / orders / trades into PostgreSQL using
 * the documented read endpoints. WebSocket events only trigger an early re-sync, so the
 * database (and therefore every date-restricted partner query) is the single source of truth.
 */
const { rows } = require('./client');

const ts = (v) => {
  if (v === null || v === undefined || v === '') return null;
  const n = typeof v === 'number' || /^\d+$/.test(String(v)) ? Number(v) : Date.parse(v);
  if (!Number.isFinite(n)) return null;
  const ms = n < 1e12 ? n * 1000 : n; // seconds -> ms
  return new Date(ms).toISOString();
};
const num = (v) => (v === null || v === undefined || v === '' || !Number.isFinite(Number(v)) ? null : String(v));

/**
 * The documented list endpoints return plain arrays (no nextTimestamp), so we page backwards in time:
 * sortOrder=desc, then endTimestamp = (oldest item time - 1ms) until a short page or the cutoff is reached.
 */
const itemMs = (r) => { const t = ts(r.time || r.updatedAt || r.createdTime || r.createdAt); return t ? Date.parse(t) : NaN; };
async function fetchPaged(client, endpoint, base, { maxPages = 1, cutoffMs = 0, pageSize = 100 } = {}) {
  const out = [];
  let endTs;
  for (let page = 0; page < maxPages; page++) {
    const params = { ...base, pageSize: String(pageSize), sortOrder: 'desc' };
    if (endTs) params.endTimestamp = String(endTs);
    const list = rows(await client.get(endpoint, params));
    out.push(...list);
    const times = list.map(itemMs).filter(Number.isFinite);
    if (list.length < pageSize || !times.length) break;
    const oldest = Math.min(...times);
    if (oldest <= cutoffMs || (endTs && oldest - 1 >= endTs)) break;
    endTs = oldest - 1;
  }
  return out;
}

async function upsertTrades(pool, list) {
  for (const t of list) {
    const when = ts(t.time);
    if (t.id === undefined || !when) continue;
    await pool.query(
      `INSERT INTO exchange_trades (id, traded_at, symbol, side, order_type, price, quantity, fee, realized_profit, client_order_id, raw)
       VALUES ($1,$2,$3,$4,$5,$6,$7,COALESCE($8,0),COALESCE($9,0),$10,$11)
       ON CONFLICT (id) DO UPDATE SET fee=EXCLUDED.fee, realized_profit=EXCLUDED.realized_profit, raw=EXCLUDED.raw`,
      [t.id, when, t.symbol, t.side, t.type, num(t.price), num(t.quantity), num(t.fee), num(t.realizedProfit), t.clientOrderId, t]
    );
  }
}

async function upsertOrders(pool, list, isOpen) {
  for (const o of list) {
    const created = ts(o.time) || ts(o.updatedAt);
    if (!o.clientOrderId || !created) continue;
    await pool.query(
      `INSERT INTO exchange_orders (client_order_id, created_at_ex, updated_at_ex, symbol, side, order_type, status, is_open, price, quantity, filled, raw)
       VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12)
       ON CONFLICT (client_order_id) DO UPDATE SET
         created_at_ex = LEAST(exchange_orders.created_at_ex, EXCLUDED.created_at_ex),
         updated_at_ex = COALESCE(EXCLUDED.updated_at_ex, exchange_orders.updated_at_ex),
         status = COALESCE(EXCLUDED.status, exchange_orders.status),
         is_open = EXCLUDED.is_open, price = COALESCE(EXCLUDED.price, exchange_orders.price),
         filled = COALESCE(EXCLUDED.filled, exchange_orders.filled), raw = EXCLUDED.raw`,
      [o.clientOrderId, created, ts(o.updatedAt), o.symbol, o.side, o.type, isOpen ? (o.status || 'NEW') : o.status, isOpen,
        num(o.price), num(o.orderAmount ?? o.leveragedQty ?? o.executedQty), num(o.filledAmount ?? o.executedQty ?? o.cumQty), o]
    );
  }
}

async function upsertPositions(pool, list) {
  for (const p of list) {
    const id = p.positionId; const opened = ts(p.createdTime || p.createdAt);
    if (!id || !opened) continue;
    await pool.query(
      `INSERT INTO exchange_positions (position_id, symbol, position_type, status, entry_price, quantity, leverage, margin, liquidation, opened_at, updated_at_ex, raw)
       VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12)
       ON CONFLICT (position_id) DO UPDATE SET status=EXCLUDED.status, entry_price=EXCLUDED.entry_price, quantity=EXCLUDED.quantity,
         leverage=EXCLUDED.leverage, margin=EXCLUDED.margin, liquidation=EXCLUDED.liquidation, updated_at_ex=EXCLUDED.updated_at_ex, raw=EXCLUDED.raw`,
      [id, p.contractPair || p.symbol, p.positionType, p.positionStatus, num(p.entryPrice), num(p.quantity ?? p.positionAmount),
        num(p.leverage), num(p.margin), num(p.liquidationPrice), opened, ts(p.updatedTime), p]
    );
  }
}

async function setFeed(pool, key, ok, err, detail = {}) {
  await pool.query(
    `INSERT INTO feed_status (key,last_ok_at,last_error,detail) VALUES ($1, CASE WHEN $2 THEN now() END, $3, $4)
     ON CONFLICT (key) DO UPDATE SET last_ok_at = CASE WHEN $2 THEN now() ELSE feed_status.last_ok_at END, last_error=$3, detail=$4`,
    [key, ok, err ? String(err).slice(0, 300) : null, detail]
  );
}

/** One reconciliation cycle. `backfill` walks back to the earliest partner start date. */
async function syncOnce(pool, client, { backfill = false } = {}) {
  const earliest = (await pool.query(
    `SELECT LEAST(min(positions_visible_from), min(orders_visible_from), min(trades_visible_from)) AS t
       FROM partners WHERE positions_visible_from < 'infinity' OR orders_visible_from < 'infinity' OR trades_visible_from < 'infinity'`
  )).rows[0].t;
  const cutoffMs = earliest ? new Date(earliest).getTime() || 0 : 0;
  const pages = backfill ? 30 : 1;
  const opts = { maxPages: pages, cutoffMs };

  const open = await fetchPaged(client, '/v1/positions/OPEN', {}, { maxPages: pages, cutoffMs: 0 });
  await upsertPositions(pool, open);
  // positions that disappeared from OPEN have been closed/liquidated
  const ids = open.map((p) => p.positionId).filter(Boolean);
  await pool.query(`UPDATE exchange_positions SET status='CLOSED' WHERE status='OPEN' AND NOT (position_id = ANY($1::text[]))`, [ids]);
  if (backfill) {
    await upsertPositions(pool, await fetchPaged(client, '/v1/positions/CLOSED', {}, opts));
    await upsertPositions(pool, await fetchPaged(client, '/v1/positions/LIQUIDATED', {}, opts));
  }
  const openOrders = await fetchPaged(client, '/v1/order/open-orders', {}, { maxPages: 1 });
  await pool.query(`UPDATE exchange_orders SET is_open=false WHERE is_open=true`);
  await upsertOrders(pool, openOrders, true);
  await upsertOrders(pool, await fetchPaged(client, '/v1/order/order-history', {}, opts), false);
  await upsertTrades(pool, await fetchPaged(client, '/v1/user-data/trade-history', {}, opts));
  await setFeed(pool, 'rest', true, null, { open_positions: open.length, open_orders: openOrders.length });
}

module.exports = { syncOnce, setFeed, ts, fetchPaged };
