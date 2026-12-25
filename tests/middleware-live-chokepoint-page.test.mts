import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { isPublicSharedRpcRequest } from '../src/shared/public-rpc-cache.ts';

describe('chokepoint status public shape', () => {
  it('accepts only the bare public marker', () => {
    const base = 'https://www.koreamonitor.test/api/supply-chain/v1/get-chokepoint-status';
    assert.equal(isPublicSharedRpcRequest(`${base}?public=1`), true);
    assert.equal(isPublicSharedRpcRequest(`${base}?public=1&x=1`), false);
    assert.equal(isPublicSharedRpcRequest(base), false);
    assert.equal(isPublicSharedRpcRequest(`${base}?public=1`, 'POST'), false);
  });
});
