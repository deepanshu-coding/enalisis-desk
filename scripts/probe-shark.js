'use strict';
/**
 * Verifies the Shark connections against YOUR account and prints only status/shape (never keys or balances).
 *   npm run probe
 * Use the output to confirm / correct SHARK_PRIVATE_WS and SHARK_LISTENKEY_PATH in .env.
 */
const { load } = require('../src/config');
const { SharkClient, rows } = require('../src/shark/client');
const { io } = require('socket.io-client');
const cfg = load(); const c = new SharkClient(cfg);
const shape = (b) => (Array.isArray(b) ? `array(${b.length})` : b && typeof b === 'object' ? `object{${Object.keys(b).slice(0, 12).join(',')}}` : typeof b);
const step = async (name, fn) => { try { console.log(`OK   ${name}: ${await fn()}`); } catch (e) { console.log(`FAIL ${name}: ${e.message}${e.body ? ' ' + JSON.stringify(e.body).slice(0, 160) : ''}`); } };

(async () => {
  console.log('--- REST (documented endpoints) ---');
  await step('GET /v1/positions/OPEN', async () => shape(await c.get('/v1/positions/OPEN', { pageSize: '5', sortOrder: 'desc' })));
  await step('GET /v1/order/open-orders', async () => shape(await c.get('/v1/order/open-orders', { pageSize: '5' })));
  await step('GET /v1/order/order-history', async () => shape(await c.get('/v1/order/order-history', { pageSize: '5' })));
  await step('GET /v1/user-data/trade-history', async () => { const b = await c.get('/v1/user-data/trade-history', { pageSize: '5' }); return `${shape(b)} sampleKeys=${Object.keys(rows(b)[0] || {}).join(',')}`; });
  await step('GET /v1/wallet/futures-wallet/details', async () => shape(await c.get('/v1/wallet/futures-wallet/details')));

  console.log('--- Public market stream ---');
  await new Promise((res) => {
    const s = io(cfg.SHARK_PUBLIC_WS, { transports: ['websocket'], timeout: 8000, reconnection: false });
    const t = setTimeout(() => { console.log('FAIL public stream: no markPriceUpdate within 12s'); s.close(); res(); }, 12000);
    s.on('connect', () => s.emit('subscribe', { params: ['btcinr@markPrice'] }));
    s.on('connect_error', (e) => { console.log('FAIL public stream connect:', e.message); clearTimeout(t); res(); });
    s.on('markPriceUpdate', (d) => { console.log('OK   public stream markPriceUpdate keys:', Object.keys(d).join(',')); clearTimeout(t); s.close(); res(); });
  });

  console.log('--- Private user stream (docs: namespace /auth-stream/<listenKey>) ---');
  let key = null;
  await step(`POST ${cfg.SHARK_LISTENKEY_PATH}`, async () => { const r = await c.listenKeyRequest('POST', cfg.SHARK_LISTENKEY_PATH); key = r && (r.listenKey || r.data || r); return `response ${shape(r)}`; });
  if (key && typeof key === 'string' && cfg.SHARK_PRIVATE_WS) {
    const base = cfg.SHARK_PRIVATE_WS.replace(/\/+$/, '');
    const variants = [[`${base}/${key}`, {}], [base, { query: { listenKey: key } }], [base, { auth: { listenKey: key } }]];
    for (const [u, o] of variants) {
      await new Promise((res) => {
        const s = io(u, { transports: ['websocket'], timeout: 8000, reconnection: false, ...o });
        const seen = new Set(); const t = setTimeout(() => { console.log(`${seen.size ? 'OK  ' : 'INFO'} private ${u.replace(key, '<listenKey>')} ${Object.keys(o).join('') || 'path'}: connected=${s.connected} events=[${[...seen]}]`); s.close(); res(); }, 15000);
        s.onAny((e) => seen.add(e)); s.on('connect_error', (e) => { console.log(`FAIL private ${u.replace(key, '<listenKey>')} ${Object.keys(o).join('') || 'path'}: ${e.message}`); clearTimeout(t); res(); });
      });
    }
  }
  console.log('\nDone. Anything marked FAIL/INFO for the private stream means the dashboard will rely on REST polling (still correct, a few seconds slower).');
  process.exit(0);
})();
