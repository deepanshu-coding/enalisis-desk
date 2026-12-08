'use strict';
// Creates or updates the administrator from ADMIN_ID / ADMIN_PASSWORD in .env (then remove the password from .env).
const { load } = require('../src/config');
const { createPool, migrate } = require('../src/db');
const { hashPassword } = require('../src/security');
(async () => {
  const cfg = load(); const id = process.env.ADMIN_ID, pw = process.env.ADMIN_PASSWORD;
  if (!id || !pw || pw.length < 12) throw new Error('Set ADMIN_ID and ADMIN_PASSWORD (min 12 chars) in .env first');
  if (id.includes('@')) throw new Error('ADMIN_ID must not contain "@" (that format is reserved for partner emails)');
  const pool = createPool(cfg); await migrate(pool);
  await pool.query(`INSERT INTO admins(admin_login,password_hash) VALUES ($1,$2) ON CONFLICT (admin_login) DO UPDATE SET password_hash=EXCLUDED.password_hash`, [id, await hashPassword(pw)]);
  await pool.end(); console.log(`administrator "${id}" ready. Remove ADMIN_PASSWORD from .env now.`);
})().catch((e) => { console.error(e.message); process.exit(1); });
