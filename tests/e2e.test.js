'use strict';
// End-to-end: boots the real server against a throw-away DB (no exchange configured) and exercises auth, CSRF, RBAC, isolation, ledger and WS auth.
const test = require('node:test');
const assert = require('node:assert');
const { spawn } = require('node:child_process');
const WebSocket = require('ws');
const url = process.env.TEST_DATABASE_URL;
const skip = !url && 'TEST_DATABASE_URL not set';
const PORT = 3911, ORIGIN = `http://127.0.0.1:${PORT}`;

function client() {
  let cookie = '', csrf = '';
  const call = async (method, path, body) => {
    const r = await fetch(ORIGIN + path, { method, redirect: 'manual', headers: { 'content-type': 'application/json', cookie, 'x-csrf-token': csrf, origin: ORIGIN }, body: body ? JSON.stringify(body) : undefined });
    const sc = r.headers.getSetCookie(); if (sc.length) cookie = sc.map((c) => c.split(';')[0]).join('; ');
    return { status: r.status, json: await r.json().catch(() => ({})), headers: r.headers, setCookie: sc };
  };
  return { call, setCsrf: (t) => { csrf = t; }, cookie: () => cookie };
}

test('full flow', { skip, timeout: 60000 }, async (t) => {
  const { createPool } = require('../src/db');
  const pool = createPool({ DATABASE_URL: url, PG_POOL_MAX: 2 });
  await pool.query('DROP SCHEMA public CASCADE; CREATE SCHEMA public;'); await pool.end();
  const env = { ...process.env, NODE_ENV: 'test', PORT: String(PORT), PUBLIC_ORIGIN: ORIGIN, SESSION_SECRET: 'x'.repeat(48), DATABASE_URL: url, ADMIN_ID: 'boss', ADMIN_PASSWORD: 'Sup3r-Secret-Pass!', SHARK_API_KEY: '', SHARK_API_SECRET: '' };
  await new Promise((res, rej) => { const p = spawn('node', ['scripts/create-admin.js'], { env, stdio: 'inherit' }); p.on('exit', (c) => (c ? rej(new Error('create-admin failed')) : res())); });
  const srv = spawn('node', ['src/index.js'], { env, stdio: ['ignore', 'inherit', 'inherit'] });
  t.after(() => srv.kill());
  for (let i = 0; i < 50; i++) { try { if ((await fetch(ORIGIN + '/healthz')).ok) break; } catch (_) { /* wait */ } await new Promise((r) => setTimeout(r, 200)); }

  const admin = client();
  assert.strictEqual((await admin.call('POST', '/api/auth/login', { identifier: 'boss', password: 'wrong' })).status, 401);
  const li = await admin.call('POST', '/api/auth/login', { identifier: 'boss', password: 'Sup3r-Secret-Pass!' });
  assert.strictEqual(li.status, 200); assert.strictEqual(li.json.role, 'admin');
  const sc = li.setCookie.join(';'); assert.match(sc, /HttpOnly/i); assert.match(sc, /SameSite=Strict/i);
  admin.setCsrf((await admin.call('GET', '/api/auth/me')).json.csrf);

  assert.strictEqual((await admin.call('POST', '/api/admin/partners', { fullName: 'Ann', email: 'ann@x.com', password: 'password-ann-1' })).status, 201);
  const bob = await admin.call('POST', '/api/admin/partners', { fullName: 'Bob', email: 'bob@x.com', password: 'password-bob-1', investment: '5000', tradesFrom: '2026-01-01T00:00:00Z' });
  assert.strictEqual(bob.status, 201);
  assert.strictEqual((await admin.call('POST', '/api/admin/partners', { fullName: 'Dup', email: 'BOB@x.com', password: 'password-dup-12' })).status, 409);
  const ov = (await admin.call('GET', '/api/admin/overview')).json; const ann = ov.partners.find((p) => p.email === 'ann@x.com'), bobp = ov.partners.find((p) => p.email === 'bob@x.com');

  assert.strictEqual((await admin.call('POST', `/api/admin/partners/${bobp.id}/adjust`, { field: 'realized', direction: 'decrease', amount: '-5', reason: 'x' })).status, 400);
  const ad = await admin.call('POST', `/api/admin/partners/${bobp.id}/adjust`, { field: 'realized', direction: 'increase', amount: '120.50', reason: 'Admin share correction' });
  assert.strictEqual(ad.status, 200); assert.strictEqual(ad.json.after, '120.5000');
  await admin.call('POST', `/api/admin/partners/${bobp.id}/adjust`, { field: 'realized', direction: 'decrease', amount: '20.25', reason: 'Fee correction' });
  const led = (await admin.call('GET', `/api/admin/partners/${bobp.id}/ledger`)).json.ledger;
  assert.strictEqual(led[0].after_value, '100.2500'); assert.strictEqual(led[0].before_value, '120.5000');

  // CSRF + RBAC
  const noCsrf = client(); await noCsrf.call('POST', '/api/auth/login', { identifier: 'bob@x.com', password: 'password-bob-1' });
  assert.strictEqual((await noCsrf.call('POST', '/api/admin/partners', {})).status, 403);
  const bobc = client(); assert.strictEqual((await bobc.call('POST', '/api/auth/login', { identifier: 'bob@x.com', password: 'password-bob-1' })).json.role, 'partner');
  bobc.setCsrf((await bobc.call('GET', '/api/auth/me')).json.csrf);
  assert.strictEqual((await bobc.call('GET', '/api/admin/overview')).status, 401);
  const snap = (await bobc.call('GET', '/api/partner/snapshot')).json;
  assert.strictEqual(snap.figures.realizedPnl, '100.2500'); assert.strictEqual(snap.figures.investment, '5000.0000');
  assert.strictEqual(snap.partner.email, 'bob@x.com'); assert.ok(!JSON.stringify(snap).includes('ann@x.com'));
  const annc = client(); await annc.call('POST', '/api/auth/login', { identifier: 'ann@x.com', password: 'password-ann-1' });
  annc.setCsrf((await annc.call('GET', '/api/auth/me')).json.csrf);
  assert.strictEqual((await annc.call('GET', '/api/partner/snapshot')).json.figures.investment, '0.0000');
  assert.strictEqual((await bobc.call('POST', `/api/admin/partners/${ann.id}/adjust`, { field: 'wallet', direction: 'increase', amount: '1', reason: 'hack' })).status, 401);

  // websocket: unauthenticated rejected, authenticated gets only own snapshot
  await new Promise((res) => { const w = new WebSocket(`ws://127.0.0.1:${PORT}/ws`, { headers: { origin: ORIGIN } }); w.on('error', () => res()); w.on('unexpected-response', (_q, r) => { assert.strictEqual(r.statusCode, 401); res(); }); });
  const msg = await new Promise((res, rej) => { const w = new WebSocket(`ws://127.0.0.1:${PORT}/ws`, { headers: { origin: ORIGIN, cookie: bobc.cookie() } }); w.on('message', (d) => { res(JSON.parse(d)); w.close(); }); w.on('error', rej); setTimeout(() => rej(new Error('ws timeout')), 5000); });
  assert.strictEqual(msg.type, 'snapshot'); assert.strictEqual(msg.data.partner.email, 'bob@x.com');

  // suspension kills the session immediately
  assert.strictEqual((await admin.call('PATCH', `/api/admin/partners/${bobp.id}`, { status: 'suspended' })).status, 200);
  assert.strictEqual((await bobc.call('GET', '/api/partner/snapshot')).status, 401);
  assert.strictEqual((await client().call('POST', '/api/auth/login', { identifier: 'bob@x.com', password: 'password-bob-1' })).status, 403);

  // rate limiting
  const rl = client(); let last = 0; for (let i = 0; i < 14; i++) last = (await rl.call('POST', '/api/auth/login', { identifier: 'nobody@x.com', password: 'nope' })).status;
  assert.strictEqual(last, 429);
});
