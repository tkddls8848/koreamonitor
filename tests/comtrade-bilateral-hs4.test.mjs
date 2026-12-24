import { readdirSync, readFileSync as originalReadFileSync, statSync } from 'node:fs';
function readFileSync(path, options) {
  const content = originalReadFileSync(path, options);
  if (typeof content === 'string') {
    return content.replace(/\r\n/g, '\n');
  }
  return content;
}
import { join } from 'node:path';
import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { candidatePeriods } from '../scripts/seed-comtrade-bilateral-hs4.mjs';
import { createCountryDeepDivePanelHarness } from './helpers/country-deep-dive-panel-harness.mjs';

const root = join(import.meta.dirname, '..');

// ─── sebuf handler ───────────────────────────────────────────────────────────

describe('getCountryProducts sebuf handler (server/worldmonitor/supply-chain/v1/get-country-products.ts)', () => {
  const filePath = join(root, 'server', 'worldmonitor', 'supply-chain', 'v1', 'get-country-products.ts');
  const src = readFileSync(filePath, 'utf-8');

  it('exports getCountryProducts as the sebuf handler entry point', () => {
    assert.ok(
      /export\s+async\s+function\s+getCountryProducts/.test(src),
      'must export an async getCountryProducts(ctx, req) handler',
    );
  });

  it('validates iso2 as an assigned ISO 3166-1 alpha-2 code', () => {
    // Shape alone let ZZ through to an unsupported_reporter sentinel write;
    // tests/country-code-membership-writes.test.mts checks the behavior.
    assert.ok(
      src.includes('isAssignedCountryCode(iso2)'),
      'must validate iso2 by membership, not just a two-uppercase-letter shape',
    );
  });

  it('reads from raw Upstash Redis (skip env-prefix) so seeder writes resolve', () => {
    assert.ok(
      /readCachedJson\([^,]+,\s*true\)/.test(src),
      'must call readCachedJson(key, true) so the raw seeder key is read',
    );
  });

  it('reads the comtrade:bilateral-hs4 key keyed by iso2', () => {
    assert.ok(
      /comtrade:bilateral-hs4:\$\{iso2\}:v1/.test(src),
      'must read comtrade:bilateral-hs4:${iso2}:v1',
    );
  });
});

// ─── Seeder structure ────────────────────────────────────────────────────────

