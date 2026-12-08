'use strict';
const argon2 = require('argon2');
const crypto = require('crypto');
const rateLimit = require('express-rate-limit');

const ARGON = { type: argon2.argon2id, memoryCost: 19456, timeCost: 2, parallelism: 1 };
const hashPassword = (pw) => argon2.hash(pw, ARGON);
// verify against a dummy hash for unknown users so response time doesn't reveal which accounts exist
let dummy;
async function verifyPassword(hash, pw) {
  if (!dummy) dummy = await argon2.hash(crypto.randomBytes(12).toString('hex'), ARGON);
  try { return await argon2.verify(hash || dummy, pw) && Boolean(hash); } catch (_) { return false; }
}

const loginLimiter = rateLimit({
  windowMs: 15 * 60 * 1000, limit: 10, standardHeaders: true, legacyHeaders: false,
  keyGenerator: (req) => `${req.ip}|${String((req.body && (req.body.identifier || '')) || '').toLowerCase().slice(0, 120)}`,
  message: { error: 'Too many attempts. Try again in a few minutes.' },
});
const ipLimiter = rateLimit({ windowMs: 15 * 60 * 1000, limit: 60, standardHeaders: true, legacyHeaders: false, message: { error: 'Too many attempts.' } });
const apiLimiter = rateLimit({ windowMs: 60 * 1000, limit: 240, standardHeaders: true, legacyHeaders: false });

function csrfToken(req) {
  if (!req.session.csrf) req.session.csrf = crypto.randomBytes(24).toString('hex');
  return req.session.csrf;
}
function csrfGuard(origin) {
  return (req, res, next) => {
    if (['GET', 'HEAD', 'OPTIONS'].includes(req.method)) return next();
    const o = req.get('origin');
    if (o && o !== origin) return res.status(403).json({ error: 'Bad origin' });
    const t = req.get('x-csrf-token');
    const s = req.session && req.session.csrf;
    if (!t || !s || t.length !== s.length || !crypto.timingSafeEqual(Buffer.from(t), Buffer.from(s))) return res.status(403).json({ error: 'Invalid CSRF token' });
    next();
  };
}
const requireRole = (role) => (req, res, next) => {
  if (!req.session || req.session.role !== role) return res.status(401).json({ error: 'Not authorised' });
  next();
};
async function audit(db, actorType, actorId, action, detail, ip) {
  await db.query('INSERT INTO audit_log(actor_type,actor_id,action,detail,ip) VALUES ($1,$2,$3,$4,$5)', [actorType, actorId, action, detail || {}, ip || null]);
}
module.exports = { hashPassword, verifyPassword, loginLimiter, ipLimiter, apiLimiter, csrfToken, csrfGuard, requireRole, audit };
