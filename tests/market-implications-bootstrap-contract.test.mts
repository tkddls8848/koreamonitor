import assert from 'node:assert/strict';
import test, { type TestContext } from 'node:test';
import { createRedisFetch } from './helpers/fake-upstash-redis.mts';
import rpc from '../api/infrastructure/v1/[rpc].ts';
import intelligence from '../api/intelligence/v1/[rpc].ts';
import bootstrap from '../api/bootstrap.js';
import { listMarketImplications } from '../server/worldmonitor/intelligence/v1/list-market-implications.ts';
const PATH = 'https://api.worldmonitor.app/api/infrastructure/v1/get-bootstrap-data';
const SEED = 'intelligence:market-implications:v1';
const fixture = { cards: [{ ticker: 'SYNTH', title: 'premium-fixture-only', risk_caveat: 'test risk' }], generatedAt: '2026-09-11T00:00:00Z' };
async function setup(t: TestContext) {
  for (const [name, value] of Object.entries({
    IRAN_EVENTS_ENABLED: 'false',
    UPSTASH_REDIS_REST_URL: 'https://redis.test', UPSTASH_REDIS_REST_TOKEN: 'fixture',
    VERCEL_ENV: 'production', VERCEL_GIT_COMMIT_SHA: 'abcdef123456', BOOTSTRAP_R2_SHADOW_MEASURE: '0',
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
    const path = new URL(input instanceof Request ? input.url : String(input)).pathname;
    if (path.startsWith('/get/')) {
      const key = decodeURIComponent(path.slice(5)); reads.push(key);
      return Response.json({ result: values.has(key) ? JSON.stringify(values.get(key)) : null });
    }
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
  const request = (query: string) => rpc(new Request(PATH + query, { headers: { 'X-WorldMonitor-Key': token, Origin: 'https://worldmonitor.app' } }));
  return { values, reads, request, token };
}


test('public tiers and session bootstrap selectors never read premium market cards', async t => {
  const { values, reads, request, token } = await setup(t);
  values.set(SEED, fixture);
  values.set('news:insights:v1', { headlines: ['public fixture'] });
  for (const query of ['?tier=fast&public=1', '?tier=slow&public=1', '?keys=marketImplications&public=1', '?keys=marketImplications']) {
    const response = await bootstrap(new Request('https://api.worldmonitor.app/api/bootstrap' + query, { headers: query.includes('public=1') ? {} : { 'X-WorldMonitor-Key': token } }));
    if (query.includes('tier=')) assert.equal(response.status, 200);
    assert.doesNotMatch(await response.text(), /premium-fixture-only|marketImplications/);
  }
  for (const query of ['?tier=slow', '?keys=marketImplications']) {
    const response = await request(query);
    assert.ok(query.includes('tier=') ? response.status === 200 : [200, 400].includes(response.status));
    assert.doesNotMatch(await response.text(), /premium-fixture-only/);
  }
  assert.ok(!reads.includes(SEED));
  const insights = await request('?keys=insights');
  assert.deepEqual(JSON.parse((await insights.json()).data.insights), { headlines: ['public fixture'] });
});

test('the RPC handler preserves canonical seed mapping', async t => {
  const { values } = await setup(t);
  values.set(SEED, fixture);
  const data = await listMarketImplications({} as never, { frameworkId: '' });
  assert.equal(data.cards[0]?.title, fixture.cards[0].title);
  assert.equal(data.cards[0]?.riskCaveat, 'test risk');
});