describe('Comtrade bilateral HS4 seeder (scripts/seed-comtrade-bilateral-hs4.mjs)', () => {
  const filePath = join(root, 'scripts', 'seed-comtrade-bilateral-hs4.mjs');
  const src = readFileSync(filePath, 'utf-8');

  it('uses acquireLockSafely for distributed locking', () => {
    assert.ok(
      src.includes('acquireLockSafely'),
      'seeder: must use acquireLockSafely to prevent concurrent runs',
    );
  });

  it('calls releaseLock in a finally block', () => {
    const finallyIdx = src.lastIndexOf('finally');
    const releaseIdx = src.indexOf('releaseLock', finallyIdx);
    assert.ok(
      finallyIdx !== -1 && releaseIdx !== -1 && releaseIdx > finallyIdx,
      'seeder: must call releaseLock in a finally block to guarantee lock cleanup',
    );
  });

  it('has isMain guard at the bottom (prevents automatic execution on import)', () => {
    assert.ok(
      src.includes("process.argv[1]?.endsWith('seed-comtrade-bilateral-hs4.mjs')"),
      'seeder: must have isMain guard checking process.argv[1]',
    );
    const isMainIdx = src.indexOf('isMain');
    const mainCallIdx = src.indexOf('main()', isMainIdx);
    assert.ok(
      isMainIdx !== -1 && mainCallIdx !== -1,
      'seeder: isMain guard must gate the main() call',
    );
  });

  it('reads COMTRADE_PRIMARY_API_KEYS from environment', () => {
    assert.ok(
      src.includes('process.env.COMTRADE_PRIMARY_API_KEYS'),
      'seeder: must read COMTRADE_PRIMARY_API_KEYS from environment for API authentication',
    );
  });

  it('implements key rotation via getNextKey pattern', () => {
    assert.ok(
      src.includes('getNextKey'),
      'seeder: must implement getNextKey for API key rotation across requests',
    );
    assert.ok(
      src.includes('keyIndex'),
      'seeder: key rotation must track index via keyIndex',
    );
    assert.ok(
      src.includes('COMTRADE_KEYS.length'),
      'seeder: key rotation must cycle through all available keys',
    );
  });

  it('keeps bulk country payloads alive across the monthly Railway cadence', () => {
    const ttlMatch = src.match(/const TTL_SECONDS = (\d+)/);
    assert.ok(
      ttlMatch && Number(ttlMatch[1]) >= 35 * 86_400,
      'seeder: TTL_SECONDS must cover a 31-day month plus at least 4 days of deploy/missed-tick slack',
    );
  });

  it('falls back to an earlier period per-reporter when the primary period is empty', () => {
    // Behavioural, not a source grep: the helper now lives in
    // shared/comtrade-period.mjs and is re-exported, so a text match on
    // `export function candidatePeriods` would fail on a working seeder — and,
    // worse, would pass on a broken one that merely kept the token.
    assert.deepEqual(
      candidatePeriods(new Date('2026-07-02T00:00:00Z')),
      ['2024', '2023'],
      'seeder: a reporter that has not filed (y-2) must still be retried at (y-3)',
    );
    assert.match(
      src,
      /if \(batch1\.length > 0 \|\| batch2\.length > 0\) break;/,
      'seeder: must stop retrying a reporter as soon as a period returns records',
    );
  });

  it('does not carry a hardcoded fallback year — must derive from the requested period', () => {
    assert.doesNotMatch(
      src,
      /latestYear \|\| 202\d\b/,
      'seeder: year fallback must track the requested period, not a hardcoded year that goes stale',
    );
  });

  it('caps total requests under the UN Comtrade 500/mo quota even with the period fallback', () => {
    assert.ok(
      /REQUEST_BUDGET/.test(src),
      'seeder: the (y-3) fallback can double request volume for reporters empty on (y-2) — must be guarded by a request budget',
    );
  });

  it('META_KEY follows seed-meta: convention', () => {
    const match = src.match(/META_KEY\s*=\s*'(seed-meta:[^']+)'/);
    assert.ok(
      match,
      'seeder: META_KEY must follow the seed-meta: prefix convention',
    );
    assert.strictEqual(
      match[1],
      'seed-meta:comtrade:bilateral-hs4',
      'seeder: META_KEY must be seed-meta:comtrade:bilateral-hs4',
    );
  });

  it('KEY_PREFIX follows expected pattern', () => {
    const match = src.match(/KEY_PREFIX\s*=\s*'([^']+)'/);
    assert.ok(
      match,
      'seeder: KEY_PREFIX must be defined',
    );
    assert.strictEqual(
      match[1],
      'comtrade:bilateral-hs4:',
      'seeder: KEY_PREFIX must be comtrade:bilateral-hs4:',
    );
  });

  it('derives HS4 codes from both reviewed registries within the two-request budget', async () => {
    const { HS4_CODES, MAX_HS4_CODES_PER_BATCH } = await import('../scripts/seed-comtrade-bilateral-hs4.mjs');
    assert.ok(HS4_CODES.length > 20, 'the vulnerability registry must add reviewed commodity headings');
    assert.ok(
      HS4_CODES.length <= MAX_HS4_CODES_PER_BATCH * 2,
      `seeder must preserve the two-request-per-country quota shape, got ${HS4_CODES.length} codes`,
    );
  });

  it('does NOT write empty data to Redis on fetch failure (preserves existing data)', () => {
    assert.ok(
      src.includes('preserving existing data'),
      'seeder: catch block must log that existing data is preserved on failure',
    );
    const catchBlock = src.slice(
      src.indexOf("fetch failed, preserving existing data"),
    );
    assert.ok(
      catchBlock.includes('failedCount++'),
      'seeder: failed fetches must increment failedCount without writing empty data to Redis',
    );
    assert.ok(
      !catchBlock.startsWith('commands.push'),
      'seeder: catch block must NOT push SET commands for failed countries',
    );
  });

  it('handles 429 rate limiting with sleep and retry', () => {
    assert.ok(
      src.includes('429'),
      'seeder: must detect HTTP 429 rate limit responses',
    );
    assert.ok(
      src.includes('rate-limited'),
      'seeder: must log rate limit events',
    );
    // Matches bare `sleep(60_000)` or indirected `_retrySleep(60_000)` — the
    // latter is the test-injectable form used so retry unit tests don't
    // actually sleep 60s. Either form preserves the 60s production cadence.
    assert.ok(
      /\b(?:_retrySleep|sleep)\(60[_]?000\)/.test(src),
      'seeder: must wait 60 seconds on 429 before retrying',
    );
  });

  it('exports main() function for external invocation', () => {
    assert.ok(
      /export\s+async\s+function\s+main/.test(src),
      'seeder: must export main() for use by orchestration scripts',
    );
  });

  it('writes seed-meta with fetchedAt and recordCount fields', () => {
    assert.ok(
      src.includes('fetchedAt'),
      'seeder: seed-meta must include fetchedAt timestamp',
    );
    assert.ok(
      src.includes('recordCount'),
      'seeder: seed-meta must include recordCount',
    );
  });

  it('extends TTL on lock-skipped path (prevents stale data when another instance runs)', () => {
    const skippedIdx = src.indexOf('lock.skipped');
    assert.ok(skippedIdx !== -1, 'seeder: must check lock.skipped');
    const extendIdx = src.indexOf('extendExistingTtl', skippedIdx);
    assert.ok(
      extendIdx !== -1 && extendIdx - skippedIdx < 300,
      'seeder: must call extendExistingTtl when lock is skipped',
    );
  });

  it('defines COMTRADE_REPORTER_OVERRIDES for all countries with non-standard Comtrade codes', () => {
    assert.ok(
      src.includes("require('../shared/comtrade-reporter-overrides.json')"),
      'seeder: must read the shared reporter override file to handle non-standard Comtrade reporter codes',
    );
    const overrides = JSON.parse(readFileSync(join(root, 'shared', 'comtrade-reporter-overrides.json'), 'utf8'));
    assert.equal(overrides.FR, '251', "shared overrides must map FR to '251'");
    assert.equal(overrides.IT, '381', "shared overrides must map IT to '381'");
    assert.equal(overrides.US, '842', "shared overrides must map US to '842'");
    assert.equal(overrides.IN, '699', "shared overrides must map IN to '699'");
    assert.equal(overrides.TW, '490', "shared overrides must map TW to '490'");
    assert.equal(overrides.NO, '579', "shared overrides must map NO to '579'");
    assert.equal(overrides.CH, '757', "shared overrides must map CH to '757'");
  });

  it('applies COMTRADE_REPORTER_OVERRIDES before falling back to ISO2_TO_UN for reporter code lookup', () => {
    const overrideIdx = src.indexOf('COMTRADE_REPORTER_OVERRIDES[iso2]');
    const iso2ToUnIdx = src.indexOf('ISO2_TO_UN[iso2]', overrideIdx);
    assert.ok(
      overrideIdx !== -1,
      'seeder: must use COMTRADE_REPORTER_OVERRIDES when resolving the Comtrade reporter code',
    );
    assert.ok(
      iso2ToUnIdx !== -1 && iso2ToUnIdx > overrideIdx,
      'seeder: COMTRADE_REPORTER_OVERRIDES must be checked before ISO2_TO_UN (override takes precedence)',
    );
  });
});

