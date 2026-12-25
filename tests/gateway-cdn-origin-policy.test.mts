import assert from 'node:assert/strict';
import { afterEach, before, describe, it } from 'node:test';

import { createDomainGateway } from '../server/gateway.ts';

const originalKeys = process.env.KOREAMONITOR_VALID_KEYS;
const originalEnv = { ...process.env };
const originalFetch = globalThis.fetch;

function allowRateAdmission() {
  process.env.UPSTASH_REDIS_REST_URL = 'https://cdn-policy-redis.invalid';
  process.env.UPSTASH_REDIS_REST_TOKEN = 'fixture';
  globalThis.fetch = async (input, init) => {
    assert.equal(new URL(String(input)).hostname, 'cdn-policy-redis.invalid');
    const commands = JSON.parse(String(init?.body));
    return Response.json(commands.map(() => ({ result: [29, 30] })));
  };
}

// Anonymous browser access now requires a wms_ session token (issue #3541).
// Tests mint one once and pass it on every "browser-like" request.
let sessionToken: string;

before(async () => {
  sessionToken = 'wms_test-browser-session';
});

afterEach(() => {
  globalThis.fetch = originalFetch;
  for (const key of ['UPSTASH_REDIS_REST_URL', 'UPSTASH_REDIS_REST_TOKEN']) {
    if (originalEnv[key] === undefined) delete process.env[key];
    else process.env[key] = originalEnv[key];
  }
  if (originalKeys == null) delete process.env.KOREAMONITOR_VALID_KEYS;
  else process.env.KOREAMONITOR_VALID_KEYS = originalKeys;
  // Re-set test secret in case afterEach ran AFTER the per-test reset.
});

function createHandler(options: { handlerCdnCacheHeader?: string; publicRouteBody?: unknown } = {}) {
  return createDomainGateway([
    {
      method: 'GET',
      path: '/api/market/v1/list-gulf-quotes',
      handler: async () => new Response(JSON.stringify({ ok: true }), {
        status: 200,
        headers: options.handlerCdnCacheHeader ? { 'CDN-Cache-Control': options.handlerCdnCacheHeader } : undefined,
      }),
    },
    {
      method: 'GET',
      path: '/api/intelligence/v1/get-china-decision-signals',
      handler: async () => new Response(JSON.stringify(options.publicRouteBody ?? { ok: true }), { status: 200 }),
    },
    {
      method: 'GET',
      path: '/api/news/v1/list-feed-digest',
      handler: async () => new Response(JSON.stringify({ categories: {}, feedStatuses: {}, generatedAt: '2026-07-13T00:00:00.000Z' }), { status: 200 }),
    },
    {
      method: 'GET',
      path: '/api/displacement/v1/get-displacement-summary',
      handler: async () => new Response(JSON.stringify({ summary: { countries: [], topFlows: [] }, fetchedAt: 1, dataAvailable: true }), { status: 200 }),
    },
    {
      method: 'GET',
      path: '/api/market/v1/analyze-stock',
      handler: async () => new Response(JSON.stringify({ ok: true }), { status: 200 }),
    },
    {
      method: 'GET',
      path: '/api/supply-chain/v1/get-food-stocks',
      handler: async () => new Response(JSON.stringify({ ok: true }), { status: 200 }),
    },
  ]);
}

async function requestPublicRoute(origin: string) {
  const handler = createHandler();
  return handler(new Request('https://koreamonitor.test/api/market/v1/list-gulf-quotes', {
    headers: { Origin: origin, 'X-KoreaMonitor-Key': sessionToken },
  }));
}

function assertNoSharedCacheHeaders(res: Response) {
  assert.equal(res.headers.get('CDN-Cache-Control'), null);
  assert.doesNotMatch(res.headers.get('Cache-Control') ?? '', /\bpublic\b|\bs-maxage=/i);
}

