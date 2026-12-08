'use strict';
/**
 * Live feeds with auto-reconnect, subscription recovery and stale-data detection.
 *  - Public Socket.IO (verified): emit "subscribe" {params:["btcinr@markPrice"]}, event "markPriceUpdate" {s?,p,...}
 *  - Private user stream (UNVERIFIED endpoint/events - see README): any event just triggers an early REST re-sync.
 * One connection per feed for the whole app (never one per partner).
 */
const { io } = require('socket.io-client');
const { EventEmitter } = require('events');

class SharkStreams extends EventEmitter {
  constructor(cfg, client) {
    super();
    this.cfg = cfg; this.client = client;
    this.marks = new Map();            // SYMBOL -> { price, at }
    this.symbols = new Set(cfg.extraSymbols);
    this.pub = { socket: null, lastMsg: 0, connected: false, subscribed: new Set() };
    this.priv = { socket: null, lastMsg: 0, connected: false, lastError: null, events: new Map(), listenKey: null };
    this.timers = [];
  }

  start() {
    this._startPublic();
    if (this.cfg.sharkConfigured && this.cfg.SHARK_PRIVATE_WS) this._startPrivate().catch((e) => { this.priv.lastError = e.message; });
    this.timers.push(setInterval(() => this._watchdog(), 15000));
  }
  stop() { this.timers.forEach(clearInterval); [this.pub.socket, this.priv.socket].forEach((s) => s && s.disconnect()); }

  setSymbols(list) {
    list.forEach((s) => this.symbols.add(String(s).toUpperCase()));
    this._subscribePending();
  }

  _subscribePending() {
    const s = this.pub.socket; if (!s || !s.connected) return;
    const fresh = [...this.symbols].filter((x) => !this.pub.subscribed.has(x));
    if (!fresh.length) return;
    s.emit('subscribe', { params: fresh.map((x) => `${x.toLowerCase()}@markPrice`) });
    fresh.forEach((x) => this.pub.subscribed.add(x));
  }

  _startPublic() {
    const s = io(this.cfg.SHARK_PUBLIC_WS, { transports: ['websocket'], reconnectionDelay: 2000, reconnectionDelayMax: 30000, timeout: 10000 });
    this.pub.socket = s;
    s.on('connect', () => { this.pub.connected = true; this.pub.lastMsg = Date.now(); this.pub.subscribed.clear(); this._subscribePending(); });
    s.on('disconnect', () => { this.pub.connected = false; });
    s.on('connect_error', () => { this.pub.connected = false; });
    s.on('markPriceUpdate', (d) => {
      this.pub.lastMsg = Date.now();
      const sym = String(d.s || d.symbol || '').toUpperCase();
      const price = Number(d.p);
      if (sym && Number.isFinite(price)) { this.marks.set(sym, { price, at: Date.now() }); this.emit('mark', sym); }
    });
  }

  async _fetchListenKey() {
    const r = await this.client.listenKeyRequest('POST', this.cfg.SHARK_LISTENKEY_PATH);
    return r && (r.listenKey || r.data || r);
  }

  async _startPrivate() {
    this.priv.listenKey = await this._fetchListenKey();
    const key = typeof this.priv.listenKey === 'string' ? this.priv.listenKey : JSON.stringify(this.priv.listenKey);
    const base = this.cfg.SHARK_PRIVATE_WS.replace(/\/+$/, '');
    const s = io(`${base}/${key}`, { transports: ['websocket'], reconnectionDelay: 3000, reconnectionDelayMax: 60000, timeout: 10000, query: { listenKey: key } });
    this.priv.socket = s;
    s.on('connect', () => { this.priv.connected = true; this.priv.lastMsg = Date.now(); this.priv.lastError = null; });
    s.on('disconnect', () => { this.priv.connected = false; });
    s.on('connect_error', (e) => { this.priv.connected = false; this.priv.lastError = e.message; });
    s.onAny((event) => {
      this.priv.lastMsg = Date.now();
      this.priv.events.set(event, (this.priv.events.get(event) || 0) + 1);
      this.emit('account-event', event);
    });
    this.timers.push(setInterval(() => this.client.listenKeyRequest('PUT', this.cfg.SHARK_LISTENKEY_PATH).catch((e) => { this.priv.lastError = e.message; }), 25 * 60 * 1000));
  }

  _watchdog() {
    const stale = this.cfg.SHARK_STALE_SECONDS * 1000, now = Date.now();
    if (this.pub.socket && this.symbols.size && now - this.pub.lastMsg > stale) { this.pub.socket.disconnect(); this.pub.socket.connect(); }
  }

  status() {
    const stale = this.cfg.SHARK_STALE_SECONDS * 1000, now = Date.now();
    return {
      marketStream: { connected: this.pub.connected, stale: this.symbols.size > 0 && now - this.pub.lastMsg > stale, lastMessageAt: this.pub.lastMsg || null },
      accountStream: { configured: Boolean(this.cfg.SHARK_PRIVATE_WS), connected: this.priv.connected, lastMessageAt: this.priv.lastMsg || null, lastError: this.priv.lastError, eventsSeen: Object.fromEntries(this.priv.events) },
    };
  }
}
module.exports = { SharkStreams };
