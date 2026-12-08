'use strict';
const express = require('express');
const { z } = require('zod');
const sec = require('../security');
const { tx } = require('../db');
const { partnerSnapshot } = require('../engine');
const { toUnits, fromUnits } = require('../calc');

const money = z.string().trim().regex(/^\d{1,14}(\.\d{1,4})?$/, 'Amount must be a positive number with up to 4 decimals');
const dateOrNull = z.union([z.string().datetime({ offset: true }), z.null()]);
const reason = z.string().trim().min(3).max(300);
const pw = z.string().min(10, 'Password must be at least 10 characters').max(200);

module.exports = (ctx) => {
  const { db } = ctx;
  const r = express.Router();
  r.use(sec.requireRole('admin'));
  const inf = (d) => (d === null ? 'infinity' : d);
  const bad = (res, e) => res.status(400).json({ error: e.issues ? e.issues.map((i) => i.message).join('; ') : e.message });
  const aud = (req, action, detail) => sec.audit(db, 'admin', req.session.uid, action, detail, req.ip);

  r.get('/overview', async (req, res) => {
    const ids = (await db.query('SELECT id FROM partners ORDER BY created_at')).rows;
    const partners = [];
    for (const { id } of ids) {
      const s = await partnerSnapshot(db, id, ctx.streams.marks, ctx.health());
      const p = (await db.query('SELECT status, positions_visible_from AS pf, orders_visible_from AS of, trades_visible_from AS tf FROM partners WHERE id=$1', [id])).rows[0];
      partners.push({ id, name: s.partner.name, email: s.partner.email, status: p.status, figures: s.figures, visibleFrom: s.visibleFrom });
    }
    const sum = (k) => fromUnits(partners.reduce((a, p) => a + toUnits(p.figures[k]), 0n));
    const exch = (await db.query(`SELECT (SELECT count(*) FROM exchange_positions WHERE status='OPEN') AS open_positions,
       (SELECT count(*) FROM exchange_orders WHERE is_open) AS open_orders, (SELECT count(*) FROM exchange_trades) AS trades`)).rows[0];
    res.json({ partners, totals: { investment: sum('investment'), walletBalance: sum('walletBalance'), realizedPnl: sum('realizedPnl'), unrealizedPnl: sum('unrealizedPnl'), totalPnl: sum('totalPnl'), estimatedWealth: sum('estimatedWealth') }, exchange: exch, health: ctx.health(), streams: ctx.streams.status() });
  });

  const create = z.object({ email: z.string().trim().email().max(254), fullName: z.string().trim().min(2).max(120), password: pw, investment: money.default('0'),
    positionsFrom: dateOrNull.default(null), ordersFrom: dateOrNull.default(null), tradesFrom: dateOrNull.default(null) });
  r.post('/partners', async (req, res) => {
    const p = create.safeParse(req.body); if (!p.success) return bad(res, p.error);
    const d = p.data;
    try {
      const id = await tx(db, async (c) => {
        const row = (await c.query(`INSERT INTO partners(email,full_name,password_hash,investment,positions_visible_from,orders_visible_from,trades_visible_from)
           VALUES ($1,$2,$3,$4,$5,$6,$7) RETURNING id`, [d.email, d.fullName, await sec.hashPassword(d.password), d.investment, inf(d.positionsFrom), inf(d.ordersFrom), inf(d.tradesFrom)])).rows[0];
        await c.query('INSERT INTO partner_adjustment_totals(partner_id) VALUES ($1)', [row.id]);
        if (toUnits(d.investment) > 0n) await c.query(`INSERT INTO adjustment_ledger(partner_id,field,direction,amount,signed_delta,before_value,after_value,reason,admin_id,admin_login)
           VALUES ($1,'investment','set',$2,$2,0,$2,'Initial allocation',$3,$4)`, [row.id, d.investment, req.session.uid, req.session.name]);
        return row.id;
      });
      await aud(req, 'partner_created', { partnerId: id, email: d.email });
      res.status(201).json({ id });
    } catch (e) { if (e.code === '23505') return res.status(409).json({ error: 'A partner with this email already exists.' }); throw e; }
  });

  const patch = z.object({ fullName: z.string().trim().min(2).max(120).optional(), email: z.string().trim().email().max(254).optional(),
    status: z.enum(['active', 'suspended']).optional(), password: pw.optional(), positionsFrom: dateOrNull.optional(), ordersFrom: dateOrNull.optional(), tradesFrom: dateOrNull.optional() });
  r.patch('/partners/:id(\\d+)', async (req, res) => {
    const p = patch.safeParse(req.body); if (!p.success) return bad(res, p.error);
    const d = p.data, sets = [], vals = [];
    const add = (col, v) => { vals.push(v); sets.push(`${col}=$${vals.length}`); };
    if (d.fullName !== undefined) add('full_name', d.fullName);
    if (d.email !== undefined) add('email', d.email);
    if (d.status !== undefined) add('status', d.status);
    if (d.password !== undefined) add('password_hash', await sec.hashPassword(d.password));
    if (d.positionsFrom !== undefined) add('positions_visible_from', inf(d.positionsFrom));
    if (d.ordersFrom !== undefined) add('orders_visible_from', inf(d.ordersFrom));
    if (d.tradesFrom !== undefined) add('trades_visible_from', inf(d.tradesFrom));
    if (!sets.length) return res.status(400).json({ error: 'Nothing to update.' });
    vals.push(req.params.id);
    try {
      const x = await db.query(`UPDATE partners SET ${sets.join(',')}, updated_at=now() WHERE id=$${vals.length} RETURNING id`, vals);
      if (!x.rowCount) return res.status(404).json({ error: 'Partner not found' });
    } catch (e) { if (e.code === '23505') return res.status(409).json({ error: 'Email already in use.' }); throw e; }
    if (d.status === 'suspended' || d.password !== undefined) {
      await db.query(`DELETE FROM session WHERE sess->>'role'='partner' AND sess->>'uid'=$1`, [req.params.id]);
      ctx.kick(req.params.id);
    }
    const { password, ...safe } = d;
    await aud(req, 'partner_updated', { partnerId: req.params.id, changes: safe, passwordChanged: password !== undefined });
    ctx.broadcast();
    res.json({ ok: true });
  });

  const inv = z.object({ amount: z.string().trim().regex(/^\d{1,14}(\.\d{1,4})?$/), reason });
  r.post('/partners/:id(\\d+)/investment', async (req, res) => {
    const p = inv.safeParse(req.body); if (!p.success) return bad(res, p.error);
    const out = await tx(db, async (c) => {
      const cur = (await c.query('SELECT investment FROM partners WHERE id=$1 FOR UPDATE', [req.params.id])).rows[0];
      if (!cur) return null;
      const before = toUnits(cur.investment), after = toUnits(p.data.amount);
      await c.query('UPDATE partners SET investment=$1, updated_at=now() WHERE id=$2', [p.data.amount, req.params.id]);
      await c.query(`INSERT INTO adjustment_ledger(partner_id,field,direction,amount,signed_delta,before_value,after_value,reason,admin_id,admin_login)
         VALUES ($1,'investment','set',$2,$3,$4,$2,$5,$6,$7)`, [req.params.id, p.data.amount, fromUnits(after - before), fromUnits(before), p.data.reason, req.session.uid, req.session.name]);
      return { before: fromUnits(before), after: fromUnits(after) };
    });
    if (!out) return res.status(404).json({ error: 'Partner not found' });
    await aud(req, 'investment_set', { partnerId: req.params.id, ...out });
    ctx.broadcast(); res.json(out);
  });

  const adj = z.object({ field: z.enum(['wallet', 'realized', 'unrealized']), direction: z.enum(['increase', 'decrease']), amount: money.refine((v) => toUnits(v) > 0n, 'Amount must be greater than 0'), reason });
  r.post('/partners/:id(\\d+)/adjust', async (req, res) => {
    const p = adj.safeParse(req.body); if (!p.success) return bad(res, p.error);
    const { field, direction, amount, reason: why } = p.data;
    const out = await tx(db, async (c) => {
      const ex = await c.query('SELECT 1 FROM partners WHERE id=$1', [req.params.id]); if (!ex.rowCount) return null;
      await c.query('INSERT INTO partner_adjustment_totals(partner_id) VALUES ($1) ON CONFLICT DO NOTHING', [req.params.id]);
      const cur = (await c.query(`SELECT ${field} AS v FROM partner_adjustment_totals WHERE partner_id=$1 FOR UPDATE`, [req.params.id])).rows[0];
      const before = toUnits(cur.v), delta = direction === 'increase' ? toUnits(amount) : -toUnits(amount), after = before + delta;
      await c.query(`UPDATE partner_adjustment_totals SET ${field}=$1, updated_at=now() WHERE partner_id=$2`, [fromUnits(after), req.params.id]);
      await c.query(`INSERT INTO adjustment_ledger(partner_id,field,direction,amount,signed_delta,before_value,after_value,reason,admin_id,admin_login)
         VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10)`, [req.params.id, field, direction, amount, fromUnits(delta), fromUnits(before), fromUnits(after), why, req.session.uid, req.session.name]);
      return { field, before: fromUnits(before), after: fromUnits(after), delta: fromUnits(delta) };
    });
    if (!out) return res.status(404).json({ error: 'Partner not found' });
    await aud(req, 'adjustment', { partnerId: req.params.id, ...out });
    ctx.broadcast(); res.json(out);
  });

  r.get('/partners/:id(\\d+)/ledger', async (req, res) => {
    const x = await db.query(`SELECT id, field, direction, amount, signed_delta, before_value, after_value, reason, admin_login, created_at
      FROM adjustment_ledger WHERE partner_id=$1 ORDER BY id DESC LIMIT 500`, [req.params.id]);
    res.json({ ledger: x.rows });
  });
  r.get('/partners/:id(\\d+)/snapshot', async (req, res) => {
    const s = await partnerSnapshot(db, req.params.id, ctx.streams.marks, ctx.health());
    if (!s) return res.status(404).json({ error: 'Partner not found' });
    const raw = (await db.query('SELECT status, positions_visible_from AS pf, orders_visible_from AS "of", trades_visible_from AS tf, investment FROM partners WHERE id=$1', [req.params.id])).rows[0];
    res.json({ ...s, status: raw.status });
  });
  r.get('/audit', async (req, res) => {
    res.json({ audit: (await db.query('SELECT id, actor_type, actor_id, action, detail, ip, created_at FROM audit_log ORDER BY id DESC LIMIT 300')).rows });
  });
  r.get('/exchange', async (req, res) => {
    // administrator-only: the complete, unfiltered exchange view
    const q = async (sql) => (await db.query(sql)).rows;
    res.json({
      positions: await q(`SELECT position_id, symbol, position_type, entry_price, quantity, leverage, opened_at FROM exchange_positions WHERE status='OPEN' ORDER BY opened_at DESC LIMIT 100`),
      streams: ctx.streams.status(), health: ctx.health(), feeds: await q('SELECT key,last_ok_at,last_error,detail FROM feed_status'),
    });
  });
  return r;
};
