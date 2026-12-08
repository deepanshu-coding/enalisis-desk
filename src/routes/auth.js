'use strict';
const express = require('express');
const { z } = require('zod');
const sec = require('../security');

module.exports = (db) => {
  const r = express.Router();
  const body = z.object({ identifier: z.string().trim().min(1).max(254), password: z.string().min(1).max(200) });

  r.post('/login', sec.ipLimiter, sec.loginLimiter, async (req, res) => {
    const p = body.safeParse(req.body);
    if (!p.success) return res.status(400).json({ error: 'Enter your ID/email and password.' });
    const { identifier, password } = p.data;
    const generic = { error: 'Invalid credentials.' };
    try {
      const isPartner = identifier.includes('@');
      let row, role;
      if (isPartner) {
        row = (await db.query('SELECT id, full_name, password_hash, status FROM partners WHERE lower(email)=lower($1)', [identifier])).rows[0];
        role = 'partner';
      } else {
        row = (await db.query('SELECT id, admin_login AS full_name, password_hash FROM admins WHERE admin_login=$1', [identifier])).rows[0];
        role = 'admin';
      }
      const ok = await sec.verifyPassword(row && row.password_hash, password);
      if (!ok) { await sec.audit(db, role, row ? row.id : null, 'login_failed', { identifier: identifier.slice(0, 80) }, req.ip); return res.status(401).json(generic); }
      if (role === 'partner' && row.status !== 'active') return res.status(403).json({ error: 'This account is suspended. Contact the administrator.' });
      // session rotation: new id on every login
      req.session.regenerate((err) => {
        if (err) return res.status(500).json({ error: 'Login failed.' });
        req.session.role = role; req.session.uid = String(row.id); req.session.name = row.full_name;
        req.session.csrf = require('crypto').randomBytes(24).toString('hex');
        sec.audit(db, role, row.id, 'login_ok', {}, req.ip).catch(() => {});
        req.session.save(() => res.json({ role, redirect: role === 'admin' ? '/admin.html' : '/app.html' }));
      });
    } catch (e) { console.error('[login]', e.message); res.status(500).json({ error: 'Login failed.' }); }
  });

  r.post('/logout', sec.csrfGuard(process.env.PUBLIC_ORIGIN), (req, res) => {
    req.session.destroy(() => { res.clearCookie('enalisis.sid'); res.json({ ok: true }); });
  });

  r.get('/me', (req, res) => {
    if (!req.session || !req.session.role) return res.status(401).json({ error: 'Signed out' });
    res.json({ role: req.session.role, name: req.session.name, csrf: sec.csrfToken(req) });
  });
  return r;
};
