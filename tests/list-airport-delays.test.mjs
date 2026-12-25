/**
 * Tests for server/koreamonitor/aviation/v1/list-airport-delays.ts
 *
 * Regression coverage for #3707: airports without telemetry must NOT be
 * published as 'Normal operations / FLIGHT_DELAY_SEVERITY_NORMAL' rows.
 *
 * The handler reads two seed-backed caches:
 *   aviation:delays:faa:v1   — FAA ASWS aggregates for US airports
 *
 * FAA coverage is source-wide. NOTAM coverage is per airport.
 *
 * The 'static source guarantees' section that used to open this file pinned
 * the handler's own boolean names, proto enum literals and panel markup by
 * regex. The handler is invoked for real below with both caches stubbed, which
 * is what actually proves an uncovered airport reports UNKNOWN.
 *
 * Run with: npm run test:data -- --test-name-pattern='airport delays'
 */

import { describe, it, before, beforeEach, mock } from 'node:test';
import assert from 'node:assert/strict';
import { drainResponseHeaders } from '../server/_shared/response-headers.ts';
import { validationFailure } from './helpers/validation-failure.mts';

// 4. Behavioural — actually invoke the handler against stubbed Redis.
//    These are the regression tests the bug report would catch.
// ────────────────────────────────────────────────────────────────────────────

// We can't replace exports on a real ESM module (TypeError: Cannot redefine
// property), so instead we stub at the HTTP boundary the redis helper uses:
// Upstash REST GET/SET via globalThis.fetch. The handler reads:
//   getCachedJson('aviation:delays:faa:v1', true)
//   getCachedJson('seed-meta:aviation:notam', true)
//   getCachedJson('aviation:notam:closures:v2', true)
// and calls setCachedJson on the bootstrap key (we ignore writes).
// loadNotamClosures also touches ICAO_API_KEY env; we leave it unset so
// the "fallback to live fetch" branch is short-circuited.
//
// IMPORTANT: getCachedJson(key, true=raw) bypasses prefixKey, but
// getCachedJson(key) prepends the env-derived prefix. We force a clean
// prefix by setting VERCEL_ENV=production for the duration of these tests.

let listAirportDelays;
const cacheStore = new Map();
const originalFetch = globalThis.fetch;

