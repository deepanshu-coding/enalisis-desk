'use strict';
const http = require('http');
const { load } = require('./config');
const { createPool, migrate } = require('./db');
const { createApp } = require('./app');
const { attachWs } = require('./ws');
const { SharkClient } = require('./shark/client');
const { SharkStreams } = require('./shark/stream');
const { syncOnce, setFeed } = require('./shark/sync');

(async () => {
  const cfg = load();
  process.env.PUBLIC_ORIGIN = cfg.PUBLIC_ORIGIN;
  const db = createPool(cfg);
  await migrate(db);

  const client = new SharkClient(cfg);
  const streams = new SharkStreams(cfg, client);
  const state = { lastSyncOk: 0, lastSyncError: null };
  const ctx = {
    db, streams, broadcast: () => {}, kick: () => {},
    health: () => {
      const st = streams.status(); const now = Date.now();
      const syncStale = cfg.sharkConfigured && now - state.lastSyncOk > cfg.SHARK_SYNC_SECONDS * 3000;
      return { dataFresh: !syncStale && !st.marketStream.stale, exchangeSyncAt: state.lastSyncOk ? new Date(state.lastSyncOk).toISOString() : null, exchangeConfigured: cfg.sharkConfigured, liveFeed: st.marketStream.connected && !st.marketStream.stale };
    },
  };
  const { app, sessionMiddleware } = createApp(cfg, db, ctx);
  const server = http.createServer(app);
  const ws = attachWs(server, { cfg, db, sessionMiddleware, streams, health: ctx.health });
  ctx.broadcast = ws.broadcast; ctx.kick = ws.kick;

  streams.on('mark', () => ws.broadcast());
  let syncing = false, queued = false, first = true;
  async function sync() {
    if (!cfg.sharkConfigured) return;
    if (syncing) { queued = true; return; }
    syncing = true;
    try {
      await syncOnce(db, client, { backfill: first });
      first = false; state.lastSyncOk = Date.now(); state.lastSyncError = null;
      const syms = (await db.query(`SELECT DISTINCT symbol FROM exchange_positions WHERE status='OPEN'`)).rows.map((r) => r.symbol);
      streams.setSymbols(syms);
      ws.broadcast();
    } catch (e) {
      state.lastSyncError = e.message; console.error('[sync]', e.message, e.body ? JSON.stringify(e.body).slice(0, 200) : '');
      await setFeed(db, 'rest', false, e.message).catch(() => {});
    } finally { syncing = false; if (queued) { queued = false; setTimeout(sync, 2000); } }
  }
  let debounce = null;
  streams.on('account-event', () => { clearTimeout(debounce); debounce = setTimeout(sync, 1500); });
  const loop = setInterval(sync, cfg.SHARK_SYNC_SECONDS * 1000);
  streams.start();
  sync();

  server.listen(cfg.PORT, '127.0.0.1', () => console.log(`[enalisis-desk] listening on 127.0.0.1:${cfg.PORT} (exchange ${cfg.sharkConfigured ? 'configured' : 'NOT configured'})`));

  const shutdown = async (sig) => {
    console.log(`[enalisis-desk] ${sig}, shutting down`);
    clearInterval(loop); streams.stop(); ws.close();
    server.close(async () => { await db.end().catch(() => {}); process.exit(0); });
    setTimeout(() => process.exit(1), 10000).unref();
  };
  ['SIGINT', 'SIGTERM'].forEach((s) => process.on(s, () => shutdown(s)));
  process.on('unhandledRejection', (e) => console.error('[unhandledRejection]', e && e.message));
})().catch((e) => { console.error('[fatal]', e.message); process.exit(1); });
