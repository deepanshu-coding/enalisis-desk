'use strict';
const test = require('node:test');
const assert = require('node:assert');
const { computeFigures, positionUnrealized, toUnits, fromUnits } = require('../src/calc');

test('exact decimal handling', () => {
  assert.strictEqual(fromUnits(toUnits('0.1') + toUnits('0.2')), '0.3000');
  assert.strictEqual(fromUnits(toUnits('-12.34567')), '-12.3457');
});

test('figures combine exchange values with admin adjustments', () => {
  const f = computeFigures({ investment: '100000', exchangeRealized: '2500.5', exchangeUnrealized: '-300', adj: { wallet: '50', realized: '-100.5', unrealized: '10' } });
  assert.strictEqual(f.realizedPnl, '2400.0000');
  assert.strictEqual(f.unrealizedPnl, '-290.0000');
  assert.strictEqual(f.totalPnl, '2110.0000');
  assert.strictEqual(f.walletBalance, '102450.0000');
  assert.strictEqual(f.estimatedWealth, '102160.0000');
  assert.strictEqual(f.breakdown.realized.adjustment, '-100.5000');
});

test('zero adjustments leave exchange values untouched', () => {
  const f = computeFigures({ investment: '5000', exchangeRealized: '0', exchangeUnrealized: '0', adj: null });
  assert.strictEqual(f.estimatedWealth, '5000.0000');
});

test('position unrealized pnl by side; unknown mark yields null', () => {
  assert.strictEqual(positionUnrealized({ positionType: 'LONG', entryPrice: 100, quantity: 2 }, 110), 20);
  assert.strictEqual(positionUnrealized({ positionType: 'SHORT', entryPrice: 100, quantity: 2 }, 110), -20);
  assert.strictEqual(positionUnrealized({ positionType: 'LONG', entryPrice: 100, quantity: 2 }, null), null);
});
