'use strict';
// Needs a throw-away PostgreSQL: TEST_DATABASE_URL=postgres://enalisis:devpass@127.0.0.1:5432/enalisis_test npm test
const test = require('node:test');
const assert = require('node:assert');
const { Pool } = require('pg');
const url = process.env.TEST_DATABASE_URL;
const skip = !url && 'TEST_DATABASE_URL not set';

test('date restriction, isolation and ledger immutability', { skip }, async () => {
  const { createPool, migrate } = require('../src/db');
  const { partnerSnapshot } = require('../src/engine');
  const db = createPool({ DATABASE_URL: url, PG_POOL_MAX: 4 });
  await db.query('DROP SCHEMA public CASCADE; CREATE SCHEMA public;');
  await migrate(db);
  const admin = (await db.query(`INSERT INTO admins(admin_login,password_hash) VALUES ('boss','x') RETURNING id`)).rows[0].id;
  const mk = async (email, inv, from) => {
    const id = (await db.query(`INSERT INTO partners(email,full_name,password_hash,investment,positions_visible_from,orders_visible_from,trades_visible_from)
      VALUES ($1,$1,'x',$2,$3,$3,$3) RETURNING id`, [email, inv, from])).rows[0].id;
    await db.query('INSERT INTO partner_adjustment_totals(partner_id) VALUES ($1)', [id]); return id;
  };
  const a = await mk('a@x.com', '1000', '2026-06-01T00:00:00Z');
  const b = await mk('b@x.com', '2000', '2026-09-01T00:00:00Z');
  const none = await mk('c@x.com', '3000', 'infinity');

  const trade = (id, at, pnl) => db.query(`INSERT INTO exchange_trades(id,traded_at,symbol,fee,realized_profit,raw) VALUES ($1,$2,'BTCINR',1,$3,'{}')`, [id, at, pnl]);
  await trade(1, '2026-05-15T00:00:00Z', 500);   // before both
  await trade(2, '2026-07-01T00:00:00Z', 100);   // only A
  await trade(3, '2026-10-01T00:00:00Z', 50);    // A and B
  await db.query(`INSERT INTO exchange_orders(client_order_id,created_at_ex,symbol,raw) VALUES ('o1','2026-07-02T00:00:00Z','BTCINR','{}'),('o2','2026-10-02T00:00:00Z','BTCINR','{}')`);
  await db.query(`INSERT INTO exchange_positions(position_id,symbol,position_type,status,entry_price,quantity,opened_at,raw)
    VALUES ('p1','BTCINR','LONG','OPEN',100,1,'2026-07-03T00:00:00Z','{}'),('p2','BTCINR','LONG','OPEN',100,1,'2026-10-03T00:00:00Z','{}')`);
  const marks = new Map([['BTCINR', { price: 110, at: Date.now() }]]);

  const sa = await partnerSnapshot(db, a, marks, {}), sb = await partnerSnapshot(db, b, marks, {}), sn = await partnerSnapshot(db, none, marks, {});
  assert.deepStrictEqual(sa.data.trades.map((t) => String(t.id)).sort(), ['2', '3']);
  assert.deepStrictEqual(sb.data.trades.map((t) => String(t.id)), ['3']);
  assert.strictEqual(sa.data.orders.length, 2); assert.strictEqual(sb.data.orders.length, 1);
  assert.strictEqual(sa.data.positions.length, 2); assert.strictEqual(sb.data.positions.length, 1);
  assert.strictEqual(sa.figures.realizedPnl, '148.0000');   // (100-1)+(50-1)
  assert.strictEqual(sb.figures.realizedPnl, '49.0000');
  assert.strictEqual(sa.figures.unrealizedPnl, '20.0000');
  assert.strictEqual(sb.figures.unrealizedPnl, '10.0000');
  assert.strictEqual(sn.data.trades.length + sn.data.orders.length + sn.data.positions.length, 0);
  assert.ok(!JSON.stringify(sb).includes('"id":"1"'), 'B must not see A-only data');

  await db.query(`INSERT INTO adjustment_ledger(partner_id,field,direction,amount,signed_delta,before_value,after_value,reason,admin_id,admin_login)
    VALUES ($1,'wallet','increase',5,5,0,5,'test',$2,'boss')`, [a, admin]);
  await assert.rejects(db.query(`UPDATE adjustment_ledger SET amount=1`), /append-only/);
  await assert.rejects(db.query(`DELETE FROM adjustment_ledger`), /append-only/);
  await db.end();
});