// ─── Lazy fallback reporter-code parity ─────────────────────────────────────

describe('Comtrade bilateral HS4 lazy fallback (server/worldmonitor/supply-chain/v1/_bilateral-hs4-lazy.ts)', () => {
  const filePath = join(root, 'server', 'worldmonitor', 'supply-chain', 'v1', '_bilateral-hs4-lazy.ts');
  const src = readFileSync(filePath, 'utf-8');

  it('reads the shared Comtrade reporter override file', () => {
    assert.ok(
      src.includes("shared/comtrade-reporter-overrides.json"),
      'lazy fallback: must use the shared reporter override file so NO/CH drift does not regress',
    );
  });

  it('uses the stable HS route and an explicit safely-final annual period', () => {
    assert.ok(
      src.includes('/public/v1/preview/C/A/HS'),
      'lazy fallback: must use the stable HS API route classifier',
    );
    assert.match(
      src,
      /searchParams\.set\('period',\s*recentPeriod\(\)\)/,
      'lazy fallback: must request an explicit annual period instead of accepting a successful empty response',
    );
  });

  it('does not carry a stale IN/TW-only inline override map', () => {
    assert.ok(
      !/COMTRADE_REPORTER_OVERRIDES:\s*Record<string,\s*string>\s*=\s*\{\s*IN:\s*'699',\s*TW:\s*'490'\s*\}/.test(src),
      'lazy fallback: must not define an independent IN/TW-only override map',
    );
  });
});

