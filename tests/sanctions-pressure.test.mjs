import { after, before, beforeEach, describe, it, mock } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { build } from 'esbuild';

const root = resolve(dirname(fileURLToPath(import.meta.url)), '..');

const handlerSrc = readFileSync('server/worldmonitor/sanctions/v1/list-sanctions-pressure.ts', 'utf8');
const seedSrc = readFileSync('scripts/seed-sanctions-pressure.mjs', 'utf8');
const healthSrc = readFileSync('api/health.js', 'utf8');
const seedHealthSrc = readFileSync('api/seed-health.js', 'utf8');

const protoSrc = readFileSync('proto/worldmonitor/sanctions/v1/list_sanctions_pressure.proto', 'utf8');
const clientGenSrc = readFileSync('src/generated/client/worldmonitor/sanctions/v1/service_client.ts', 'utf8');
const serverGenSrc = readFileSync('src/generated/server/worldmonitor/sanctions/v1/service_server.ts', 'utf8');

describe('sanctions pressure SEMA contract', () => {
  it('uses the previously-unassigned protobuf tags 12 and 13', () => {
    assert.match(protoSrc, /int32\s+sema_count\s*=\s*12;/);
    assert.match(protoSrc, /optional\s+string\s+sema_error\s*=\s*13;/);
  });

  it('generates typed SEMA fields for both client and server bindings', () => {
    for (const generated of [clientGenSrc, serverGenSrc]) {
      const response = generated.match(/export interface ListSanctionsPressureResponse \{[^}]*\}/)?.[0];
      assert.ok(response, 'generated sanctions response interface must exist');
      assert.match(response, /semaCount:\s*number;/);
      assert.match(response, /semaError\?:\s*string;/);
    }
  });
});