before(async () => {
  // Make sure the redis helper has the env vars it needs to even attempt
  // a fetch — otherwise it short-circuits to null without hitting our stub.
  process.env.UPSTASH_REDIS_REST_URL = 'https://stub-upstash.test';
  process.env.UPSTASH_REDIS_REST_TOKEN = 'stub-token';
  // Force prefix to '' so getCachedJson(key) — without raw=true — looks up
  // the same key our test populated.
  process.env.VERCEL_ENV = 'production';

  mock.method(globalThis, 'fetch', async (url, _init) => {
    const urlStr = typeof url === 'string' ? url : url instanceof URL ? url.href : url.url;
    // Upstash GET: ${baseUrl}/get/${encodeURIComponent(key)}
    const getMatch = urlStr.match(/\/get\/([^/?#]+)$/);
    if (getMatch) {
      const key = decodeURIComponent(getMatch[1]);
      if (cacheStore.has(key)) {
        const stored = cacheStore.get(key);
        return new Response(JSON.stringify({ result: JSON.stringify(stored) }), {
          status: 200,
          headers: { 'Content-Type': 'application/json' },
        });
      }
      return new Response(JSON.stringify({ result: null }), {
        status: 200,
        headers: { 'Content-Type': 'application/json' },
      });
    }
    // Upstash SET: ${baseUrl}/set/...  → swallow.
    if (urlStr.includes('/set/')) {
      return new Response(JSON.stringify({ result: 'OK' }), {
        status: 200,
        headers: { 'Content-Type': 'application/json' },
      });
    }
    // Anything else → fall through to the real fetch (NOTAM live path is
    // gated behind ICAO_API_KEY which we leave unset, so it won't hit here).
    return originalFetch(url, _init);
  });

  const mod = await import('../server/koreamonitor/aviation/v1/list-airport-delays.ts');
  listAirportDelays = mod.listAirportDelays;
});

beforeEach(() => {
  cacheStore.clear();
  // ICAO_API_KEY unset → loadNotamClosures returns null → no NOTAM merge.
  delete process.env.ICAO_API_KEY;
  delete process.env.SEED_FALLBACK_NOTAM;
});

// NOTAM-only sets. If MONITORED_AIRPORTS shifts, swap to whatever's still in
// each bucket — the assertions are structural, not airport-specific.
const FAA_SAMPLE = 'JFK';            // in FAA_AIRPORTS
const INTL_SAMPLE = 'LHR';           // no FAA coverage
const NOTAM_ONLY_SAMPLE = 'IKA';     // Tehran Imam Khomeini — not in either AS or FAA
const context = () => ({ request: new Request('https://koreamonitor.test/api/aviation/v1/list-airport-delays') });

describe('listAirportDelays handler — coverage gating (#3707)', () => {
  it('rejects declared filters because the seed snapshot has no filtered contract', async () => {
    await assert.rejects(
      listAirportDelays(context(), { pageSize: 100, cursor: '', region: '', minSeverity: '' }),
      validationFailure('page_size', /not supported/),
    );
  });

  it('both caches MISS → every monitored airport emits severity=UNKNOWN', async () => {
    // No cache set.
    const request = new Request('https://koreamonitor.test/api/aviation/v1/list-airport-delays');
    const resp = await listAirportDelays({ request }, {});
    assert.ok(Array.isArray(resp.alerts) && resp.alerts.length > 0, 'must return some rows');

    for (const a of resp.alerts) {
      assert.equal(
        a.severity,
        'FLIGHT_DELAY_SEVERITY_UNKNOWN',
        `airport ${a.iata}: must be UNKNOWN when both source caches miss (was: ${a.severity})`,
      );
      assert.equal(
        a.source,
        'FLIGHT_DELAY_SOURCE_UNSPECIFIED',
        `airport ${a.iata}: source must be UNSPECIFIED when uncovered (was: ${a.source})`,
      );
    }

    // And critically: no fabricated NORMAL row exists.
    const normalCount = resp.alerts.filter(a => a.severity === 'FLIGHT_DELAY_SEVERITY_NORMAL').length;
    assert.equal(normalCount, 0, 'must not fabricate NORMAL rows when no telemetry available');
    assert.equal(drainResponseHeaders(request)?.['X-No-Cache'], '1',
      'unavailable required delay seeds must not produce a cacheable UNKNOWN map');
  });

  it('FAA hit with empty alerts → US airports = NORMAL/FAA, non-US = UNKNOWN', async () => {
    cacheStore.set('aviation:delays:faa:v1', { alerts: [] });

    const resp = await listAirportDelays(context(), {});

    const faaRow = resp.alerts.find(a => a.iata === FAA_SAMPLE);
    assert.ok(faaRow, `must include ${FAA_SAMPLE} row`);
    assert.equal(faaRow.severity, 'FLIGHT_DELAY_SEVERITY_NORMAL',
      `${FAA_SAMPLE}: FAA cache hit (no alerts) means normal operations`);
    assert.equal(faaRow.source, 'FLIGHT_DELAY_SOURCE_FAA',
      `${FAA_SAMPLE}: source should be FAA, not COMPUTED`);

    const intlRow = resp.alerts.find(a => a.iata === INTL_SAMPLE);
    assert.ok(intlRow, `must include ${INTL_SAMPLE} row`);
    assert.equal(intlRow.severity, 'FLIGHT_DELAY_SEVERITY_UNKNOWN',
      `${INTL_SAMPLE}: no FAA or NOTAM coverage — must NOT be marked normal`);
    assert.equal(intlRow.source, 'FLIGHT_DELAY_SOURCE_UNSPECIFIED',
      `${INTL_SAMPLE}: source UNSPECIFIED when uncovered`);

    const notamOnlyRow = resp.alerts.find(a => a.iata === NOTAM_ONLY_SAMPLE);
    assert.ok(notamOnlyRow, `must include ${NOTAM_ONLY_SAMPLE} row`);
    assert.equal(notamOnlyRow.severity, 'FLIGHT_DELAY_SEVERITY_UNKNOWN',
      `${NOTAM_ONLY_SAMPLE}: NOTAM-only airport with no NOTAM and neither source → UNKNOWN`);
  });

  it('FAA hit with one active alert → alerted airport keeps alert, covered peers = NORMAL with right source', async () => {
    const jfkAlert = {
      id: 'faa-JFK',
      iata: 'JFK',
      icao: 'KJFK',
      name: 'John F. Kennedy International',
      city: 'New York',
      country: 'USA',
      location: { latitude: 40.6413, longitude: -73.7781 },
      region: 'AIRPORT_REGION_AMERICAS',
      delayType: 'FLIGHT_DELAY_TYPE_GROUND_DELAY',
      severity: 'FLIGHT_DELAY_SEVERITY_MAJOR',
      avgDelayMinutes: 60,
      delayedFlightsPct: 35,
      cancelledFlights: 0,
      totalFlights: 0,
      reason: 'WX',
      source: 'FLIGHT_DELAY_SOURCE_FAA',
      updatedAt: Date.now(),
    };
    cacheStore.set('aviation:delays:faa:v1', { alerts: [jfkAlert] });

    const resp = await listAirportDelays(context(), {});

    // JFK keeps its alert verbatim (apart from possibly enriched fields).
    const jfkOut = resp.alerts.find(a => a.iata === 'JFK');
    assert.ok(jfkOut);
    assert.equal(jfkOut.severity, 'FLIGHT_DELAY_SEVERITY_MAJOR',
      'alerted airport must retain its real severity, not be overwritten by NORMAL');
    assert.equal(jfkOut.source, 'FLIGHT_DELAY_SOURCE_FAA');

    // A peer US airport (FAA-covered, not in alerts) → NORMAL with FAA source.
    const peerFaa = resp.alerts.find(a => a.iata === 'LAX');
    assert.ok(peerFaa);
    assert.equal(peerFaa.severity, 'FLIGHT_DELAY_SEVERITY_NORMAL');
    assert.equal(peerFaa.source, 'FLIGHT_DELAY_SOURCE_FAA',
      'FAA-covered peer must be sourced to FAA, not COMPUTED');

    const notamOnly = resp.alerts.find(a => a.iata === NOTAM_ONLY_SAMPLE);
    assert.ok(notamOnly);
    assert.equal(notamOnly.severity, 'FLIGHT_DELAY_SEVERITY_UNKNOWN',
      'NOTAM-only airport with no NOTAM and no FAA coverage → UNKNOWN');
  });

  it('a NOTAM-only airport the NOTAM feed covers is open, not UNKNOWN; a closure still wins', async () => {
    cacheStore.set('aviation:delays:faa:v1', { alerts: [] });
    cacheStore.set('aviation:notam:closures:v2', {
      closedIcaos: ['OEJN'], restrictedIcaos: [], reasons: { OEJN: 'AD CLSD' },
      coveredIcaos: ['OEJN', 'OIIE'],
    });

    const resp = await listAirportDelays(context(), {});

    const open = resp.alerts.find(a => a.iata === NOTAM_ONLY_SAMPLE);
    assert.equal(open.severity, 'FLIGHT_DELAY_SEVERITY_NORMAL');
    assert.equal(open.source, 'FLIGHT_DELAY_SOURCE_NOTAM');
    assert.equal(open.reason, 'Open');
    assert.equal(resp.alerts.find(a => a.iata === 'JED').severity, 'FLIGHT_DELAY_SEVERITY_SEVERE');
    // The feed carried nothing for Oslo, so Oslo stays UNKNOWN.
    assert.equal(resp.alerts.find(a => a.iata === 'OSL').severity, 'FLIGHT_DELAY_SEVERITY_UNKNOWN');
  });

  it('a malformed FAA cache payload (missing alerts array) is treated as a MISS', async () => {
    // Defensive: an unrelated object stored at the key (e.g. wrong shape after
    // a schema change without a key bump) must NOT register as "covered" —
    // otherwise we'd revert to fabricating NORMAL rows for every FAA airport.
    cacheStore.set('aviation:delays:faa:v1', { notTheRightField: true });

    const resp = await listAirportDelays(context(), {});
    const faa = resp.alerts.find(a => a.iata === FAA_SAMPLE);
    assert.equal(faa.severity, 'FLIGHT_DELAY_SEVERITY_UNKNOWN',
      'malformed FAA payload must not be treated as coverage');
  });

  it('marks a null FAA alert as unavailable instead of cacheable coverage', async () => {
    cacheStore.set('aviation:delays:faa:v1', { alerts: [null] });
    const request = context().request;
    const response = await listAirportDelays({ request }, {});
    assert.equal(drainResponseHeaders(request)?.['X-No-Cache'], '1');
    assert.equal(response.alerts.find(a => a.iata === FAA_SAMPLE)?.severity, 'FLIGHT_DELAY_SEVERITY_UNKNOWN');
  });
});
