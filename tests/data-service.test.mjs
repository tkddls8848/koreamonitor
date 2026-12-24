import test from 'node:test';
import assert from 'node:assert/strict';
import { copyFile, mkdtemp, readdir, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { renderDocument } from '../scripts/data-service/api-catalog.mjs';
import { createBackup, verifyBackup } from '../scripts/data-service/backup.mjs';
import { buildCatalog } from '../scripts/data-service/catalog.mjs';
import { namesKey, reach, writtenKeys } from '../scripts/data-service/links.mjs';
import { readDatasets } from '../scripts/data-service/read.mjs';
import { DEFAULT_COLLECTORS } from '../scripts/personal-collect.mjs';

const catalog = buildCatalog();

test('catalog tracks the active scheduler, RPCs and registered data without credentials', () => {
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

test('catalog links datasets to the path, collector, host and key name the code shows', () => {
  const dataset = name => catalog.datasets.find(row => row.name === name);
  const cameras = dataset('roadCctv');
  assert.ok(cameras.apiPaths.includes('/api/infrastructure/v1/list-road-cameras'));
  assert.deepEqual(cameras.writers.map(row => row.collector), ['road-cctv']);
  assert.deepEqual(cameras.writers[0].hosts, ['openapi.its.go.kr:9443', 'www.utic.go.kr']);
  assert.deepEqual(cameras.writers[0].keyNames, ['ITS_API_KEY', 'UTIC_API_KEY']);
  assert.ok(dataset('earthquakes').apiPaths.includes('/api/seismology/v1/list-earthquakes'));
  const bundled = dataset('climateDisasters').writers[0];
  assert.deepEqual([bundled.collector, bundled.section, bundled.intervalMinutes], ['bundle-climate', 'Disasters', 360]);
  assert.equal(dataset('koreaIncidentsUtic').onDemandSource, 'utic');
  const utic = catalog.onDemandSources.find(row => row.id === 'utic');
  assert.deepEqual([utic.keyName, utic.endpoints], ['UTIC_API_KEY', ['www.utic.go.kr/guide/imsOpenData.do']]);
});

test('static reading follows only referenced declarations and leaves unreadable links empty', async t => {
  const dir = await mkdtemp(join(tmpdir(), 'data-links-'));
  t.after(() => rm(dir, { recursive: true, force: true }));
  await writeFile(join(dir, 'shared.mjs'), `
    export const USED = 'https://used.test-provider.org/v1';
    export const UNUSED = 'https://unused.test-provider.org/v1';
    export const KEYS = Object.freeze({ one: 'a:one:v1', two: 'a:two:v1' });`);
  await writeFile(join(dir, 'seed.mjs'), `
    import { KEYS, USED } from './shared.mjs';
    // https://comment.test-provider.org
    runSeed('a', 'one', KEYS.one, () => fetch(USED, { headers: { k: process.env.SOME_API_KEY } }));
    writeExtraKey(makeKeyElsewhere());`);
  const found = reach(join(dir, 'seed.mjs'));
  assert.deepEqual([...found.hosts.keys()], ['used.test-provider.org']);
  assert.deepEqual([...found.env], ['SOME_API_KEY']);
  assert.deepEqual([...writtenKeys(found)].sort(), ['a:one:v1', 'seed-meta:a:one']);
  assert.ok(namesKey(new Set(['a:b:source:*']), 'a:b:source:x'));
  assert.ok(!namesKey(new Set(['a:*']), 'a:two:v1'));
});

test('the committed API catalog matches the code', async () => {
  const committed = await readFile(new URL('../docs/api-catalog.md', import.meta.url), 'utf8');
  assert.equal(committed.replaceAll('\r\n', '\n'), renderDocument(catalog), 'run `npm run generate`');
});

test('backup retakes a cut-off store copy, verifies the folder and leaves nothing behind on failure', async t => {
  const dir = await mkdtemp(join(tmpdir(), 'data-backup-'));
  t.after(() => rm(dir, { recursive: true, force: true }));
  const storeFile = join(dir, 'live.ndjson');
  const past = 1_000;
  await writeFile(storeFile, [
    { k: 'seismology:earthquakes:v1', t: 'string', v: '{}', e: null },
    { k: 'climate:disasters:v1', t: 'string', v: '{}', e: past },
  ].map(row => JSON.stringify(row) + '\n').join(''));
  let copies = 0;
  const cutOnce = async (from, to) => {
    copies += 1;
    if (copies === 1) await writeFile(to, (await readFile(from, 'utf8')).slice(0, -10));
    else await copyFile(from, to);
  };
  const options = { storeFile, personalDir: dir, historyFile: join(dir, 'none.sqlite'), catalog, delayMs: 0 };
  const result = await createBackup({ ...options, copy: cutOnce, now: new Date('2026-01-02T03:04:05.006Z') });
  assert.equal(copies, 2);
  assert.ok(result.folder.endsWith('2026-01-02T03-04-05.006Z'));
  assert.deepEqual([result.lines, result.readable, result.expired], [2, 2, 1]);
  await verifyBackup(result.folder);
  await writeFile(join(result.folder, 'store.ndjson'), 'changed\n');
  await assert.rejects(verifyBackup(result.folder), /hash mismatch/);

  await assert.rejects(createBackup({ ...options, attempts: 2, copy: (_from, to) => writeFile(to, '{'),
    now: new Date('2026-01-02T03:04:06.000Z') }), /partial line \(after 2 attempts\)/);
  assert.deepEqual(await readdir(join(dir, 'data-service/backups')), ['2026-01-02T03-04-05.006Z']);
});
