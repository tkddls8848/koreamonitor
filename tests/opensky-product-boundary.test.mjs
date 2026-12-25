import assert from 'node:assert/strict';
import { afterEach, beforeEach, describe, it } from 'node:test';

import handler from '../api/opensky.js';

describe('OpenSky legacy proxy product boundary', () => {
  const originalFetch = globalThis.fetch;
  const originalRelayUrl = process.env.LOCAL_API_ORIGIN;
  const originalValidKeys = process.env.KOREAMONITOR_VALID_KEYS;
  const originalProductKey = process.env.KOREAMONITOR_API_KEY;
  const originalLocalMode = process.env.LOCAL_API_MODE;

  beforeEach(() => {
    process.env.LOCAL_API_ORIGIN = 'https://relay.test';
    process.env.KOREAMONITOR_VALID_KEYS = 'desktop-product-key';
    process.env.KOREAMONITOR_API_KEY = 'desktop-product-key';
    process.env.LOCAL_API_MODE = 'tauri-sidecar';
  });

  afterEach(() => {
    globalThis.fetch = originalFetch;
    if (originalRelayUrl == null) delete process.env.LOCAL_API_ORIGIN;
    else process.env.LOCAL_API_ORIGIN = originalRelayUrl;
    if (originalValidKeys == null) delete process.env.KOREAMONITOR_VALID_KEYS;
    else process.env.KOREAMONITOR_VALID_KEYS = originalValidKeys;
    if (originalProductKey == null) delete process.env.KOREAMONITOR_API_KEY;
    else process.env.KOREAMONITOR_API_KEY = originalProductKey;
    if (originalLocalMode == null) delete process.env.LOCAL_API_MODE;
    else process.env.LOCAL_API_MODE = originalLocalMode;
  });


  it('keeps the authenticated Tauri desktop product path available', async () => {
    let upstreamUrl = '';
    globalThis.fetch = async (url) => {
      upstreamUrl = String(url);
      return new Response(JSON.stringify({ states: [['abc123']] }), {
        status: 200,
        headers: { 'Content-Type': 'application/json' },
      });
    };

    const response = await handler(new Request('https://koreamonitor.test/api/opensky?icao24=abc123', {
      headers: {
        Origin: 'tauri://localhost',
        'X-KoreaMonitor-Key': 'desktop-product-key',
      },
    }));
    assert.equal(response.status, 200);
    assert.equal(upstreamUrl, 'https://relay.test/api/local-providers/opensky?icao24=abc123');
    assert.deepEqual(await response.json(), { states: [['abc123']] });
    assert.equal(response.headers.get('Cache-Control'), 'private, no-store');
    assert.equal(response.headers.get('CDN-Cache-Control'), 'no-store');
    assert.doesNotMatch(response.headers.get('Cache-Control') || '', /public|s-maxage/i);
  });

  it('accepts the cloud product hop', async () => {
    let upstreamCalls = 0;
    globalThis.fetch = async () => {
      upstreamCalls += 1;
      return new Response(JSON.stringify({ states: [] }), {
        status: 200,
        headers: { 'Content-Type': 'application/json' },
      });
    };

    for (const headers of [
      { Origin: 'http://localhost:3000', 'X-KoreaMonitor-Key': 'desktop-product-key' },
    ]) {
      const response = await handler(new Request('https://koreamonitor.test/api/opensky', { headers }));
      assert.equal(response.status, 200);
      assert.equal(response.headers.get('Cache-Control'), 'private, no-store');
      assert.equal(response.headers.get('CDN-Cache-Control'), 'no-store');
    }
    assert.equal(upstreamCalls, 1);
  });
});