describe('gateway CDN origin policy', () => {
  it('keeps per-origin CORS without shared CDN caching for session-bearing koreamonitor.test GETs', async () => {
    const res = await requestPublicRoute('http://localhost:3000');
    assert.equal(res.status, 200);
    assert.equal(res.headers.get('Access-Control-Allow-Origin'), 'http://localhost:3000');
    assert.equal(res.headers.get('Vary'), 'Origin');
    assertNoSharedCacheHeaders(res);
  });

  it('keeps per-origin CORS without shared CDN caching for session-bearing production subdomain GETs', async () => {
    const res = await requestPublicRoute('http://localhost:3000');
    assert.equal(res.status, 200);
    assert.equal(res.headers.get('Access-Control-Allow-Origin'), 'http://localhost:3000');
    assert.equal(res.headers.get('Vary'), 'Origin');
    assertNoSharedCacheHeaders(res);
  });

  it('avoids shared CDN caching for session-bearing preview origin GETs', async () => {
    const origin = 'https://koreamonitor-git-feature-eliewm.vercel.app';
    // Previews are trusted only as their own deployment (server/cors.ts).
    const saved = [process.env.VERCEL_ENV, process.env.VERCEL_BRANCH_URL];
    process.env.VERCEL_ENV = 'preview';
    process.env.VERCEL_BRANCH_URL = new URL(origin).host;
    let res: Response;
    try {
      res = await requestPublicRoute(origin);
    } finally {
      ['VERCEL_ENV', 'VERCEL_BRANCH_URL'].forEach((k, i) => {
        if (saved[i] === undefined) delete process.env[k];
        else process.env[k] = saved[i];
      });
    }
    assert.equal(res.status, 200);
    assert.equal(res.headers.get('Access-Control-Allow-Origin'), origin);
    assert.equal(res.headers.get('Vary'), 'Origin');
    assertNoSharedCacheHeaders(res);
  });

  it('avoids shared CDN caching for session-bearing localhost GETs', async () => {
    const origin = 'http://127.0.0.1:5173';
    const res = await requestPublicRoute(origin);
    assert.equal(res.status, 200);
    assert.equal(res.headers.get('Access-Control-Allow-Origin'), origin);
    assert.equal(res.headers.get('Vary'), 'Origin');
    assertNoSharedCacheHeaders(res);
  });

  it('avoids shared CDN caching for enterprise-key Tauri GETs', async () => {
    const origin = 'tauri://localhost';
    process.env.KOREAMONITOR_VALID_KEYS = 'real-key-123';
    const handler = createHandler();
    const res = await handler(new Request('https://koreamonitor.test/api/market/v1/list-gulf-quotes', {
      headers: {
        Origin: origin,
        'X-KoreaMonitor-Key': 'real-key-123',
      },
    }));
    assert.equal(res.status, 200);
    assert.equal(res.headers.get('Access-Control-Allow-Origin'), origin);
    assert.equal(res.headers.get('Vary'), 'Origin');
    assertNoSharedCacheHeaders(res);
  });

  it('preserves CDN caching for explicit anonymous public no-auth GETs', async () => {
    const origin = 'http://localhost:3000';
    const handler = createHandler();
    const res = await handler(new Request('https://koreamonitor.test/api/intelligence/v1/get-china-decision-signals', {
      headers: { Origin: origin },
    }));
    assert.equal(res.status, 200);
    assert.equal(res.headers.get('Access-Control-Allow-Origin'), origin);
    assert.equal(res.headers.get('Vary'), 'Origin');
    assert.match(res.headers.get('CDN-Cache-Control') ?? '', /s-maxage=/);
  });

  for (const path of [
    '/api/news/v1/list-feed-digest?variant=full&lang=en&public=1',
    '/api/displacement/v1/get-displacement-summary?flow_limit=50&public=1',
  ]) {
    it(`CDN-shields the exact caller-invariant public RPC variant: ${path}`, async () => {
      allowRateAdmission();
      const handler = createHandler();
      const res = await handler(new Request(`https://koreamonitor.test${path}`, {
        headers: { Origin: 'http://localhost:3000' },
      }));

      assert.equal(res.status, 200);
      assert.match(res.headers.get('CDN-Cache-Control') ?? '', /s-maxage=/);
    });

    it(`keeps the public RPC response invariant when credentials are attached: ${path}`, async () => {
      allowRateAdmission();
      const handler = createHandler();
      const res = await handler(new Request(`https://koreamonitor.test${path}`, {
        headers: {
          Origin: 'http://localhost:3000',
          'X-KoreaMonitor-Key': sessionToken,
        },
      }));

      assert.equal(res.status, 200);
      assert.match(res.headers.get('CDN-Cache-Control') ?? '', /s-maxage=/);
    });
  }

  // Vercel's filesystem router serves these through api/**/[rpc].ts and echoes the
  // matched segment back as ?rpc=<lastPathSegment>. Production therefore sees a query
  // the hand-built URLs in these tests never had — which silently 401'd every public
  // RPC (#5285). server/_shared/mcp-internal-hmac.ts strips the same echo for signing.
  for (const [path, rpc] of [
    ['/api/news/v1/list-feed-digest?variant=full&lang=en&public=1', 'list-feed-digest'],
    ['/api/displacement/v1/get-displacement-summary?flow_limit=50&public=1', 'get-displacement-summary'],
  ] as const) {
    it(`CDN-shields the public RPC variant when the router echoes ?rpc=: ${path}`, async () => {
      allowRateAdmission();
      const handler = createHandler();
      const res = await handler(new Request(`https://koreamonitor.test${path}&rpc=${rpc}`, {
        headers: { Origin: 'http://localhost:3000' },
      }));

      assert.equal(res.status, 200);
      assert.match(res.headers.get('CDN-Cache-Control') ?? '', /s-maxage=/);
    });
  }


  it('skips CDN caching for degraded dataAvailable=false 200 responses', async () => {
    const origin = 'http://localhost:3000';
    const handler = createHandler({
      publicRouteBody: { events: [], fetchedAt: 0, dataAvailable: false },
    });
    const res = await handler(new Request('https://koreamonitor.test/api/intelligence/v1/get-china-decision-signals?_debug=1', {
      headers: { Origin: origin },
    }));
    const body = await res.json();

    assert.equal(res.status, 200);
    assert.equal(body.dataAvailable, false);
    assert.equal(res.headers.get('Cache-Control'), 'no-store');
    assert.equal(res.headers.get('X-Cache-Tier'), 'no-store');
    assert.equal(res.headers.get('CDN-Cache-Control'), null);
    assert.equal(res.headers.get('Vercel-CDN-Cache-Control'), null);
  });

  it('strips handler-supplied shared CDN headers on credential-bearing GETs', async () => {
    const handler = createHandler({
      handlerCdnCacheHeader: 'public, s-maxage=9999, stale-while-revalidate=9999',
    });
    const res = await handler(new Request('https://koreamonitor.test/api/market/v1/list-gulf-quotes', {
      headers: { Origin: 'http://localhost:3000', 'X-KoreaMonitor-Key': sessionToken },
    }));

    assert.equal(res.status, 200);
    assertNoSharedCacheHeaders(res);
  });

  it('still blocks disallowed origins before route handling', async () => {
    const handler = createHandler();
    const res = await handler(new Request('https://koreamonitor.test/api/market/v1/list-gulf-quotes', {
      headers: { Origin: 'https://evil.example.com' },
    }));
    assert.equal(res.status, 403);
  });



});
