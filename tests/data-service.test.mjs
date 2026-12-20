import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { buildCatalog } from '../scripts/data-service/catalog.mjs';
import { readDatasets } from '../scripts/data-service/read.mjs';
import { DEFAULT_COLLECTORS } from '../scripts/personal-collect.mjs';

test('catalog tracks the active scheduler, RPCs and registered data without credentials', () => {
  const catalog = buildCatalog();
  assert.ok(catalog.routeTemplates.includes('/api/health'));
  assert.ok(catalog.providers.some(source => source.host === 'api.imd.gov.in'));
  assert.deepEqual(catalog.collectors.map(row => row.name), DEFAULT_COLLECTORS);
  assert.ok(catalog.rpc.some(row => row.method === 'GET' && row.path === '/api/world-overview/v1/get-alerts'));
  assert.ok(catalog.datasets.some(row => row.name === 'alerts' && row.key === 'alerts:v1'));
  assert.equal(new Set(catalog.rpc.map(row => row.method + row.path)).size, catalog.rpc.length);
  assert.doesNotMatch(JSON.stringify(catalog), /https?:\/\/|[?&](?:key|token)=/i);
});

test('offline export preserves historical records, excludes private state and fails on missing data', async t => {
  const dir = await mkdtemp(join(tmpdir(), 'data-reader-'));
  t.after(() => rm(dir, { recursive: true, force: true }));
  const file = join(dir, 'store.ndjson');
  const catalog = { version: 1, datasets: [{ name: 'alerts', key: 'alerts:v1' }, { name: 'other', key: 'other:v1' }] };
  const value = JSON.stringify({ title: 'line\u2028break', text: 'x'.repeat(100_000) });
  const rows = [{ k: 'owner:state', v: 'private' }, { k: 'alerts:v1', t: 'string', e: 1, v: value }];
  await writeFile(file, rows.map(row => JSON.stringify(row)).join('\n') + '\n');
  const read = names => Array.fromAsync(readDatasets(file, catalog, names));
  assert.deepEqual(await read(['alerts']), [{ name: 'alerts', key: 'alerts:v1', type: 'string', expiresAt: 1, value }]);
  await assert.rejects(read(['owner:state']), /Unknown/);
  await assert.rejects(read(['other']), /missing/);
  await assert.rejects(read([]), /Select/);
  await writeFile(file, 'corrupt\n');
  await assert.rejects(read(['alerts']), /Invalid snapshot/);
});
