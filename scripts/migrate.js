'use strict';
const { load } = require('../src/config');
const { createPool, migrate } = require('../src/db');
(async () => { const cfg = load(); const p = createPool(cfg); await migrate(p); await p.end(); console.log('migrations up to date'); })().catch((e) => { console.error(e.message); process.exit(1); });
