import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import test, { type TestContext } from 'node:test';
import { createRedisFetch } from './helpers/fake-upstash-redis.mts';
import rpc from '../api/infrastructure/v1/[rpc].ts';
import bootstrap from '../api/bootstrap.js';
import { BOOTSTRAP_CACHE_KEYS } from '../shared/bootstrap-tier-keys.js';
import { sanitizeBootstrapValue as edgeSanitize } from '../api/_bootstrap-public-payload.js';

const PATH = 'https://api.koreamonitor.test/api/infrastructure/v1/get-bootstrap-data';

async function setup(t: TestContext) {
  for (const [name, value] of Object.entries({
    UPSTASH_REDIS_REST_URL: 'https://redis.test', UPSTASH_REDIS_REST_TOKEN: 'fixture',
    VERCEL_ENV: 'preview', VERCEL_GIT_COMMIT_SHA: 'abcdef123456', BOOTSTRAP_R2_SHADOW_MEASURE: '0',
  })) {
    const previous = process.env[name]; process.env[name] = value;
    t.after(() => { if (previous === undefined) delete process.env[name]; else process.env[name] = previous; });
  }
  const rateRedis = createRedisFetch({});
  const warnings: string[] = [];
  t.mock.method(console, 'warn', (...args: unknown[]) => warnings.push(args.map(String).join(' ')));
  t.after(() => assert.ok(warnings.every(line => !line.includes('[rate-limit]')), warnings.join('\n')));
  const values = new Map<string, unknown>();
  const reads: string[] = [];
  const origins = new Set<string>();
  t.after(() => assert.ok([...origins].every(origin => origin === 'https://redis.test')));
  t.mock.method(globalThis, 'fetch', async (input: RequestInfo | URL, init?: RequestInit) => {
    const origin = new URL(input instanceof Request ? input.url : String(input)).origin;
    origins.add(origin);
    assert.equal(origin, 'https://redis.test');
    const commands = JSON.parse(String(init?.body));
    if (!Array.isArray(commands[0]) || commands.some(([op]: string[]) => op !== 'GET')) {
      return rateRedis.fetchImpl(input, init);
    }
    return Response.json(commands.map(([op, key]: string[]) => {
      if (op !== 'GET') return { result: 1 };
      reads.push(key);
      return { result: values.has(key) ? JSON.stringify(values.get(key)) : null };
    }));
  });
  const token = 'wms_test-browser-session';
  const request = (query: string) => rpc(new Request(PATH + query, { headers: { 'X-KoreaMonitor-Key': token, Origin: 'http://localhost:3000' } }));
  return { values, reads, request };
}

test('session RPC rejects unbounded and ambiguous selectors before reading seeds', async t => {
  const { request, reads } = await setup(t);
  for (const query of ['', '?tier=unknown', '?keys=insights&keys=forecasts', '?tier=fast&keys=insights', '?keys=not-a-key', '?keys=insights&keys=not-a-key']) {
    const response = await request(query);
    assert.equal(response.status, 400, query || 'empty request');
  }
  assert.deepEqual(reads, []);
});

test('explicit MCP insights request preserves JSON-string response and raw seed reads', async t => {
  const { request, reads, values } = await setup(t);
  values.set(BOOTSTRAP_CACHE_KEYS.insights, { headlines: ['fixture'] });
  const response = await request('?keys=insights');
  assert.equal(response.status, 200);
  const body = await response.json();
  assert.deepEqual(JSON.parse(body.data.insights), { headlines: ['fixture'] });
  assert.deepEqual(reads, [BOOTSTRAP_CACHE_KEYS.insights]);
});

test('several fast/slow keys are served together; on-demand keys still go one at a time', async t => {
  const { request, reads, values } = await setup(t);
  values.set(BOOTSTRAP_CACHE_KEYS.insights, { headlines: ['fixture'] });
  const response = await request('?keys=insights&keys=wildfires&keys=insights');
  assert.equal(response.status, 200);
  const body = await response.json();
  assert.deepEqual(Object.keys(body.data), ['insights']);
  assert.deepEqual(body.missing, ['wildfires']);
  assert.deepEqual(reads.toSorted(), [BOOTSTRAP_CACHE_KEYS.insights, BOOTSTRAP_CACHE_KEYS.wildfires].toSorted());

  reads.length = 0;
  const onDemand = await request('?keys=insights&keys=marketCorrelationSeries');
  assert.equal(onDemand.status, 400);
  assert.deepEqual(reads, []);
  assert.equal((await request('?keys=marketCorrelationSeries')).status, 200);
});

