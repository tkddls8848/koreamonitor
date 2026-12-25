// @vitest-environment node

/**
 * #7275 — the gateway advertised HEAD on GET routes, then 405'd HEAD with
 * `Allow: GET, HEAD`. HEAD must run the matching GET handler and return the
 * same status/headers with an empty body (auth, cache, CORS, rate-limit).
 */

import { describe, test, expect, vi, beforeEach, afterEach } from 'vitest';

const runRedisPipeline = vi.fn();
vi.mock('../../server/_shared/redis', async (importActual) => {
  const actual = await importActual<typeof import('../../server/_shared/redis')>();
  return { ...actual, runRedisPipeline: (...a: unknown[]) => runRedisPipeline(...a) };
});


import { createDomainGateway } from '../../server/gateway';

const ctx = { waitUntil: () => {} };
const STATIC_PATH = '/api/intelligence/v1/get-china-decision-signals';
const DYNAMIC_PATH_PATTERN = '/api/foo/v1/items/{id}';
const DYNAMIC_PATH = '/api/foo/v1/items/abc';
const POST_ONLY_PATH = '/api/leads/v1/submit-contact';
const BODY = JSON.stringify({ events: [{ id: 1 }] });
const KEY = 'test-head-key';

function getHandler() {
  return vi.fn(
    async () =>
      new Response(BODY, {
        status: 200,
        headers: { 'Content-Type': 'application/json' },
      }),
  );
}

function makeRequest(path: string, method: string, extraHeaders: Record<string, string> = {}): Request {
  return new Request(`https://koreamonitor.test${path}?_debug=1`, {
    method,
    headers: {
      origin: 'http://localhost:3000',
      'cf-connecting-ip': '203.0.113.7',
      ...extraHeaders,
    },
  });
}

beforeEach(() => {
  runRedisPipeline.mockReset();
  process.env.KOREAMONITOR_VALID_KEYS = KEY;
});

afterEach(() => {
  delete process.env.KOREAMONITOR_VALID_KEYS;
});

describe('gateway HEAD on GET routes (#7275)', () => {
  test('HEAD on a static GET route keeps GET status and headers and suppresses the body', async () => {
    const handler = getHandler();
    const gateway = createDomainGateway([{ method: 'GET', path: STATIC_PATH, handler }]);

    const getRes = await gateway(makeRequest(STATIC_PATH, 'GET'), ctx);
    const headRes = await gateway(makeRequest(STATIC_PATH, 'HEAD'), ctx);

    expect(handler).toHaveBeenCalledTimes(2);
    expect(headRes.status).toBe(200);
    expect(headRes.status).toBe(getRes.status);
    expect(await headRes.text()).toBe('');
    expect(await getRes.text()).toBe(BODY);

    expect(headRes.headers.get('Content-Type')).toBe(getRes.headers.get('Content-Type'));
    expect(headRes.headers.get('ETag')).toBe(getRes.headers.get('ETag'));
    expect(headRes.headers.get('ETag')).toBeTruthy();
    expect(headRes.headers.get('Cache-Control')).toBe(getRes.headers.get('Cache-Control'));
    expect(headRes.headers.get('Access-Control-Allow-Origin')).toBe('http://localhost:3000');
    expect(headRes.headers.get('X-Cache-Tier')).toBe(getRes.headers.get('X-Cache-Tier'));
  });

  test('HEAD on a dynamic GET route keeps GET status and headers and suppresses the body', async () => {
    const handler = getHandler();
    const gateway = createDomainGateway([{ method: 'GET', path: DYNAMIC_PATH_PATTERN, handler }]);

    const getRes = await gateway(makeRequest(DYNAMIC_PATH, 'GET', { 'X-KoreaMonitor-Key': KEY }), ctx);
    const headRes = await gateway(makeRequest(DYNAMIC_PATH, 'HEAD', { 'X-KoreaMonitor-Key': KEY }), ctx);

    expect(handler).toHaveBeenCalledTimes(2);
    expect(headRes.status).toBe(getRes.status);
    expect(await headRes.text()).toBe('');
    expect(headRes.headers.get('ETag')).toBe(getRes.headers.get('ETag'));
    expect(headRes.headers.get('Cache-Control')).toBe(getRes.headers.get('Cache-Control'));
  });

  test('HEAD on a GET route is not 405 with Allow listing HEAD', async () => {
    const gateway = createDomainGateway([{ method: 'GET', path: STATIC_PATH, handler: getHandler() }]);
    const res = await gateway(makeRequest(STATIC_PATH, 'HEAD'), ctx);

    expect(res.status).not.toBe(405);
    expect(res.headers.get('Allow')).toBeNull();
    expect(await res.text()).toBe('');
  });

  test('HEAD on a POST-only route stays 405 and does not advertise HEAD', async () => {
    const gateway = createDomainGateway([
      {
        method: 'POST',
        path: POST_ONLY_PATH,
        handler: vi.fn(async () => new Response('{"ok":true}', { status: 200 })),
      },
    ]);
    const res = await gateway(makeRequest(POST_ONLY_PATH, 'HEAD'), ctx);

    expect(res.status).toBe(405);
    expect(res.headers.get('Allow')).toBe('POST');
    expect(await res.text()).toBe('');
  });


});