// ---------------------------------------------------------------------------
// Gold standard: handler must be Redis-read-only (no XML parsing, no live fetch)
// ---------------------------------------------------------------------------
describe('handler: gold standard compliance', () => {
  it('handler does not import XMLParser (no live OFAC fetch at edge)', () => {
    assert.ok(
      !handlerSrc.includes('XMLParser'),
      'handler must not import XMLParser: Vercel reads Redis only, Railway makes all external API calls',
    );
  });

  it('handler does not define OFAC_SOURCES (no direct OFAC HTTP from edge)', () => {
    assert.ok(
      !handlerSrc.includes('OFAC_SOURCES'),
      'handler must not define OFAC_SOURCES: all OFAC fetching belongs in the Railway seed script',
    );
  });

  it('handler uses getCachedJson for Redis read', () => {
    assert.match(
      handlerSrc,
      /getCachedJson\(REDIS_CACHE_KEY/,
      'handler must read from Redis via getCachedJson',
    );
  });
});

// ---------------------------------------------------------------------------
// _state must not leak to API clients
// ---------------------------------------------------------------------------
describe('handler: _state stripping', () => {
  it('handler destructures _state before spreading data', () => {
    assert.match(
      handlerSrc,
      /_state.*_discarded/s,
      'handler must destructure _state out to prevent leaking seed internals to API clients',
    );
  });

  it('seed stores the full ID baseline separately under STATE_KEY', () => {
    assert.match(
      seedSrc,
      /extraKeys.*STATE_KEY/s,
      'extraKeys must reference STATE_KEY to write _state separately from canonical payload',
    );
  });

  it('seed writes country counts only through afterPublish metadata path', () => {
    const extraKeysBlock = seedSrc.match(/extraKeys:\s*\[([\s\S]*?)\]/)?.[1];
    assert.ok(extraKeysBlock, 'seed must declare its extraKeys contract');
    assert.doesNotMatch(
      extraKeysBlock,
      /COUNTRY_COUNTS_KEY/,
      'COUNTRY_COUNTS_KEY must not be duplicated in extraKeys; afterPublish writes it with seed-meta for health',
    );
    assert.match(
      seedSrc,
      /writeExtraKeyWithMeta\(\s*COUNTRY_COUNTS_KEY/s,
      'afterPublish must keep writing COUNTRY_COUNTS_KEY with freshness metadata',
    );
  });

  it('preserves every afterPublish companion key and its seed metadata on failed runs', () => {
    const preserveBlock = seedSrc.match(/preserveKeys:\s*\[([\s\S]*?)\]/)?.[1];
    assert.ok(preserveBlock, 'seed must declare afterPublish companion keys for runSeed preservation');
    for (const key of [
      'ENTITY_INDEX_KEY',
      'ENTITY_INDEX_META_KEY',
      'COUNTRY_COUNTS_KEY',
      'COUNTRY_COUNTS_META_KEY',
    ]) {
      assert.match(preserveBlock, new RegExp(`\\b${key}\\b`),
        `${key} must retain last-good data or metadata when OFAC fetches fail`);
    }
  });
});

// ---------------------------------------------------------------------------
// Seed: sequential fetch to avoid OOM on Railway 512MB
// ---------------------------------------------------------------------------
describe('seed: memory safety', () => {
  it('seed fetches OFAC sources sequentially (not Promise.all)', () => {
    const fnStart = seedSrc.indexOf('async function fetchSanctionsPressure()');
    const fnEnd = seedSrc.indexOf('\nfunction validate(');
    const fnBody = seedSrc.slice(fnStart, fnEnd);
    assert.ok(
      !fnBody.includes('Promise.all(OFAC_SOURCES'),
      'seed must not fetch both OFAC XML files concurrently: combined parse can exceed 512MB heap limit',
    );
  });
});

// ---------------------------------------------------------------------------
// Seed: DEFAULT_RECENT_LIMIT must not exceed handler MAX_ITEMS_LIMIT
// ---------------------------------------------------------------------------
describe('sanctions seed: DEFAULT_RECENT_LIMIT vs MAX_ITEMS_LIMIT', () => {
  it('seed DEFAULT_RECENT_LIMIT does not exceed handler MAX_ITEMS_LIMIT (60)', () => {
    const match = seedSrc.match(/const DEFAULT_RECENT_LIMIT\s*=\s*(\d+)/);
    assert.ok(match, 'DEFAULT_RECENT_LIMIT must be defined in seed script');
    const seedLimit = Number(match[1]);
    const handlerMatch = handlerSrc.match(/const MAX_ITEMS_LIMIT\s*=\s*(\d+)/);
    assert.ok(handlerMatch, 'MAX_ITEMS_LIMIT must be defined in handler');
    const handlerLimit = Number(handlerMatch[1]);
    assert.ok(
      seedLimit <= handlerLimit,
      `DEFAULT_RECENT_LIMIT (${seedLimit}) must not exceed MAX_ITEMS_LIMIT (${handlerLimit}): entries above the handler limit are never served`,
    );
  });
});

describe('sanctions seed: production freshness contract', () => {
  function maxStaleMin(name) {
    const match = healthSrc.match(new RegExp(`${name}:\\s*\\{[^}]*maxStaleMin:\\s*(\\d+)`));
    assert.ok(match, `${name}.maxStaleMin must be declared`);
    return Number(match[1]);
  }

  it('co-produced pressure and entity keys alarm on the same two-missed-run boundary', () => {
    assert.equal(maxStaleMin('sanctionsPressure'), 720);
    assert.equal(maxStaleMin('sanctionsEntities'), 720);
    const seedHealthEntity = seedHealthSrc.match(/'sanctions:entities':\s*\{[^}]*intervalMin:\s*(\d+)/);
    assert.ok(seedHealthEntity, '/api/seed-health must register the sanctions entity companion');
    assert.equal(Number(seedHealthEntity[1]), 360,
      '/api/seed-health must use the same 6h producer cadence as sanctions pressure');
  });

  it('keeps data alive beyond both paired freshness alarms', () => {
    const ttlMatch = seedSrc.match(/const CACHE_TTL\s*=\s*(\d+)\s*\*\s*60\s*\*\s*60/);
    assert.ok(ttlMatch, 'sanctions CACHE_TTL must stay expressed in whole hours');
    const ttlMinutes = Number(ttlMatch[1]) * 60;

    assert.ok(ttlMinutes > maxStaleMin('sanctionsPressure'),
      'canonical pressure data must still exist when STALE_SEED first alarms');
    assert.ok(ttlMinutes > maxStaleMin('sanctionsEntities'),
      'entity data must still exist when STALE_SEED first alarms');
  });

  it('gives the serial recovery ladder a deadline above its two-source worst case', () => {
    function optionMs(name) {
      const match = seedSrc.match(new RegExp(`${name}:\\s*(\\d[\\d_]*)`));
      assert.ok(match, `${name} must be explicit for the OFAC recovery budget`);
      return Number(match[1].replaceAll('_', ''));
    }

    assert.match(seedSrc, /fetchPhaseTimeoutMs: FETCH_PHASE_TIMEOUT_MS,/);
    const fetchPhaseTimeoutMs = Number(seedSrc.match(/const FETCH_PHASE_TIMEOUT_MS = (\d[\d_]*);/)[1].replaceAll('_', ''));
    const lockTtlMs = optionMs('lockTtlMs');
    assert.ok(fetchPhaseTimeoutMs >= 7 * 60 * 1000,
      'the two serial OFAC source ladders need at least a seven-minute fetch budget');
    assert.ok(lockTtlMs > fetchPhaseTimeoutMs,
      'the lock must outlive the explicit fetch deadline during slow recovery');
  });
});

const REDIS_KEY = 'sanctions:pressure:v1';
const ENTERPRISE_KEY = 'wm-sanctions-contract-test';
const originalFetch = globalThis.fetch;
const originalEnv = Object.fromEntries([
  'UPSTASH_REDIS_REST_URL',
  'UPSTASH_REDIS_REST_TOKEN',
  'VERCEL_ENV',
  'WORLDMONITOR_VALID_KEYS',
].map((key) => [key, process.env[key]]));
const cacheStore = new Map();
let bootstrapPayload;
let listSanctionsPressure;

function entry(name = 'Kept OFAC designation') {
  return {
    id: 'SDN:9',
    name,
    entityType: 'SANCTIONS_ENTITY_TYPE_ENTITY',
    countryCodes: ['CA'],
    countryNames: ['Canada'],
    programs: ['SDN'],
    sourceLists: ['SDN'],
    effectiveAt: '1700000000000',
    isNew: false,
    note: '',
  };
}

function cachedPayload(overrides = {}) {
  return {
    entries: [entry()],
    countries: [],
    programs: [],
    fetchedAt: '1700000000000',
    datasetDate: '1699000000000',
    totalCount: 1,
    sdnCount: 1,
    consolidatedCount: 0,
    semaCount: 3,
    newEntryCount: 0,
    vesselCount: 0,
    aircraftCount: 0,
    ...overrides,
  };
}

before(async () => {
  process.env.UPSTASH_REDIS_REST_URL = 'https://stub-upstash.test';
  process.env.UPSTASH_REDIS_REST_TOKEN = 'stub-token';
  process.env.VERCEL_ENV = 'production';
  process.env.WORLDMONITOR_VALID_KEYS = ENTERPRISE_KEY;

  mock.method(globalThis, 'fetch', async (url, init) => {
    const urlString = typeof url === 'string' ? url : url instanceof URL ? url.href : url.url;
    const redisGet = urlString.match(/\/get\/([^/?#]+)$/);
    if (redisGet) {
      const key = decodeURIComponent(redisGet[1]);
      return new Response(JSON.stringify({
        result: cacheStore.has(key) ? JSON.stringify(cacheStore.get(key)) : null,
      }), {
        status: 200,
        headers: { 'Content-Type': 'application/json' },
      });
    }
    if (urlString.includes('/api/bootstrap?keys=sanctionsPressure')) {
      return new Response(JSON.stringify({ data: { sanctionsPressure: bootstrapPayload } }), {
        status: 200,
        headers: { 'Content-Type': 'application/json' },
      });
    }
    return originalFetch(url, init);
  });

  ({ listSanctionsPressure } = await import('../server/worldmonitor/sanctions/v1/list-sanctions-pressure.ts'));
});

beforeEach(() => {
  cacheStore.clear();
  bootstrapPayload = undefined;
});

after(() => {
  mock.restoreAll();
  for (const [key, value] of Object.entries(originalEnv)) {
    if (value == null) delete process.env[key];
    else process.env[key] = value;
  }
  delete globalThis[FRONTEND_STATE_KEY];
});

function premiumContext() {
  const request = new Request('https://worldmonitor.test/api/sanctions/v1/list-sanctions-pressure', {
    headers: { 'X-WorldMonitor-Key': ENTERPRISE_KEY },
  });
  return { request, pathParams: {}, headers: {} };
}

describe('listSanctionsPressure typed SEMA behavior', () => {
  it('returns a healthy SEMA count without an error', async () => {
    cacheStore.set(REDIS_KEY, cachedPayload());
    const response = await listSanctionsPressure(premiumContext(), { maxItems: 25 });

    assert.equal(response.semaCount, 3);
    assert.equal(response.semaError, undefined);
    assert.equal(response.entries[0]?.name, 'Kept OFAC designation');
  });

  it('keeps OFAC visible and returns typed degradation when SEMA failed', async () => {
    cacheStore.set(REDIS_KEY, cachedPayload({ semaCount: 0, semaError: 'SEMA HTTP 503' }));
    const response = await listSanctionsPressure(premiumContext(), { maxItems: 25 });

    assert.equal(response.totalCount, 1);
    assert.equal(response.entries[0]?.sourceLists[0], 'SDN');
    assert.equal(response.semaCount, 0);
    assert.equal(response.semaError, 'SEMA HTTP 503');
  });

  it('normalizes an old cached payload to protobuf defaults', async () => {
    const oldPayload = cachedPayload();
    delete oldPayload.semaCount;
    cacheStore.set(REDIS_KEY, oldPayload);

    const response = await listSanctionsPressure(premiumContext(), { maxItems: 25 });
    assert.equal(response.semaCount, 0);
    assert.equal(response.semaError, undefined);
  });

  it('returns typed defaults for an empty cache', async () => {
    const empty = await listSanctionsPressure(premiumContext(), { maxItems: 25 });
    assert.equal(empty.semaCount, 0);
    assert.equal(empty.semaError, undefined);
  });

  it('moves the legacy XX row outside the country list without changing totals', async () => {
    const unknown = { countryCode: 'XX', countryName: 'Unknown', entryCount: 4, newEntryCount: 0, vesselCount: 3, aircraftCount: 1 };
    const russia = { countryCode: 'RU', countryName: 'Russia', entryCount: 2, newEntryCount: 0, vesselCount: 1, aircraftCount: 0 };
    cacheStore.set(REDIS_KEY, cachedPayload({ countries: [unknown, russia], totalCount: 6, vesselCount: 4, aircraftCount: 1 }));
    const response = await listSanctionsPressure(premiumContext(), { maxItems: 25 });
    assert.deepEqual(response.countries, [russia]);
    assert.deepEqual(response.unattributed, { entryCount: 4, vesselCount: 3, aircraftCount: 1 });
    assert.equal(response.totalCount, 6);
    assert.equal(response.vesselCount, 4);
    assert.equal(response.aircraftCount, 1);
  });

  it('serves vessel flag registries apart from countries, and none for older snapshots', async () => {
    const panama = { countryCode: 'PA', countryName: 'Panama', vesselCount: 276, newVesselCount: 2 };
    cacheStore.set(REDIS_KEY, cachedPayload({ flagRegistries: [panama] }));
    assert.deepEqual((await listSanctionsPressure(premiumContext(), { maxItems: 25 })).flagRegistries,
      [{ ...panama, aircraftCount: 0, newAircraftCount: 0 }]);
    cacheStore.set(REDIS_KEY, cachedPayload());
    assert.deepEqual((await listSanctionsPressure(premiumContext(), { maxItems: 25 })).flagRegistries, []);
  });

  // The same seed is served anonymously by /api/bootstrap, so the RPC is free
  // too: a Pro gate here only hid the data from API callers.
  it('serves anonymous callers the same payload as credentialed callers', async () => {
    cacheStore.set(REDIS_KEY, cachedPayload());
    const anonymousRequest = new Request('https://worldmonitor.test/api/sanctions/v1/list-sanctions-pressure');
    const anonymous = await listSanctionsPressure(
      { request: anonymousRequest, pathParams: {}, headers: {} },
      { maxItems: 25 },
    );
    assert.deepEqual(anonymous, await listSanctionsPressure(premiumContext(), { maxItems: 25 }));
    assert.equal(anonymous.entries.length, 1);
  });

  it('returns the unavailable sentinel for a published all-source expiry', async () => {
    cacheStore.set(REDIS_KEY, cachedPayload({ totalCount: 0, entries: [], semaCount: 0, semaError: 'SEMA_INGEST_FAILED' }));
    const response = await listSanctionsPressure(premiumContext(), { maxItems: 25 });
    assert.equal(response.totalCount, 0);
    assert.equal(response.fetchedAt, '0');
    assert.deepEqual(response.entries, []);
  });

  it('serializes both SEMA fields over the generated RPC route', async () => {
    cacheStore.set(REDIS_KEY, cachedPayload({
      semaCount: 0, semaError: 'SEMA parse failed',
      _state: { schemaVersion: 1, population: 'top-12-first-iso2-display-v1', comparison: { from: '1699000000000' } },
    }));
    const { createSanctionsServiceRoutes } = await import('../src/generated/server/worldmonitor/sanctions/v1/service_server.ts');
    const [route] = createSanctionsServiceRoutes({
      listSanctionsPressure,
      lookupSanctionEntity: async () => ({ results: [], total: 0, source: '' }),
    });
    const response = await route.handler(new Request(
      'https://worldmonitor.test/api/sanctions/v1/list-sanctions-pressure?max_items=25',
      { headers: { 'X-WorldMonitor-Key': ENTERPRISE_KEY } },
    ));
    const body = await response.json();

    assert.equal(body.semaCount, 0);
    assert.equal(body.semaError, 'SEMA parse failed');
    assert.equal(body.entries[0]?.sourceLists[0], 'SDN');
    assert.equal(Object.hasOwn(body, '_state'), false);
    assert.equal(Object.hasOwn(body, 'pressureMetadata'), false);
  });
});

const FRONTEND_STATE_KEY = '__wmSanctionsContractTestState';
let bundleSequence = 0;
