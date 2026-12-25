// HDX HAPI identifies clients by app_identifier and has throttled a project-branded one before. The identifier this
// code sends is the neutral client name, with a contact only when the owner configures one.

import { test } from 'node:test';
import assert from 'node:assert/strict';

import { hapiAppIdentifier } from '../shared/outbound-identity.mjs';

const decode = (env) => Buffer.from(hapiAppIdentifier(env), 'base64').toString('utf8');

test('HDX HAPI app_identifier is the neutral client name, with no contact by default', () => {
  assert.equal(decode({}), 'personal-data-client');
  assert.equal(decode({ DATA_CONTACT_EMAIL: '  ' }), 'personal-data-client');
});

test('HDX HAPI app_identifier carries DATA_CONTACT_EMAIL when set', () => {
  assert.equal(decode({ DATA_CONTACT_EMAIL: 'owner@koreamonitor.test' }), 'personal-data-client:owner@koreamonitor.test');
});