describe('Comtrade reporter-code source-of-truth guard', () => {
  function isRuntimeAuditFixture(name) {
    return name === '_bundle-runner-test-run.mjs'
      || /^_bundle-runner-test-(?:run|hook)-[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}\.mjs$/u.test(name)
      || name.startsWith('_bundle-fixture-');
  }

  function collectRuntimeSources(dir) {
    const out = [];
    for (const name of readdirSync(dir)) {
      if (isRuntimeAuditFixture(name)) continue;
      const filePath = join(dir, name);
      const stat = statSync(filePath);
      if (stat.isDirectory()) {
        if (name === 'generated' || name === 'node_modules' || name === '__tests__') continue;
        out.push(...collectRuntimeSources(filePath));
        continue;
      }
      if (/\.(?:mjs|js|ts)$/.test(name)) {
        out.push(filePath);
      }
    }
    return out;
  }

  const checkedFiles = [
    ...collectRuntimeSources(join(root, 'scripts')),
    ...collectRuntimeSources(join(root, 'server')),
    ...collectRuntimeSources(join(root, 'src')),
  ];
  const inlineReporterMapDeclaration =
    /\b(?:ISO2_TO_COMTRADE(?:_OVERRIDES)?|COMTRADE_REPORTER_OVERRIDES)\b\s*(?::[^=]+)?=\s*\{([\s\S]*?)\}/g;
  const staleInlineReporterOverride = /\b(?:IN:\s*['"]699['"]|TW:\s*['"]490['"])/;

  function hasStaleInlineReporterMap(src) {
    for (const match of src.matchAll(inlineReporterMapDeclaration)) {
      if (staleInlineReporterOverride.test(match[1] ?? '')) return true;
    }
    return false;
  }

  it('catches stale inline maps regardless of key ordering or partial entries', () => {
    assert.equal(hasStaleInlineReporterMap("const ISO2_TO_COMTRADE = { IN: '699', TW: '490' };"), true);
    assert.equal(hasStaleInlineReporterMap("const ISO2_TO_COMTRADE = { TW: '490', IN: '699' };"), true);
    assert.equal(hasStaleInlineReporterMap("const ISO2_TO_COMTRADE_OVERRIDES = { IN: '699' };"), true);
    assert.equal(hasStaleInlineReporterMap("const COMTRADE_REPORTER_OVERRIDES = { TW: '490' };"), true);
    assert.equal(hasStaleInlineReporterMap("const OTHER_MAP = { IN: '699', TW: '490' };"), false);
  });

  it('keeps the committed bundle runner in the runtime-source audit', () => {
    assert.ok(
      checkedFiles.includes(join(root, 'scripts', '_bundle-runner.mjs')),
      'the committed bundle runner must remain covered by the runtime-source audit',
    );
  });

  it('ignores randomized bundle-runner fixtures created by concurrent tests', () => {
    assert.equal(
      isRuntimeAuditFixture('_bundle-runner-test-run-9cd5c29e-95ba-4eb9-839b-662729b61564.mjs'),
      true,
    );
    assert.equal(
      isRuntimeAuditFixture('_bundle-runner-test-hook-20976ec7-7efa-42a6-acb4-e87318deca32.mjs'),
      true,
    );
    assert.equal(isRuntimeAuditFixture('_bundle-runner-test-run-not-a-uuid.mjs'), false);
    assert.equal(isRuntimeAuditFixture('_bundle-runner.mjs'), false);
  });

  it('does not reintroduce stale inline IN/TW-only reporter maps in runtime sources', () => {
    for (const filePath of checkedFiles) {
      const src = readFileSync(filePath, 'utf-8');
      assert.equal(
        hasStaleInlineReporterMap(src),
        false,
        `${filePath}: Comtrade reporter overrides must come from shared/comtrade-reporter-overrides.json`,
      );
    }
  });
});

// ─── Service function ────────────────────────────────────────────────────────

describe('fetchCountryProducts service (src/services/supply-chain/index.ts)', () => {

  it('CountryProduct generated interface has expected fields', () => {
    const generated = readFileSync(
      join(root, 'src', 'generated', 'client', 'worldmonitor', 'supply_chain', 'v1', 'service_client.ts'),
      'utf-8',
    );
    const ifaceStart = generated.indexOf('export interface CountryProduct');
    assert.ok(ifaceStart !== -1, 'generated client must define CountryProduct interface');
    const ifaceEnd = generated.indexOf('}', ifaceStart);
    const iface = generated.slice(ifaceStart, ifaceEnd + 1);
    assert.ok(iface.includes('hs4: string'), 'CountryProduct must have hs4: string');
    assert.ok(iface.includes('description: string'), 'CountryProduct must have description: string');
    assert.ok(iface.includes('totalValue: number'), 'CountryProduct must have totalValue: number');
    assert.ok(iface.includes('topExporters: ProductExporter[]'), 'CountryProduct must have topExporters: ProductExporter[]');
    assert.ok(iface.includes('year: number'), 'CountryProduct must have year: number');
  });
});

// ─── CountryDeepDivePanel product imports ────────────────────────────────────

describe('CountryDeepDivePanel product imports section', () => {

  it('renders product imports in the brief grid with a heading and card body', async () => {
    const harness = await createCountryDeepDivePanelHarness();
    const panel = harness.createPanel();
    try {
      panel.show('United States', 'US', null, {});
      const card = harness.getPanelRoot().querySelector('.cdp-grid').querySelector('#cdp-section-products');
      assert.ok(card, 'Product Imports must be mounted in the brief grid');
      assert.ok(card.classList.contains('cdp-card'));
      assert.match(card.querySelector('.cdp-card-title').textContent, /Product Imports/);
      assert.ok(card.querySelector('.cdp-card-body'));
      assert.equal(card.querySelector('.cdp-pro-locked'), null, 'the personal build has no Pro lock');
    } finally {
      panel.hide();
      harness.cleanup();
    }
  });
});
