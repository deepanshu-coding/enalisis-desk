'use strict';
require('dotenv').config();
const { z } = require('zod');

const schema = z.object({
  NODE_ENV: z.string().default('production'),
  PORT: z.coerce.number().default(3000),
  PUBLIC_ORIGIN: z.string().url(),
  SESSION_SECRET: z.string().min(32, 'SESSION_SECRET must be at least 32 chars'),
  DATABASE_URL: z.string().min(1),
  PG_POOL_MAX: z.coerce.number().default(15),
  SHARK_API_BASE: z.string().url().default('https://api.sharkexchange.in'),
  SHARK_API_KEY: z.string().default(''),
  SHARK_API_SECRET: z.string().default(''),
  SHARK_PUBLIC_WS: z.string().default('https://fawss.sharkexchange.in/'),
  SHARK_PRIVATE_WS: z.string().default(''),
  SHARK_LISTENKEY_PATH: z.string().default('/v1/retail/listen-key'),
  SHARK_SYNC_SECONDS: z.coerce.number().min(10).default(30),
  SHARK_STALE_SECONDS: z.coerce.number().min(15).default(90),
  SHARK_EXTRA_SYMBOLS: z.string().default(''),
});

function load(env = process.env) {
  const parsed = schema.safeParse(env);
  if (!parsed.success) {
    const msg = parsed.error.issues.map((i) => `${i.path.join('.')}: ${i.message}`).join('; ');
    throw new Error(`Invalid configuration: ${msg}`);
  }
  const c = parsed.data;
  return {
    ...c,
    isProd: c.NODE_ENV === 'production',
    sharkConfigured: Boolean(c.SHARK_API_KEY && c.SHARK_API_SECRET),
    extraSymbols: c.SHARK_EXTRA_SYMBOLS.split(',').map((s) => s.trim().toUpperCase()).filter(Boolean),
  };
}
module.exports = { load };
