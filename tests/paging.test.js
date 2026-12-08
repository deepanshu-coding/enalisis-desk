'use strict';
const test = require('node:test');
const assert = require('node:assert');
const { fetchPaged } = require('../src/shark/sync');

test('pages backwards by endTimestamp over array responses', async () => {
  const all = Array.from({ length: 250 }, (_, i) => ({ id: 250 - i, time: new Date(1_800_000_000_000 - i * 60_000).toISOString() })); // newest first
  const calls = [];
  const client = { get: async (_e, p) => { calls.push(p); const end = p.endTimestamp ? Number(p.endTimestamp) : Infinity;
    return all.filter((r) => Date.parse(r.time) <= end).slice(0, Number(p.pageSize)); } };
  const got = await fetchPaged(client, '/x', {}, { maxPages: 10 });
  assert.strictEqual(got.length, 250); assert.strictEqual(new Set(got.map((r) => r.id)).size, 250); assert.strictEqual(calls.length, 3);
  const cut = await fetchPaged(client, '/x', {}, { maxPages: 10, cutoffMs: Date.parse(all[120].time) });
  assert.ok(cut.length >= 121 && cut.length <= 200);
});
