import { strict as assert } from 'node:assert';
import { readFileSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { describe, it } from 'node:test';

import {
  CORRELATION_RUNTIME_MODE_ENDPOINT,
  CORRELATION_RUNTIME_MODE_KEY,
  CORRELATION_RUNTIME_MODES,
  resolveCorrelationRuntimeMode,
} from '../shared/correlation-runtime-mode.js';
import { readCorrelationRuntimeMode } from '../scripts/seed-correlation.mjs';
import correlationRuntimeModeHandler, { __testing__ as apiTesting } from '../api/correlation-runtime-mode.js';

const repoRoot = resolve(dirname(fileURLToPath(import.meta.url)), '..');

const MODE_CASES: Array<[unknown, 'legacy' | 'exact' | 'fuzzy']> = [
  [undefined, 'legacy'],
  [null, 'legacy'],
  [{}, 'legacy'],
  [{ mode: 'unknown' }, 'legacy'],
  [{ mode: 'EXACT' }, 'legacy'],
  [{ mode: ' exact ' }, 'legacy'],
  [[], 'legacy'],
  [42, 'legacy'],
  ['legacy', 'legacy'],
  [{ mode: 'legacy' }, 'legacy'],
  [{ mode: 'exact' }, 'exact'],
  [{ mode: 'fuzzy' }, 'fuzzy'],
];

function redisResponse(result: unknown, status = 200): Response {
  return new Response(
    JSON.stringify([{ result }]),
    { status, headers: { 'Content-Type': 'application/json' } },
  );
}

describe('#5983 correlation runtime mode contract', () => {
  it('exposes only the three staged modes', () => {
    assert.deepEqual([...CORRELATION_RUNTIME_MODES], ['legacy', 'exact', 'fuzzy']);
    assert.equal(CORRELATION_RUNTIME_MODE_KEY, 'correlation:runtime-mode:v1');
    assert.equal(CORRELATION_RUNTIME_MODE_ENDPOINT, '/api/correlation-runtime-mode');
  });

  // The edge function cannot import shared/ (each api/*.js is bundled as a
  // self-contained Vercel Edge Function), so it keeps its own copies of the key
  // and the mode set. Without these assertions a drifted edge copy would read
  // the wrong control forever while every other test stayed green.
  it('pins the edge-local key and mode set to the canonical constants', () => {
    assert.equal(apiTesting.CORRELATION_RUNTIME_MODE_KEY, CORRELATION_RUNTIME_MODE_KEY);
    assert.deepEqual([...apiTesting.VALID_MODES].sort(), [...CORRELATION_RUNTIME_MODES].sort());
  });

  it('fails closed for absent, malformed, and unknown configuration', () => {
    for (const [value, expected] of MODE_CASES) {
      assert.equal(resolveCorrelationRuntimeMode(value), expected, JSON.stringify(value));
      assert.equal(apiTesting.resolveMode(value), expected, `edge mirror: ${JSON.stringify(value)}`);
    }
    // Drive the accepted set off the canonical constant rather than a hand-kept
    // list, so adding a mode to shared/ cannot leave the edge copy behind.
    for (const mode of CORRELATION_RUNTIME_MODES) {
      assert.equal(resolveCorrelationRuntimeMode({ mode }), mode);
      assert.equal(apiTesting.resolveMode({ mode }), mode, `edge mirror accepts ${mode}`);
    }
  });

  it('reads the Redis control afresh on every seeder decision and fails closed', async () => {
    let reads = 0;
    const env = {
      UPSTASH_REDIS_REST_URL: 'https://redis.example',
      UPSTASH_REDIS_REST_TOKEN: 'test-token',
    };
    const fetchImpl = async () => {
      reads++;
      return new Response(JSON.stringify({ result: JSON.stringify({ mode: 'fuzzy' }) }), { status: 200 });
    };

    assert.equal(await readCorrelationRuntimeMode({ env, fetchImpl }), 'fuzzy');
    assert.equal(await readCorrelationRuntimeMode({ env, fetchImpl }), 'fuzzy');
    assert.equal(reads, 2);

    assert.equal(
      await readCorrelationRuntimeMode({
        env,
        fetchImpl: async () => new Response(JSON.stringify({ result: '{' }), { status: 200 }),
      }),
      'legacy',
    );
    assert.equal(
      await readCorrelationRuntimeMode({ env: {}, fetchImpl }),
      'legacy',
    );
    assert.equal(
      await readCorrelationRuntimeMode({
        env,
        fetchImpl: async () => { throw new Error('redis timeout'); },
      }),
      'legacy',
    );
    // Activating payload on purpose: with an inert body this case would pass
    // even with the seeder's `!response.ok` guard deleted.
    assert.equal(
      await readCorrelationRuntimeMode({
        env,
        fetchImpl: async () => new Response(
          JSON.stringify({ result: JSON.stringify({ mode: 'exact' }) }),
          { status: 503 },
        ),
      }),
      'legacy',
    );
  });

  it('returns a no-store canonical decision and fails closed at the Edge read seam', async () => {
    const originalUrl = process.env.UPSTASH_REDIS_REST_URL;
    const originalToken = process.env.UPSTASH_REDIS_REST_TOKEN;
    const originalFetch = globalThis.fetch;
    process.env.UPSTASH_REDIS_REST_URL = 'https://redis.example';
    process.env.UPSTASH_REDIS_REST_TOKEN = 'test-token';

    try {
      for (const [result, expected] of [
        [JSON.stringify({ mode: 'legacy' }), 'legacy'],
        [JSON.stringify({ mode: 'exact' }), 'exact'],
        [JSON.stringify({ mode: 'fuzzy' }), 'fuzzy'],
        [null, 'legacy'],
        ['{', 'legacy'],
      ] as const) {
        globalThis.fetch = async () => redisResponse(result);
        const response = await correlationRuntimeModeHandler(
          new Request('https://api.worldmonitor.app/api/correlation-runtime-mode', {
            headers: { Origin: 'https://worldmonitor.app' },
          }),
        );
        assert.equal(response.status, 200);
        assert.equal(response.headers.get('Cache-Control'), 'no-store');
        assert.equal(response.headers.get('CDN-Cache-Control'), 'no-store');
        assert.deepEqual(await response.json(), { mode: expected });
      }

      globalThis.fetch = async () => redisResponse(null, 503);
      const unavailable = await correlationRuntimeModeHandler(
        new Request('https://api.worldmonitor.app/api/correlation-runtime-mode'),
      );
      assert.equal(unavailable.status, 200);
      assert.deepEqual(await unavailable.json(), { mode: 'legacy' });
      assert.equal(unavailable.headers.get('Cache-Control'), 'no-store');
    } finally {
      if (originalUrl === undefined) delete process.env.UPSTASH_REDIS_REST_URL;
      else process.env.UPSTASH_REDIS_REST_URL = originalUrl;
      if (originalToken === undefined) delete process.env.UPSTASH_REDIS_REST_TOKEN;
      else process.env.UPSTASH_REDIS_REST_TOKEN = originalToken;
      globalThis.fetch = originalFetch;
    }
  });

  it('guards the Edge route: rejects foreign origins and non-GET methods', async () => {
    const originalFetch = globalThis.fetch;
    // Any Redis result at all -- these branches must short-circuit before the
    // read, so a successful stub proves the guard rather than masking it.
    globalThis.fetch = async () => redisResponse(JSON.stringify({ mode: 'exact' }));

    try {
      const forbidden = await correlationRuntimeModeHandler(
        new Request('https://api.worldmonitor.app/api/correlation-runtime-mode', {
          headers: { Origin: 'https://evil.example' },
        }),
      );
      assert.equal(forbidden.status, 403);
      assert.equal(forbidden.headers.get('Cache-Control'), 'no-store');
      assert.equal(await forbidden.text(), 'Forbidden');

      const preflight = await correlationRuntimeModeHandler(
        new Request('https://api.worldmonitor.app/api/correlation-runtime-mode', {
          method: 'OPTIONS',
          headers: { Origin: 'https://worldmonitor.app' },
        }),
      );
      assert.equal(preflight.status, 204);
      assert.equal(preflight.headers.get('Cache-Control'), 'no-store');

      const wrongMethod = await correlationRuntimeModeHandler(
        new Request('https://api.worldmonitor.app/api/correlation-runtime-mode', {
          method: 'POST',
          headers: { Origin: 'https://worldmonitor.app' },
        }),
      );
      assert.equal(wrongMethod.status, 405);
      assert.equal(wrongMethod.headers.get('Cache-Control'), 'no-store');
      assert.deepEqual(await wrongMethod.json(), { error: 'Method not allowed' });
    } finally {
      globalThis.fetch = originalFetch;
    }
  });
});
