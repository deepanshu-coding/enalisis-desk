'use strict';
/**
 * Accounting layer. Pure functions, no I/O, fully unit-tested.
 *
 * Methodology (as defined by the administrator):
 *   displayed realized   = exchange realized  (net of fees, since partner start date) + admin realized adjustment
 *   displayed unrealized = exchange unrealized (positions opened since start date)    + admin unrealized adjustment
 *   total P/L            = displayed realized + displayed unrealized
 *   wallet balance       = investment + displayed realized + admin wallet adjustment
 *   estimated wealth     = wallet balance + displayed unrealized
 *
 * The wallet / wealth composition above is a documented default; it lives only in this file.
 * Money is handled with integer minor units (1e-4) via BigInt to avoid float drift.
 */
const SCALE = 10000n;

function toUnits(v) {
  if (v === null || v === undefined || v === '') return 0n;
  const s = String(v).trim();
  if (!/^-?\d+(\.\d+)?(e[+-]?\d+)?$/i.test(s)) {
    const n = Number(s);
    if (!Number.isFinite(n)) throw new Error(`not a number: ${s}`);
    return BigInt(Math.round(n * 1e4));
  }
  if (/e/i.test(s)) return BigInt(Math.round(Number(s) * 1e4));
  const neg = s.startsWith('-');
  const [i, f = ''] = s.replace('-', '').split('.');
  const frac = (f + '0000').slice(0, 4);
  const roundUp = f.length > 4 && Number(f[4]) >= 5 ? 1n : 0n;
  const u = BigInt(i) * SCALE + BigInt(frac) + roundUp;
  return neg ? -u : u;
}
function fromUnits(u) {
  const neg = u < 0n;
  const a = neg ? -u : u;
  const s = `${a / SCALE}.${String(a % SCALE).padStart(4, '0')}`;
  return neg ? `-${s}` : s;
}

function computeFigures({ investment, exchangeRealized, exchangeUnrealized, adj }) {
  const inv = toUnits(investment);
  const xr = toUnits(exchangeRealized);
  const xu = toUnits(exchangeUnrealized);
  const ar = toUnits(adj && adj.realized);
  const au = toUnits(adj && adj.unrealized);
  const aw = toUnits(adj && adj.wallet);
  const realized = xr + ar;
  const unrealized = xu + au;
  const wallet = inv + realized + aw;
  return {
    investment: fromUnits(inv),
    walletBalance: fromUnits(wallet),
    realizedPnl: fromUnits(realized),
    unrealizedPnl: fromUnits(unrealized),
    totalPnl: fromUnits(realized + unrealized),
    estimatedWealth: fromUnits(wallet + unrealized),
    // transparency: which part came from where
    breakdown: {
      realized: { exchange: fromUnits(xr), adjustment: fromUnits(ar) },
      unrealized: { exchange: fromUnits(xu), adjustment: fromUnits(au) },
      wallet: { investment: fromUnits(inv), realized: fromUnits(realized), adjustment: fromUnits(aw) },
    },
  };
}

/** Unrealized PnL of one position vs. a mark price. Returns null if a mark price is unknown. */
function positionUnrealized({ positionType, entryPrice, quantity }, mark) {
  if (mark === null || mark === undefined) return null;
  const dir = String(positionType).toUpperCase() === 'SHORT' ? -1 : 1;
  const e = Number(entryPrice), q = Number(quantity), m = Number(mark);
  if (![e, q, m].every(Number.isFinite)) return null;
  return (m - e) * q * dir;
}

module.exports = { computeFigures, positionUnrealized, toUnits, fromUnits };
