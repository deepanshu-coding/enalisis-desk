# Enalisis Desk Dashboard

Private, **read-only** partner monitoring dashboard for one centralized Shark Exchange account.
No order placement, deposits, withdrawals or exchange account management exist anywhere in this code
(the exchange client only exposes GET requests, plus the listen-key calls used to open the read-only user stream).

## Accounting methodology (as you defined it)
| Partner sees | Computed as |
|---|---|
| Investment | Set by admin (every change is ledgered) |
| Realized P/L | Exchange realized profit **minus fees** from trades on/after the partner's *Trade History* start date **+ admin realized adjustment** |
| Unrealized P/L | Mark-price P/L of open positions opened on/after the *Open Positions* start date **+ admin unrealized adjustment** |
| Total P/L | Realized + Unrealized |
| Wallet balance | Investment + Realized + admin wallet adjustment |
| Estimated wealth | Wallet balance + Unrealized |

* The last two rows (wallet / wealth composition) and "realized = profit − fees" are **my defaults, not yet confirmed by you.**
  They live in one place: `src/calc.js` (+ `exchangeRealized` in `src/engine.js`). Tell me if you want them different.
* Cards show the exchange part and the admin-adjustment part separately, so every number is traceable.
* Money uses exact integer arithmetic (4 decimals). Currency symbol is `CURRENCY` in `public/js/common.js` (₹, since margin asset is INR).
* Partners see **all** account activity after their start date (your decision). Be aware that trade sizes can hint at the account size.

## What is verified vs. not
Verified from `docs.sharkexchange.in`: base URL, `api-key` + `signature` (HMAC-SHA256 of query string / JSON body), rate limits (60/min),
`GET /v1/positions/{OPEN|CLOSED|LIQUIDATED}`, `GET /v1/order/open-orders`, `GET /v1/order/order-history`, `GET /v1/user-data/trade-history`,
`GET /v1/wallet/futures-wallet/details`, listen key `POST|PUT|DELETE /v1/retail/listen-key`, public Socket.IO `https://fawss.sharkexchange.in/`
(`subscribe` + `markPriceUpdate`), authenticated Socket.IO base `https://fawss-uds.sharkexchange.in/auth-stream` with namespace `/auth-stream/<listenKey>`.
The list endpoints return plain arrays, so history is paged by `endTimestamp` (newest to oldest).
**Not visible to me:** the event *names* the authenticated stream emits. The dashboard therefore treats *any* event as a signal to re-sync from REST
(the database stays the source of truth), and the admin "Exchange feed" page lists the event names it has seen.
* Nothing here has been run against your real account (no keys on my side). Run `npm run probe` first, then compare one partner's numbers with the exchange before sharing.
* Unrealized P/L is computed from entry price, quantity and mark price in the pair's quote currency (fine for INR pairs; USDT pairs would need a conversion rate).
* Realized profit and fees come from trade-history in the account's reporting currency; the probe prints the sample keys so you can confirm.

## Security design
Argon2id hashes · server-side sessions in PostgreSQL, fixed 24 h lifetime, rotated on login · HttpOnly + Secure + SameSite=Strict cookie ·
CSRF token + Origin check on every write · login rate limits (per IP+account and per IP) + Nginx limits · strict CSP (no inline script/style), HSTS, no `innerHTML` anywhere ·
parameterized SQL only · role checks server-side; the partner id always comes from the session, never from the request ·
date limits are in the SQL `WHERE` of every partner query (positions, orders, trades and the realized/unrealized sums) and the WebSocket sends only that partner's own snapshot ·
suspending a partner deletes their sessions and closes their sockets · adjustment ledger and audit log are append-only (DB triggers reject UPDATE/DELETE) ·
exchange secret exists only in `.env` on the server.

## Install (Windows 11 server)
1. Install Node.js 20+, PostgreSQL 16, Nginx for Windows (`C:\nginx`), NSSM. Create DB + user:
   `CREATE USER enalisis WITH PASSWORD '...'; CREATE DATABASE enalisis_desk OWNER enalisis;`
2. `copy .env.example .env` and fill it (`SESSION_SECRET`, `DATABASE_URL`, `PUBLIC_ORIGIN`, `SHARK_API_KEY/SECRET`, `ADMIN_ID/ADMIN_PASSWORD`).
   Use a **read-only API key** (no trade permission) and, if the exchange allows, whitelist your PC's IP.
3. `npm ci && npm run migrate && npm run create-admin` then **delete `ADMIN_PASSWORD` from `.env`**.
4. `npm run probe` (see above).
5. HTTPS: either Option A (certificate + port 443 forward) or Option B (Cloudflare Tunnel to `127.0.0.1:8080`) in `deploy/nginx.conf`.
6. `powershell -ExecutionPolicy Bypass -File deploy\install-windows.ps1` (services start at boot and restart on crash, daily `pg_dump` at 03:00 with 30-day retention, health check every 2 min, logs in `logs\`).
7. Copy `backups\` to another disk/cloud regularly; a PC failure otherwise loses everything.

## Using it
Open the public URL. Admin signs in with the Admin ID, partners with their email. Admin → *Add partner*, set investment and the three start dates
(empty = that section stays hidden). Adjust wallet/realized/unrealized with +/− and a reason; each change appears in the ledger with before/after values.

## Tests
`TEST_DATABASE_URL=postgres://user:pw@127.0.0.1:5432/enalisis_test npm test` (use a throw-away DB: tests drop the schema).
Covers calculations, start-date filtering, partner isolation, ledger immutability, login/CSRF/RBAC, rate limiting, WebSocket auth, suspension.

## Logo
`public/logo.svg` was traced from the PNG you sent (98.6 % pixel overlap, colors #202B38 / #086DDA). Because it is your trademark,
replace it with your original vector file when you have it; `favicon.svg` is the same paths cropped to the "A" mark (`favicon.ico`, PNGs generated from it).
