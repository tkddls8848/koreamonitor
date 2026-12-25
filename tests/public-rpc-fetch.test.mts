import assert from 'node:assert/strict';
import { afterEach, describe, it } from 'node:test';
import { readFileSync } from 'node:fs';
import { isPublicSharedRpcRequest } from '../src/shared/public-rpc-cache.ts';

const originalFetch = globalThis.fetch;

afterEach(() => {
  globalThis.fetch = originalFetch;
});

describe('publicRpcFetch', () => {
  it('allows the Swahili digest through the shared public cache contract', () => {
    assert.equal(
      isPublicSharedRpcRequest('https://api.koreamonitor.test/api/news/v1/list-feed-digest?variant=full&lang=sw&public=1'),
      true,
    );
  });
});
