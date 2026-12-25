import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { afterEach, describe, it } from 'node:test';

import { createDomainGateway } from '../server/gateway.ts';
import {
  appendDeprecationPolicyLink,
  appendDeprecationPolicyLinkToRecord,
  DEPRECATION_POLICY_LINK,
  DEPRECATION_POLICY_URL,
} from '../server/_shared/deprecation-policy.ts';

const read = (path) => readFileSync(new URL(`../${path}`, import.meta.url), 'utf8');
const DEPRECATION_TEST_KEY = 'deprecation-policy-test-operator-key';
const staticPolicyUrl = '/api-versioning.md';

describe('appendDeprecationPolicyLink', () => {
  it('sets the RFC 9745 policy-discovery Link and is idempotent', () => {
    const headers = new Headers();
    appendDeprecationPolicyLink(headers);
    assert.equal(headers.get('Link'), DEPRECATION_POLICY_LINK);
    appendDeprecationPolicyLink(headers);
    assert.equal(headers.get('Link'), DEPRECATION_POLICY_LINK);
    assert.equal(DEPRECATION_POLICY_URL, staticPolicyUrl);
  });

  it('appends beside an existing canonical Link on a record', () => {
    const headers = { Link: '</twin.md>; rel="canonical"' };
    appendDeprecationPolicyLinkToRecord(headers);
    assert.match(headers.Link, /rel="canonical"/);
    assert.match(headers.Link, /rel="deprecation"/);
    appendDeprecationPolicyLinkToRecord(headers);
    assert.equal(headers.Link.match(/rel="deprecation"/g)?.length, 1);
  });
});

describe('deprecation policy Link on live API handlers', () => {
  const originalValidKeys = process.env.KOREAMONITOR_VALID_KEYS;

  afterEach(() => {
    if (originalValidKeys == null) delete process.env.KOREAMONITOR_VALID_KEYS;
    else process.env.KOREAMONITOR_VALID_KEYS = originalValidKeys;
  });

  it('gateway success and OPTIONS responses carry rel="deprecation"', async () => {
    const gateway = createDomainGateway([
      {
        method: 'GET',
        path: '/api/seismology/v1/list-earthquakes',
        handler: async () => Response.json({ source: 'rpc' }),
      },
    ]);

    process.env.KOREAMONITOR_VALID_KEYS = DEPRECATION_TEST_KEY;
    const ok = await gateway(new Request('https://koreamonitor.test/api/seismology/v1/list-earthquakes', {
      headers: { 'X-KoreaMonitor-Key': DEPRECATION_TEST_KEY },
    }));
    assert.equal(ok.status, 200);
    assert.match(ok.headers.get('link') ?? '', /rel="deprecation"/);
    assert.match(ok.headers.get('link') ?? '', /api-versioning\.md/);

    const options = await gateway(new Request('https://koreamonitor.test/api/seismology/v1/list-earthquakes', {
      method: 'OPTIONS',
      headers: { Origin: 'http://localhost:3000' },
    }));
    assert.equal(options.status, 204);
    assert.match(options.headers.get('link') ?? '', /rel="deprecation"/);
  });
});
