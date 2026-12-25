import assert from 'node:assert/strict';
import { afterEach, test } from 'node:test';
import { createDisplacementServiceRoutes } from '../src/generated/server/koreamonitor/displacement/v1/service_server.ts';
import { displacementHandler } from '../server/koreamonitor/displacement/v1/handler.ts';
import { __resetKeyPrefixCacheForTests } from '../server/_shared/redis.ts';
import { serverOptions } from '../server/gateway.ts';
import { installRedis } from './helpers/fake-upstash-redis.mts';
import { isPublicSharedRpcRequest } from '../src/shared/public-rpc-cache.ts';
import { parsePanamaText } from '../scripts/lib/border-authorized-reports.mjs';

const route = createDisplacementServiceRoutes(displacementHandler, serverOptions).find(r => r.path.endsWith('/get-cross-border-movements'))!;
const originalFetch = globalThis.fetch;
const originalEnv = { ...process.env };
afterEach(() => {
  globalThis.fetch = originalFetch;
  for (const key of Object.keys(process.env)) if (!(key in originalEnv)) delete process.env[key];
  Object.assign(process.env, originalEnv);
  __resetKeyPrefixCacheForTests();
});
const url = 'https://koreamonitor.test/api/displacement/v1/get-cross-border-movements';

test('cached RPC returns a filtered source figure and tolerates another source failure without provider fetches', async () => {
  for (const key of ['LOCAL_API_MODE', 'VERCEL_ENV', 'VERCEL_GIT_COMMIT_SHA']) delete process.env[key];
  __resetKeyPrefixCacheForTests();
  const redis = installRedis({ 'displacement:border-uk:v1': { _seed: { fetchedAt: Date.now() - 1000 }, data: {
    routes: [{ id: 'english-channel', name: 'Channel', kind: 'arrival', measure: 'daily', countryCode: 'GB', asOf: new Date(Date.now() - 86400000).toISOString().slice(0, 10), latestCount: 0, last7Days: 0, last30Days: 0 }],
  } } });
  globalThis.fetch = async (input, init) => {
    assert.equal(new URL(String(input)).hostname, 'redis.example');
    return redis.fetchImpl(input, init);
  };
  const response = await route.handler(new Request(`${url}?country_code=gb&route=english-channel`));
  assert.equal(response.status, 200);
  const data = await response.json();
  assert.equal(data.movements.length, 1);
  assert.equal(data.movements[0].count, 0);
  assert.equal(data.movements[0].last30Days, 0);
  assert.equal(data.movements[0].source, 'UK Home Office');
  assert.equal(data.sources.find(s => s.id === 'cbp').status, 'unavailable');
  const empty = await (await route.handler(new Request(`${url}?country_code=US`))).json();
  assert.equal(empty.dataAvailable, true);
  assert.deepEqual(empty.movements, []);
  assert.equal((await route.handler(new Request(`${url}?country_code=GBR`))).status, 400);
  assert.equal((await route.handler(new Request(`${url}?route=${'x'.repeat(121)}`))).status, 400);
});

test('only the unfiltered aggregate is shared publicly', () => {
  assert.equal(isPublicSharedRpcRequest(`${url}?public=1`), true);
  assert.equal(isPublicSharedRpcRequest(`${url}?public=1&country_code=GB`), false);
  assert.equal(isPublicSharedRpcRequest(`${url}?public=1&route=english-channel`), false);
});


test('country filter accepts letter shape without claiming ISO assignment validation', async () => {
  const now = Date.now();
  const asOf = new Date(now - 86400000).toISOString().slice(0, 10);
  const redis = installRedis({ 'displacement:border-uk:v1': { _seed: { fetchedAt: now }, data: { routes: [{ id: 'english-channel', kind: 'arrival', measure: 'daily', countryCode: 'GB', latestCount: 0, asOf }] } } });
  globalThis.fetch = redis.fetchImpl;
  assert.equal((await route.handler(new Request(`${url}?country_code=gB`))).status, 200);
  const unknown = await route.handler(new Request(`${url}?country_code=ZZ`));
  assert.equal(unknown.status, 200);
  assert.deepEqual((await unknown.json()).movements, []);
  assert.equal((await route.handler(new Request(`${url}?country_code=123`))).status, 400);
});
