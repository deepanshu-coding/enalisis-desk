'use strict';
const express = require('express');
const sec = require('../security');
const { partnerSnapshot } = require('../engine');

module.exports = (ctx) => {
  const r = express.Router();
  r.use(sec.requireRole('partner'));
  r.use(async (req, res, next) => {
    const x = await ctx.db.query('SELECT status FROM partners WHERE id=$1', [req.session.uid]);
    if (!x.rows[0] || x.rows[0].status !== 'active') return req.session.destroy(() => res.status(401).json({ error: 'Account unavailable' }));
    next();
  });
  // The id comes ONLY from the server-side session, never from the URL or body.
  r.get('/snapshot', async (req, res) => {
    const s = await partnerSnapshot(ctx.db, req.session.uid, ctx.streams.marks, ctx.health());
    res.json(s);
  });
  return r;
};
