'use strict';
/**
 * Read-only Shark Exchange REST client.
 * Signing follows https://docs.sharkexchange.in : HMAC-SHA256 hex of the query string (GET)
 * or of the JSON body (POST/PUT/DELETE), sent as `signature` with the `api-key` header.
 * Only GET endpoints are exposed here on purpose (no trading, no wallet movement).
 * The API key/secret live only in this process. They are never logged or sent to browsers.
 */
const crypto = require('crypto');

class RateLimiter {
  constructor(perMinute) { this.max = perMinute; this.stamps = []; }
  async take() {
    for (;;) {
      const now = Date.now();
      this.stamps = this.stamps.filter((t) => now - t < 60000);
      if (this.stamps.length < this.max) { this.stamps.push(now); return; }
      await new Promise((r) => setTimeout(r, this.stamps[0] + 60000 - now + 25));
    }
  }
}

class SharkClient {
  constructor(cfg) {
    this.base = cfg.SHARK_API_BASE.replace(/\/+$/, '');
    this.key = cfg.SHARK_API_KEY;
    this.secret = cfg.SHARK_API_SECRET;
    this.limiter = new RateLimiter(50); // exchange limit is 60/min for read endpoints
    this.clockOffsetMs = 0;
  }

  sign(data) { return crypto.createHmac('sha256', this.secret).update(data).digest('hex'); }

  _now() { return String(Date.now() + this.clockOffsetMs); }

  async get(endpoint, params = {}, { retry = 1 } = {}) {
    if (!this.key || !this.secret) throw new Error('Shark API credentials are not configured');
    await this.limiter.take();
    const q = new URLSearchParams({ ...params, timestamp: this._now() }).toString();
    const res = await fetch(`${this.base}${endpoint}?${q}`, {
      method: 'GET',
      headers: { 'api-key': this.key, signature: this.sign(q), accept: 'application/json' },
      signal: AbortSignal.timeout(15000),
    });
    const date = res.headers.get('date');
    if (date) { const t = Date.parse(date); if (Number.isFinite(t)) this.clockOffsetMs = t - Date.now(); }
    const text = await res.text();
    let body; try { body = text ? JSON.parse(text) : null; } catch (_) { body = text; }
    if (!res.ok) {
      // 4008 = timestamp rejected: resync clock from the Date header once and retry
      if (retry > 0 && /4008|timestamp/i.test(typeof body === 'string' ? body : JSON.stringify(body))) {
        return this.get(endpoint, params, { retry: retry - 1 });
      }
      const err = new Error(`Shark ${endpoint} -> HTTP ${res.status}`);
      err.status = res.status;
      err.body = typeof body === 'string' ? body.slice(0, 300) : body; // never contains our credentials
      throw err;
    }
    return body;
  }

  /** Authenticated POST/PUT used ONLY for the listen-key lifecycle of the read-only user stream. */
  async listenKeyRequest(method, path) {
    if (!['POST', 'PUT'].includes(method)) throw new Error('method not allowed');
    await this.limiter.take();
    const params = { timestamp: this._now() };
    const body = JSON.stringify(params);
    const res = await fetch(`${this.base}${path}`, {
      method,
      headers: { 'api-key': this.key, signature: this.sign(body), 'content-type': 'application/json' },
      body,
      signal: AbortSignal.timeout(15000),
    });
    const text = await res.text();
    let json; try { json = text ? JSON.parse(text) : null; } catch (_) { json = text; }
    if (!res.ok) { const e = new Error(`listen-key ${method} -> HTTP ${res.status}`); e.status = res.status; e.body = json; throw e; }
    return json;
  }
}

const rows = (b) => (Array.isArray(b) ? b : Array.isArray(b && b.data) ? b.data : []);
module.exports = { SharkClient, rows, RateLimiter };
