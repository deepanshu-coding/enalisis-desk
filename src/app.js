'use strict';
const path = require('path');
const express = require('express');
const helmet = require('helmet');
const session = require('express-session');
const PgStore = require('connect-pg-simple')(session);
const sec = require('./security');

function createApp(cfg, db, ctx) {
  const app = express();
  app.disable('x-powered-by');
  app.set('trust proxy', 1); // behind Nginx
  app.use(helmet({
    contentSecurityPolicy: { useDefaults: false, directives: {
      defaultSrc: ["'self'"], scriptSrc: ["'self'"], styleSrc: ["'self'"], imgSrc: ["'self'", 'data:'],
      connectSrc: ["'self'", cfg.PUBLIC_ORIGIN.replace(/^http/, 'ws')], fontSrc: ["'self'"], objectSrc: ["'none'"], frameAncestors: ["'none'"], baseUri: ["'self'"], formAction: ["'self'"],
    } },
    hsts: { maxAge: 31536000, includeSubDomains: true }, referrerPolicy: { policy: 'same-origin' },
  }));
  app.use(express.json({ limit: '50kb' }));

  const store = new PgStore({ pool: db, tableName: 'session', createTableIfMissing: true, pruneSessionInterval: 900 });
  const sessionMiddleware = session({
    name: 'enalisis.sid', store, secret: cfg.SESSION_SECRET, resave: false, saveUninitialized: false, rolling: false,
    cookie: { httpOnly: true, secure: cfg.isProd, sameSite: 'strict', maxAge: 24 * 60 * 60 * 1000 }, // fixed 24h lifetime
  });
  app.use(sessionMiddleware);

  app.get('/healthz', async (req, res) => {
    try { await db.query('SELECT 1'); res.json({ ok: true, ...ctx.health() }); } catch (_) { res.status(503).json({ ok: false }); }
  });

  app.use('/api', sec.apiLimiter);
  app.use('/api/auth', require('./routes/auth')(db));
  const guard = sec.csrfGuard(cfg.PUBLIC_ORIGIN);
  app.use('/api/partner', guard, require('./routes/partner')(ctx));
  app.use('/api/admin', guard, require('./routes/admin')(ctx));
  app.use('/api', (req, res) => res.status(404).json({ error: 'Not found' }));

  app.use(express.static(path.join(__dirname, '..', 'public'), { index: 'index.html', maxAge: '1h', setHeaders: (res, p) => { if (p.endsWith('.html')) res.setHeader('Cache-Control', 'no-store'); } }));
  app.use((err, req, res, _next) => { console.error('[error]', err.message); res.status(500).json({ error: 'Something went wrong.' }); });
  return { app, sessionMiddleware };
}
module.exports = { createApp };
