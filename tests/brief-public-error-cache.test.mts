// Public shared briefs must not pin outage or missing pages at the CDN.
// HTML_HEADERS used to attach `s-maxage=300` to every HTML response,
// including the Upstash 503 paths and the 404 paths.

import { describe, it, afterEach } from 'node:test';
import assert from 'node:assert/strict';

const originalFetch = globalThis.fetch;
const originalEnv = {
  url: process.env.UPSTASH_REDIS_REST_URL,
  token: process.env.UPSTASH_REDIS_REST_TOKEN,
};

afterEach(() => {
  globalThis.fetch = originalFetch;
  if (originalEnv.url === undefined) delete process.env.UPSTASH_REDIS_REST_URL;
  else process.env.UPSTASH_REDIS_REST_URL = originalEnv.url;
  if (originalEnv.token === undefined) delete process.env.UPSTASH_REDIS_REST_TOKEN;
  else process.env.UPSTASH_REDIS_REST_TOKEN = originalEnv.token;
});

describe('api/brief/public/[hash] cache policy', () => {

  it('the signed brief route answers a malformed percent-escape with 404', async () => {
    const prev = process.env.BRIEF_URL_SIGNING_SECRET;
    process.env.BRIEF_URL_SIGNING_SECRET = 'test-secret-for-malformed-escape';
    try {
      const { default: handler } = await import('../api/brief/[userId]/[issueDate].ts');
      const res = await handler(new Request('https://koreamonitor.test/api/brief/%E0/2026-04-18-0800?t=x'));
      assert.equal(res.status, 404);
    } finally {
      if (prev === undefined) delete process.env.BRIEF_URL_SIGNING_SECRET;
      else process.env.BRIEF_URL_SIGNING_SECRET = prev;
    }
  });
});
