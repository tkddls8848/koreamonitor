// The browser reads the NO2 activity route into one closed per-region state
// (strengthening, weakening, unchanged, pending, excluded) at the client
// boundary, so the map fill, the legend, the tooltip and the country brief line
// branch on that state rather than on direction and exclusion separately.

import assert from 'node:assert/strict';
import { describe, it } from 'node:test';

import type { GetNo2ActivityResponse, No2ActivityRegion } from '../src/generated/client/koreamonitor/economic/v1/service_client.ts';
import { EconomicServiceClient } from '../src/generated/client/koreamonitor/economic/v1/service_client.ts';
import { COUNTRY_READERS } from '../shared/country-brief-host.ts';

const ATTRIBUTION = 'NASA OMI/Aura OMNO2d (GES DISC) 2023-2026';

function region(overrides: Partial<No2ActivityRegion> = {}): No2ActivityRegion {
  return {
    id: 'country-de',
    kind: 'NO2_REGION_KIND_COUNTRY',
    label: 'Germany',
    countryCode: 'DE',
    bbox: [5.87, 47.27, 15.04, 55.06],
    current: { windowStart: '2026-08-29', windowEnd: '2026-10-23', validDays: 31, meanNo2MolM2: 1.2e-4 },
    baselineYears: [2025, 2024, 2023],
    baselineMeanNo2MolM2: 1.1e-4,
    changePercent: 12.4,
    direction: 'NO2_DIRECTION_STRENGTHENING',
    exclusion: 'NO2_REGION_EXCLUSION_UNSPECIFIED',
    ...overrides,
  };
}

function wire(overrides: Partial<GetNo2ActivityResponse> = {}): GetNo2ActivityResponse {
  return {
    regions: [
      region(),
      region({ id: 'ruhr-rhine', kind: 'NO2_REGION_KIND_CLUSTER', label: 'Ruhr-Rhine', changePercent: -15, direction: 'NO2_DIRECTION_WEAKENING' }),
      region({ id: 'country-fr', label: 'France', countryCode: 'FR', baselineYears: [], changePercent: undefined, direction: 'NO2_DIRECTION_UNSPECIFIED', exclusion: 'NO2_REGION_EXCLUSION_BASELINE_BACKFILL_PENDING', current: { windowStart: '2026-08-29', windowEnd: '2026-10-23', validDays: 28 } }),
      region({ id: 'country-gb', label: 'United Kingdom', countryCode: 'GB', changePercent: undefined, direction: 'NO2_DIRECTION_UNSPECIFIED', exclusion: 'NO2_REGION_EXCLUSION_INSUFFICIENT_VALID_DAYS', current: { windowStart: '2026-08-29', windowEnd: '2026-10-23', validDays: 6 } }),
      region({ id: 'gulf-states', kind: 'NO2_REGION_KIND_CLUSTER', label: 'Gulf states', countryCode: '', changePercent: 3, direction: 'NO2_DIRECTION_UNCHANGED' }),
    ],
    generatedAt: '2026-10-26T06:10:00.000Z',
    stale: false,
    methodVersion: 'no2-activity/v2',
    attribution: ATTRIBUTION,
    unavailableReason: 'NO2_ACTIVITY_UNAVAILABLE_REASON_UNSPECIFIED',
    upstreamUnavailable: false,
    ...overrides,
  };
}

describe('host-mode country brief reader', () => {
  it('accepts the exact request the country brief sends for the NO2 line', async () => {
    let requested = '';
    const client = new EconomicServiceClient('https://www.koreamonitor.test', {
      fetch: (async (input: RequestInfo | URL) => { requested = String(input); throw new Error('captured'); }) as typeof fetch,
    });
    await client.getNo2Activity({ countryCode: 'DE', regionId: '', kind: 'NO2_REGION_KIND_COUNTRY' }).catch(() => {});
    const url = new URL(requested);
    const reader = Object.values(COUNTRY_READERS).find((entry) => entry.path === url.pathname && entry.args.safeParse(Object.fromEntries(url.searchParams)).success);
    assert.ok(reader, `no host reader accepts ${url.pathname}${url.search}`);
  });
});
