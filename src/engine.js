'use strict';
/**
 * Builds partner-specific snapshots. EVERY query that returns exchange activity is bounded
 * by the partner's own visibility date inside SQL (WHERE col >= $date), so a partner can never
 * receive older rows - not even in memory on the server.
 */
const { computeFigures, positionUnrealized, fromUnits, toUnits } = require('./calc');

const LIMIT = 200;

async function exchangeRealized(db, from) {
  if (!Number.isFinite(Date.parse(from))) return '0';
  const r = await db.query(`SELECT COALESCE(SUM(realized_profit - fee),0) AS v FROM exchange_trades WHERE traded_at >= $1`, [from]);
  return r.rows[0].v;
}

async function openPositionsSince(db, from) {
  if (!Number.isFinite(Date.parse(from))) return [];
  return (await db.query(
    `SELECT position_id, symbol, position_type, entry_price, quantity, leverage, liquidation, margin, opened_at
       FROM exchange_positions WHERE status='OPEN' AND opened_at >= $1 ORDER BY opened_at DESC LIMIT $2`, [from, LIMIT])).rows;
}

function withMarks(positions, marks) {
  let total = 0, missing = 0;
  const list = positions.map((p) => {
    const m = marks.get(String(p.symbol).toUpperCase());
    const u = positionUnrealized({ positionType: p.position_type, entryPrice: p.entry_price, quantity: p.quantity }, m ? m.price : null);
    if (u === null) missing++; else total += u;
    return { id: p.position_id, symbol: p.symbol, side: p.position_type, entryPrice: p.entry_price, quantity: p.quantity,
      leverage: p.leverage, liquidationPrice: p.liquidation, openedAt: p.opened_at, markPrice: m ? m.price : null, unrealizedPnl: u === null ? null : u.toFixed(4) };
  });
  return { list, total, missing };
}

async function partnerSnapshot(db, partnerId, marks, feedHealth) {
  const p = (await db.query(
    `SELECT p.*, COALESCE(a.wallet,0) AS a_wallet, COALESCE(a.realized,0) AS a_realized, COALESCE(a.unrealized,0) AS a_unrealized
       FROM partners p LEFT JOIN partner_adjustment_totals a ON a.partner_id = p.id WHERE p.id = $1`, [partnerId])).rows[0];
  if (!p) return null;
  const fmt = (d) => { if (!d || d === 'infinity') return null; const t = new Date(d).getTime(); return Number.isFinite(t) ? new Date(t).toISOString() : null; };
  const posFrom = fmt(p.positions_visible_from), ordFrom = fmt(p.orders_visible_from), trdFrom = fmt(p.trades_visible_from);

  const positions = posFrom ? await openPositionsSince(db, posFrom) : [];
  const pm = withMarks(positions, marks);
  const orders = ordFrom ? (await db.query(
    `SELECT client_order_id, created_at_ex, symbol, side, order_type, status, is_open, price, quantity, filled
       FROM exchange_orders WHERE created_at_ex >= $1 ORDER BY created_at_ex DESC LIMIT $2`, [ordFrom, LIMIT])).rows : [];
  const trades = trdFrom ? (await db.query(
    `SELECT id, traded_at, symbol, side, order_type, price, quantity, fee, realized_profit
       FROM exchange_trades WHERE traded_at >= $1 ORDER BY traded_at DESC LIMIT $2`, [trdFrom, LIMIT])).rows : [];

  const figures = computeFigures({
    investment: p.investment,
    exchangeRealized: trdFrom ? await exchangeRealized(db, trdFrom) : '0',
    exchangeUnrealized: pm.total.toFixed(4),
    adj: { wallet: p.a_wallet, realized: p.a_realized, unrealized: p.a_unrealized },
  });
  return {
    generatedAt: new Date().toISOString(),
    partner: { id: p.id, name: p.full_name, email: p.email },
    figures,
    visibleFrom: { positions: posFrom, orders: ordFrom, trades: trdFrom },
    data: {
      positions: pm.list,
      orders: orders.map((o) => ({ id: o.client_order_id, time: o.created_at_ex, symbol: o.symbol, side: o.side, type: o.order_type, status: o.status, open: o.is_open, price: o.price, quantity: o.quantity, filled: o.filled })),
      trades: trades.map((t) => ({ id: t.id, time: t.traded_at, symbol: t.symbol, side: t.side, type: t.order_type, price: t.price, quantity: t.quantity, fee: t.fee, realizedProfit: t.realized_profit })),
    },
    health: { priceFeedLive: pm.missing === 0, positionsMissingPrice: pm.missing, ...feedHealth },
  };
}

module.exports = { partnerSnapshot, withMarks };
