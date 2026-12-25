/**
 * 2026-12-06: the ACLED account answered 403 for recent events. fetchACLEDEvents
 * let that error escape, so every build was rejected, no scores were stored and
 * /api/health reported riskScores EMPTY while UCDP, GDELT, news, advisories and
 * the other inputs were all live. ACLED is now one input among twenty: its
 * failure is reported as `unusable` and the build scores from the rest.
 */
import { strict as assert } from 'node:assert';
import { after, beforeEach, describe, it } from 'node:test';

const originalEnv = { ...process.env };
const originalFetch = globalThis.fetch;
const originalWarn = console.warn;
const UPSTASH = 'https://upstash.test';

process.env.UPSTASH_REDIS_REST_URL = UPSTASH;
process.env.UPSTASH_REDIS_REST_TOKEN = 'upstash-token';
process.env.ACLED_ACCESS_TOKEN = 'test-token';
delete process.env.VERCEL_ENV;
delete process.env.LOCAL_API_MODE;

const { getRiskScores, assessCiiInputAvailability } = await import('../server/koreamonitor/intelligence/v1/get-risk-scores');
const { __clearLocalUnavailableBackoffForTests } = await import('../server/_shared/redis');

const SEED_META_KEY = 'seed-meta:intelligence:risk-scores';
let writes: Array<{ key: string; value: string }> = [];
let acledCalls = 0;
let warnings: string[] = [];

function stub(acledStatus: number, stored: Record<string, string> = {}): void {
  writes = [];
  acledCalls = 0;
  globalThis.fetch = (async (input: RequestInfo | URL, init: RequestInit = {}) => {
    const url = new URL(String(input instanceof Request ? input.url : input));
    if (url.hostname === 'acleddata.com') {
      acledCalls++;
      return acledStatus === 200 ? Response.json({ data: [] }) : new Response('Forbidden', { status: acledStatus });
    }
    if (url.origin !== UPSTASH) throw new Error(`unexpected fetch: ${url}`);
    if (url.pathname.startsWith('/get/')) {
      return Response.json({ result: stored[decodeURIComponent(url.pathname.slice('/get/'.length))] ?? null });
    }
    const body = JSON.parse(String(init.body ?? '[]'));
    const commands: unknown[][] = Array.isArray(body[0]) ? body : [body];
    for (const command of commands) if (command[0] === 'SET') writes.push({ key: String(command[1]), value: String(command[2]) });
    return Response.json(Array.isArray(body[0]) ? commands.map(() => ({ result: 'OK' })) : { result: 'OK' });
  }) as typeof fetch;
}

beforeEach(() => {
  warnings = [];
  __clearLocalUnavailableBackoffForTests();
  console.warn = (...args: unknown[]) => { warnings.push(args.map(String).join(' ')); };
});
after(() => {
  globalThis.fetch = originalFetch;
  console.warn = originalWarn;
  process.env = originalEnv;
});

describe('risk scores without ACLED', () => {
  it('builds and publishes scores when ACLED answers 403', async () => {
    stub(403);
    const response = await getRiskScores({} as never, {} as never);
    assert.ok(acledCalls > 0, 'ACLED was asked');
    assert.equal(response.degraded, false);
    assert.equal(response.stale, false);
    assert.ok(response.ciiScores.length >= 30);
    assert.ok(writes.some((write) => write.key === SEED_META_KEY), 'the build stamps seed-meta');
    assert.ok(warnings.some((line) => line.includes('ACLED request failed')), 'the failure is logged once per window');
  });

  it('reports the failed input as unusable, not quiet, on seed-meta', async () => {
    stub(403);
    await getRiskScores({} as never, {} as never);
    const meta = JSON.parse(writes.find((write) => write.key === SEED_META_KEY)!.value) as { inputs: Record<string, { state: string }> };
    assert.equal(meta.inputs.acled.state, 'unusable');
    // Every other input still reports its own state.
    assert.ok(Object.keys(meta.inputs).length >= 19);
  });

  it('keeps an empty but answering ACLED quiet', async () => {
    stub(200);
    await getRiskScores({} as never, {} as never);
    const meta = JSON.parse(writes.find((write) => write.key === SEED_META_KEY)!.value) as { inputs: Record<string, { state: string }> };
    assert.equal(meta.inputs.acled.state, 'quiet');
  });

  it('grades a failed ACLED as unusable only when it is configured', () => {
    const aux = {} as never;
    assert.equal(assessCiiInputAvailability([], aux, Date.now(), true, true).acled, 'unusable');
    assert.equal(assessCiiInputAvailability([], aux, Date.now(), false, true).acled, 'not_configured');
    assert.equal(assessCiiInputAvailability([], aux, Date.now(), true, false).acled, 'quiet');
  });
});