// ── IMF WEO datasets: validated on the RPC path too (#8514 follow-up) ──────
// api/bootstrap.js validates imfMacro/imfGrowth/imfLabor/imfExternal before
// serving them; this RPC reads the same seeds and must not hand a malformed
// snapshot to MCP/session callers. The RPC is gateway no-store, so a
// malformed dataset is reported `missing`, exactly as bootstrap does.
const IMF_FIELDS = { imfMacro: 'inflationPct', imfGrowth: 'realGdpGrowthPct', imfLabor: 'unemploymentPct', imfExternal: 'exportsUsd' } as const;

test('RPC sends a structurally malformed IMF dataset to missing', async t => {
  const { request, values } = await setup(t);
  for (const [key, field] of Object.entries(IMF_FIELDS)) {
    for (const value of [
      {},
      [],
      { countries: {} },
      { countries: [] },
      { countries: { UA: { [field]: 1 } }, fallback: true },
      { countries: { UA: { [field]: 1 } }, error: 'offline' },
      { countries: { UA: { [field]: 1 } }, dataAvailable: false },
      { countries: { UA: { [field]: 'bad' } } },
    ]) {
      values.set(BOOTSTRAP_CACHE_KEYS[key], value);
      const response = await request('?keys=' + key);
      assert.equal(response.status, 200);
      assert.deepEqual(await response.json(), { data: {}, missing: [key] }, `${key} ${JSON.stringify(value)}`);
    }
  }
});

test('RPC drops malformed IMF country rows individually and serves the rest unchanged', async t => {
  const { request, values } = await setup(t);
  for (const [key, field] of Object.entries(IMF_FIELDS)) {
    const good = { [field]: 1, year: 2026, extraField: 'kept' };
    values.set(BOOTSTRAP_CACHE_KEYS[key], {
      countries: {
        UA: good,
        AE: { [field]: 2 },
        XX: { [field]: 'bad' },
        YY: null,
        ZZ: { [field]: '1e999' },
        QQ: { [field]: 3, year: 1776.5 },
        WW: { year: 2026 },
        lower: { [field]: 4 },
      },
      seededAt: '2026-09-01T00:00:00Z',
    });
    const body = await (await request('?keys=' + key)).json();
    assert.deepEqual(body.missing, [], key);
    assert.deepEqual(JSON.parse(body.data[key]), {
      countries: { UA: good, AE: { [field]: 2 } },
      seededAt: '2026-09-01T00:00:00Z',
    }, key);
  }
});

test('RPC serves a well-formed IMF dataset exactly as seeded, matching public bootstrap', async t => {
  const { request, values } = await setup(t);
  for (const [key, field] of Object.entries(IMF_FIELDS)) {
    const repaired = { countries: { UA: { [field]: 1, year: 2026 } }, seededAt: '2026-09-01T00:00:00Z' };
    values.set(BOOTSTRAP_CACHE_KEYS[key], repaired);
    const body = await (await request('?keys=' + key)).json();
    assert.deepEqual(JSON.parse(body.data[key]), repaired, key);
    // IMF keys are on-demand, served per key: RPC and public bootstrap agree.
    const publicBody = await (await bootstrap(new Request(`https://api.koreamonitor.test/api/bootstrap?keys=${key}&public=1`))).json();
    assert.deepEqual(JSON.parse(body.data[key]), publicBody.data[key], key);
  }
});

test('fast and slow selectors stay within their tier; missing values retain their names', async t => {
  const { request, reads } = await setup(t);
  for (const tier of ['fast', 'slow']) {
    reads.length = 0;
    const response = await request('?tier=' + tier);
    assert.equal(response.status, 200);
    const body = await response.json();
    assert.deepEqual(body.data, {});
    assert.ok(body.missing.length > 0);
    assert.ok(!body.missing.includes('pipelinesGas'));
    assert.ok(reads.every(key => !key.startsWith('preview:')));
  }
});
