import { it } from 'node:test';
import assert from 'node:assert/strict';
import { IntelligenceServiceClient } from '../src/generated/client/worldmonitor/intelligence/v1/service_client';
import { ScorecardServiceClient } from '../src/generated/client/worldmonitor/scorecard/v1/service_client';
import { SupplyChainServiceClient } from '../src/generated/client/worldmonitor/supply_chain/v1/service_client';
import { countryRiskDirectViewSchema, normalizeCountryDirectRead } from '../shared/country-brief-host';

it('preserves bounded risk history in panel validation and normalized cache identity', () => {
  assert.equal(countryRiskDirectViewSchema.safeParse({ country_code: 'US', history_days: 30 }).success, true);
  assert.deepEqual(normalizeCountryDirectRead('get_country_risk', { country_code: 'USA', history_days: 30 }), { country_code: 'US', history_days: 30 });
  for (const history_days of [0, 91, 1.5, '30', null]) {
    assert.equal(countryRiskDirectViewSchema.safeParse({ country_code: 'US', history_days }).success, false);
    assert.equal(normalizeCountryDirectRead('get_country_risk', { country_code: 'US', history_days }), null);
  }
});
