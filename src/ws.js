'use strict';
/** Authenticated user WebSocket. Each socket is bound to the partner id in the SERVER-SIDE session. */
const { WebSocketServer } = require('ws');
const { partnerSnapshot } = require('./engine');

function attachWs(server, { cfg, db, sessionMiddleware, streams, health }) {
  const wss = new WebSocketServer({ noServer: true, maxPayload: 1024 });
  const byPartner = new Map(); // partnerId -> Set<ws>
  const admins = new Set();

  server.on('upgrade', (req, socket, head) => {
    if (req.url.split('?')[0] !== '/ws') return socket.destroy();
    if (req.headers.origin !== cfg.PUBLIC_ORIGIN) { socket.write('HTTP/1.1 403 Forbidden\r\n\r\n'); return socket.destroy(); }
    const res = { getHeader() {}, setHeader() {}, end() {} };
    sessionMiddleware(req, res, async () => {
      const s = req.session;
      if (!s || !s.role) { socket.write('HTTP/1.1 401 Unauthorized\r\n\r\n'); return socket.destroy(); }
      if (s.role === 'partner') {
        const p = await db.query('SELECT status FROM partners WHERE id=$1', [s.uid]);
        if (!p.rows[0] || p.rows[0].status !== 'active') { socket.write('HTTP/1.1 401 Unauthorized\r\n\r\n'); return socket.destroy(); }
      }
      wss.handleUpgrade(req, socket, head, (ws) => { ws.role = s.role; ws.uid = s.uid; ws.alive = true; wss.emit('connection', ws); });
    });
  });

  wss.on('connection', (ws) => {
    const set = ws.role === 'partner' ? (byPartner.get(ws.uid) || byPartner.set(ws.uid, new Set()).get(ws.uid)) : admins;
    set.add(ws);
    ws.on('pong', () => { ws.alive = true; });
    ws.on('close', () => { set.delete(ws); if (ws.role === 'partner' && !set.size) byPartner.delete(ws.uid); });
    ws.on('error', () => {});
    ws.on('message', () => {}); // client never sends data
    sendTo(ws);
  });

  async function sendTo(ws) {
    if (ws.readyState !== 1) return;
    try {
      if (ws.role === 'partner') ws.send(JSON.stringify({ type: 'snapshot', data: await partnerSnapshot(db, ws.uid, streams.marks, health()) }));
      else ws.send(JSON.stringify({ type: 'refresh' }));
    } catch (e) { console.error('[ws] send failed', e.message); }
  }

  let timer = null;
  function broadcast() {
    if (timer) return;
    timer = setTimeout(async () => {
      timer = null;
      for (const set of byPartner.values()) for (const ws of set) await sendTo(ws);
      for (const ws of admins) await sendTo(ws);
    }, 1000);
  }
  function kick(partnerId) { (byPartner.get(String(partnerId)) || []).forEach((ws) => ws.close(4001, 'suspended')); }

  const hb = setInterval(() => {
    for (const ws of wss.clients) { if (!ws.alive) { ws.terminate(); continue; } ws.alive = false; ws.ping(); }
  }, 30000);
  const close = () => { clearInterval(hb); wss.close(); };
  return { broadcast, kick, close, count: () => wss.clients.size };
}
module.exports = { attachWs };
