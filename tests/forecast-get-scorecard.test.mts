import { strict as assert } from 'node:assert';
import { afterEach, beforeEach, describe, it } from 'node:test';
import forecastRoute from '../api/forecast/v1/[rpc].ts';
import { createRedisFetch } from './helpers/fake-upstash-redis.mts';
import { drainResponseHeaders } from '../server/_shared/response-headers.ts';
import { FAMILY_OUTCOME_FIELDS, HORIZON_GRADE_MIN_FAMILIES, HORIZON_GRADE_MIN_OUTCOME_FAMILIES, RECEIPT_FIELDS, selectScorecardFields } from '../server/koreamonitor/forecast/v1/scorecard-fields.ts';
import { PUBLIC_FAMILY_OUTCOME_FIELDS, PUBLIC_RECEIPT_FIELDS, SKILL_MIN_FAMILIES, SKILL_MIN_OUTCOME_FAMILIES } from '../scripts/_forecast-scorecard.mjs';
import { FORECAST_ACCURACY_AUDIT_OVERRIDE, STANDING_ACCURACY_AUDIT, accuracyAuditOverride, forecastAccuracyAudit, isAccuracyAudit } from '../shared/forecast-accuracy-audit.js';
import { computeScorecard } from '../scripts/_forecast-scorecard.mjs';

const originalFetch = globalThis.fetch;
const originalConsoleError = console.error;
const originalEnv = { ...process.env };

const REDIS_KEY = 'forecast:scorecard:v1';
const AUDIT = { since: '2026-10-07', issue: 8990, reason: 'Scoring errors found.' };
// Every fixture below is unmeasurable, so the standing audit holds (#8990).
const HELD = FORECAST_ACCURACY_AUDIT_OVERRIDE ?? STANDING_ACCURACY_AUDIT;
const LIVE_UNDER_AUDIT = { underAudit: { since: HELD.since, reason: HELD.reason, issue: HELD.issue } };
const MARKET_ALERTS_KEY = 'correlation:market-alerts:scorecard:v1';

const FORECAST_DATA = {
  schemaVersion: 1,
  generatedAt: 456,
  rollingWindowDays: 180,
  methodology: 'test methodology',
  totals: { entries: 1, resolved: 1, pending: 0, pendingJudge: 0, scored: 1, void: 0, voidRate: 0, publicationCoverage: 1 },
};

// What seed-market-alert-ledger stores: the public block plus seeder totals,
// archive status and per-row outcome counts that stay off the contract.
const MARKET_ALERTS_STORED = {
  schemaVersion: 1,
  generatedAt: 789,
  windowHours: 6,
  rollingWindowDays: 30,
  methodology: 'market-alert methodology',
  totals: { pending: 1, resolved: 40, hit: 30, miss: 10, void: 0 },
  archive: { readFailed: false, truncated: false, unproven: false, coveredFromMs: 1, readAt: 2 },
  byType: [
    { type: 'market', pending: 1, resolved: 40, hit: 30, miss: 10, void: 0, n: 40, hitRate: 0.75, pairedHitRate: 0.5, baseN: 2, baseHitRate: 0.5, medianLeadTimeMs: 3600000 },
    { type: 'prediction-market', pending: 0, resolved: 0, hit: 0, miss: 0, void: 0, n: 0, hitRate: null, pairedHitRate: null, baseN: 0, baseHitRate: null, medianLeadTimeMs: null },
  ],
};
const MARKET_ALERTS_SERVED = {
  generatedAt: 789,
  windowHours: 6,
  rollingWindowDays: 30,
  methodology: 'market-alert methodology',
  byType: [
    { type: 'market', scored: 40, hitRate: 0.75, baseN: 2, baseHitRate: 0.5, pairedHitRate: 0.5, medianLeadTimeMs: 3600000 },
    { type: 'prediction-market', scored: 0, baseN: 0 },
  ],
};

function envelope(data: unknown) {
  return { _seed: { fetchedAt: Date.now() }, data };
}

function serveRedis(stored: Record<string, unknown>, failing: string[] = []) {
  globalThis.fetch = (async (input) => {
    const key = decodeURIComponent(String(input).split('/get/')[1] ?? '');
    if (failing.includes(key)) throw new Error(`redis unavailable for ${key}`);
    const value = Object.hasOwn(stored, key) ? stored[key] : null;
    return Response.json({ result: value == null ? null : JSON.stringify(value) });
  }) as typeof fetch;
}

function makeCtx() {
  const req = new Request('https://koreamonitor.test/api/forecast/v1/get-forecast-scorecard');
  return { request: req, pathParams: {}, headers: {} };
}

function restoreEnv() {
  Object.keys(process.env).forEach((key) => {
    if (!(key in originalEnv)) delete process.env[key];
  });
  Object.assign(process.env, originalEnv);
}

describe('getForecastScorecard backend status', () => {
  let getForecastScorecard: typeof import('../server/koreamonitor/forecast/v1/get-forecast-scorecard').getForecastScorecard;

  beforeEach(async () => {
    process.env.UPSTASH_REDIS_REST_URL = 'https://fake-upstash.example';
    process.env.UPSTASH_REDIS_REST_TOKEN = 'fake-token';
    const mod = await import('../server/koreamonitor/forecast/v1/get-forecast-scorecard.ts');
    getForecastScorecard = mod.getForecastScorecard;
  });

  afterEach(() => {
    globalThis.fetch = originalFetch;
    console.error = originalConsoleError;
    restoreEnv();
  });

  it('unwraps seeded scorecard envelopes and passes camelCase fields through by name', async () => {
    globalThis.fetch = (async (input) => {
      const url = typeof input === 'string' ? input : (input as URL).toString();
      assert.ok(url.endsWith(`/get/${encodeURIComponent(REDIS_KEY)}`));
      return new Response(JSON.stringify({
        result: JSON.stringify({
          _seed: { fetchedAt: Date.now(), recordCount: 2, sourceVersion: 'test', schemaVersion: 1, state: 'OK' },
          data: {
            schemaVersion: 1,
            generatedAt: 456,
            rollingWindowDays: 180,
            methodology: 'test methodology',
            totals: { entries: 2, resolved: 1, pending: 1, pendingJudge: 0, scored: 1, void: 0, voidRate: 0, publicationCoverage: 1 },
            overall: { count: 1, brier: 0.04, logScore: 0.22 },
            byDomain: [{ domain: 'market', resolved: 1, scored: 1, void: 0, voidRate: 0, brier: 0.04, logScore: 0.22 }],
            byGenerationOrigin: [{ generationOrigin: 'detector', resolved: 1, scored: 1, void: 0, voidRate: 0, brier: 0.04, logScore: 0.22 }],
            calibration: [{ bucket: '80-90', minProbability: 0.8, maxProbability: 0.9, count: 1, predictedMean: 0.8, realizedRate: 1, brier: 0.04 }],
            vsMarketSkill: { count: 1, forecastBrier: 0.04, marketBrier: 0.09, brierDelta: 0.05 },
          },
        }),
      }), { status: 200 });
    }) as typeof fetch;

    const res = await getForecastScorecard(makeCtx(), {});

    assert.equal(res.generatedAt, 456);
    assert.equal(res.totals?.entries, 2);
    assert.equal(res.overall?.brier, 0.04);
    assert.equal(res.byDomain[0].domain, 'market');
    assert.equal(res.vsMarketSkill?.brierDelta, 0.05);
    assert.equal(JSON.stringify(res).includes('_seed'), false);
    assert.equal(res.degraded, false);
    assert.equal(res.stale, false);
    assert.equal(res.error, '');
  });

  it('does not serve the internal judgedLane block on the typed response (#7068)', async () => {
    globalThis.fetch = (async () => new Response(JSON.stringify({
      result: JSON.stringify({
        _seed: { fetchedAt: Date.now(), recordCount: 1, sourceVersion: 'test', schemaVersion: 1, state: 'OK' },
        data: {
          schemaVersion: 1,
          generatedAt: 456,
          rollingWindowDays: 180,
          methodology: 'test methodology',
          totals: { entries: 1, resolved: 1, pending: 0, pendingJudge: 0, scored: 1, void: 0, voidRate: 0, publicationCoverage: 1 },
          // Operator observability written by the resolutions seeder. It is not
          // in the proto, so it must not ride out on this typed response.
          judgedLane: { pendingJudge: 3, attemptClasses: { archive_incomplete: 9 }, scoredWithinSlaRate: 0.5 },
          // The go-forward VOID-share cohort (#4930) reaches the public only
          // through the methodology sentence.
          goForward: { since: '2026-10-08', resolved: 4, void: 1, voidShare: 0.25, voidByReason: { all_judges_void: 1 } },
          // The seed-meta record count (#8990), every origin included.
          ledgerEntries: 7,
        },
      }),
    }), { status: 200 })) as typeof fetch;

    const res = await getForecastScorecard(makeCtx(), {});

    assert.equal(res.totals?.entries, 1, 'declared fields still pass through');
    assert.equal(JSON.stringify(res).includes('judgedLane'), false);
    assert.equal(JSON.stringify(res).includes('archive_incomplete'), false);
    assert.equal(JSON.stringify(res).includes('goForward'), false);
    assert.equal(JSON.stringify(res).includes('all_judges_void'), false);
    assert.equal(JSON.stringify(res).includes('ledgerEntries'), false);
  });

  it('flags the response under audit with the contract members only (#8993)', async () => {
    const { scorecardUnderAudit } = await import('../server/koreamonitor/forecast/v1/get-forecast-scorecard.ts');
    assert.deepEqual(scorecardUnderAudit(AUDIT), { underAudit: { since: '2026-10-07', reason: 'Scoring errors found.', issue: 8990 } });
    assert.deepEqual(scorecardUnderAudit(STANDING_ACCURACY_AUDIT).underAudit, { since: '2026-10-07', reason: STANDING_ACCURACY_AUDIT.reason, issue: 8990 }, 'liftsWhenMeasurable stays off the contract');
    assert.deepEqual(scorecardUnderAudit(null), {}, 'a lifted audit leaves the field absent');
  });

  it('holds the audit on unmeasurable healthy, empty and degraded responses (#8993)', async () => {
    console.error = () => {};
    const cases: Array<[string, Record<string, unknown>, string[]]> = [
      ['healthy', { [REDIS_KEY]: envelope(FORECAST_DATA), [MARKET_ALERTS_KEY]: envelope(MARKET_ALERTS_STORED) }, []],
      ['empty', {}, []],
      ['degraded', {}, [REDIS_KEY, MARKET_ALERTS_KEY]],
    ];
    for (const [label, stored, failing] of cases) {
      serveRedis(stored, failing);
      const res = await getForecastScorecard(makeCtx(), {});
      assert.equal(Object.hasOwn(res, 'underAudit'), true, label);
      assert.deepEqual(res.underAudit, LIVE_UNDER_AUDIT.underAudit, label);
    }
  });

  it('never passes a seeder underAudit through (#8993)', async () => {
    serveRedis({ [REDIS_KEY]: envelope({ ...FORECAST_DATA, underAudit: { since: 'seeder', reason: 'x', issue: 1 } }) });
    const res = await getForecastScorecard(makeCtx(), {});
    assert.deepEqual(res.underAudit, LIVE_UNDER_AUDIT.underAudit);
  });

  it('filters receipt rows with the member list the producer publishes', () => {
    assert.deepEqual([...RECEIPT_FIELDS], [...PUBLIC_RECEIPT_FIELDS]);
    assert.deepEqual([...FAMILY_OUTCOME_FIELDS], [...PUBLIC_FAMILY_OUTCOME_FIELDS]);
  });

  it('re-checks the horizon minimums from the counts, not the stored flag (#9057)', () => {
    assert.equal(HORIZON_GRADE_MIN_FAMILIES, SKILL_MIN_FAMILIES);
    assert.equal(HORIZON_GRADE_MIN_OUTCOME_FAMILIES, SKILL_MIN_OUTCOME_FAMILIES);
    const graded = { curvesVersion: 1, horizon: 'd7', scored: 40, yes: 8, no: 32, families: 30, yesFamilies: 5, noFamilies: 5, measurable: true, brier: { mean: 0.1, ci95: [0.05, 0.2] }, realizedRate: { count: 40 } };
    const served = (row: Record<string, unknown>) => (selectScorecardFields({ horizonGrades: { rows: [row] } }, { extended: true }) as { horizonGrades: { rows: Record<string, unknown>[] } }).horizonGrades.rows[0];
    assert.equal(served(graded).measurable, true);
    assert.ok('brier' in served(graded), 'exactly at the minimums keeps its grade');
    for (const short of [{ families: 29 }, { yesFamilies: 4 }, { noFamilies: 4 }, { yesFamilies: 31 }, { families: '30' }]) {
      const row = served({ ...graded, ...short });
      assert.equal(row.measurable, false, JSON.stringify(short));
      assert.ok(!('brier' in row) && !('realizedRate' in row), JSON.stringify(short));
    }
  });

  it('serves the market-alert scorecard from its own key, whitelisted member by member (#8867)', async () => {
    serveRedis({ [REDIS_KEY]: envelope(FORECAST_DATA), [MARKET_ALERTS_KEY]: envelope(MARKET_ALERTS_STORED) });

    const res = await getForecastScorecard(makeCtx(), {});

    assert.deepEqual(res.marketAlerts, MARKET_ALERTS_SERVED);
    assert.equal(res.totals?.entries, 1);
    assert.equal(res.degraded, false);
  });

  it('serves the median lead time as a whole number of milliseconds, as int64 declares', async () => {
    const stored = { ...MARKET_ALERTS_STORED, byType: [{ ...MARKET_ALERTS_STORED.byType[0], medianLeadTimeMs: 1000.5 }] };
    serveRedis({ [REDIS_KEY]: envelope(FORECAST_DATA), [MARKET_ALERTS_KEY]: envelope(stored) });

    const res = await getForecastScorecard(makeCtx(), {});

    assert.equal(res.marketAlerts?.byType[0]?.medianLeadTimeMs, 1001);
  });

  it('starts both Redis reads before either answers', async () => {
    const events: string[] = [];
    const stored: Record<string, unknown> = { [REDIS_KEY]: envelope(FORECAST_DATA), [MARKET_ALERTS_KEY]: envelope(MARKET_ALERTS_STORED) };
    globalThis.fetch = (async (input) => {
      const key = decodeURIComponent(String(input).split('/get/')[1] ?? '');
      events.push(`start ${key}`);
      await new Promise((resolve) => setTimeout(resolve, 5));
      events.push(`end ${key}`);
      return Response.json({ result: JSON.stringify(stored[key]) });
    }) as typeof fetch;

    const res = await getForecastScorecard(makeCtx(), {});

    assert.deepEqual(events.slice(0, 2).sort(), [`start ${MARKET_ALERTS_KEY}`, `start ${REDIS_KEY}`]);
    assert.deepEqual(res.marketAlerts, MARKET_ALERTS_SERVED);
  });

  it('keeps a response cacheable only when it carries the market-alert block', async () => {
    const noStore = async (stored: Record<string, unknown>, failing: string[] = []) => {
      console.error = () => {};
      serveRedis(stored, failing);
      const ctx = makeCtx();
      await getForecastScorecard(ctx, {});
      return drainResponseHeaders(ctx.request)?.['X-No-Cache'] === '1';
    };
    const forecast = { [REDIS_KEY]: envelope(FORECAST_DATA) };
    assert.equal(await noStore({ ...forecast, [MARKET_ALERTS_KEY]: envelope(MARKET_ALERTS_STORED) }), false, 'present');
    assert.equal(await noStore(forecast), true, 'missing');
    assert.equal(await noStore({ ...forecast, [MARKET_ALERTS_KEY]: envelope({ ...MARKET_ALERTS_STORED, generatedAt: null }) }), true, 'malformed');
    assert.equal(await noStore(forecast, [MARKET_ALERTS_KEY]), true, 'failed read');
  });

  it('the gateway serves no-store, with no CDN header, when the market-alert block is missing (#8985)', async () => {
    const token = 'wms_test-browser-session';
    const { fetchImpl } = createRedisFetch({});
    const throughGateway = async (stored: Record<string, unknown>) => {
      globalThis.fetch = async (input, init) => {
        const url = String(input);
        const key = decodeURIComponent(url.split('/get/')[1] ?? '');
        if (Object.hasOwn(stored, key)) return Response.json({ result: JSON.stringify(stored[key]) });
        assert.equal(new URL(url).origin, 'https://fake-upstash.example', 'all I/O must stay in the mock');
        return fetchImpl(input, init);
      };
      const response = await forecastRoute(new Request(makeCtx().request.url, {
        headers: { Origin: 'http://localhost:3000', 'X-KoreaMonitor-Key': token },
      }));
      assert.equal(response.status, 200);
      return response;
    };
    const forecast = { [REDIS_KEY]: envelope(FORECAST_DATA) };

    const missing = await throughGateway(forecast);
    assert.equal(missing.headers.get('Cache-Control'), 'no-store');
    assert.equal(missing.headers.get('CDN-Cache-Control'), null);
    assert.equal(missing.headers.get('Vercel-CDN-Cache-Control'), null);
    assert.equal(missing.headers.get('X-No-Cache'), null, 'the internal marker never reaches the client');
    assert.equal(Object.hasOwn(await missing.json(), 'marketAlerts'), false);

    const present = await throughGateway({ ...forecast, [MARKET_ALERTS_KEY]: envelope(MARKET_ALERTS_STORED) });
    assert.match(present.headers.get('Cache-Control') ?? '', /max-age=\d+/, 'control: the same route caches once the block is back');
  });

  it('omits marketAlerts when its key is missing', async () => {
    serveRedis({ [REDIS_KEY]: envelope(FORECAST_DATA) });

    const res = await getForecastScorecard(makeCtx(), {});

    assert.equal(Object.hasOwn(res, 'marketAlerts'), false);
    assert.equal(res.degraded, false);
  });

  it('omits marketAlerts when the stored value carries no finite generatedAt', async () => {
    serveRedis({ [REDIS_KEY]: envelope(FORECAST_DATA), [MARKET_ALERTS_KEY]: envelope({ ...MARKET_ALERTS_STORED, generatedAt: null }) });

    const res = await getForecastScorecard(makeCtx(), {});

    assert.equal(Object.hasOwn(res, 'marketAlerts'), false);
  });

  it('omits marketAlerts and keeps the forecast scorecard undegraded when its read fails', async () => {
    const errors: unknown[][] = [];
    console.error = (...args: unknown[]) => {
      errors.push(args);
    };
    serveRedis({ [REDIS_KEY]: envelope(FORECAST_DATA) }, [MARKET_ALERTS_KEY]);

    const res = await getForecastScorecard(makeCtx(), {});

    assert.equal(Object.hasOwn(res, 'marketAlerts'), false);
    assert.equal(res.degraded, false);
    assert.equal(res.error, '');
    assert.equal(res.totals?.entries, 1);
    assert.equal(errors.length, 1);
    assert.match(String(errors[0]?.[0]), /market-alerts/);
  });

  it('marks cached scorecards stale when the seed envelope is older than the health budget', async () => {
    globalThis.fetch = (async () => {
      return new Response(JSON.stringify({
        result: JSON.stringify({
          _seed: {
            fetchedAt: Date.now() - 2161 * 60 * 1000,
            recordCount: 1,
            sourceVersion: 'test',
            schemaVersion: 1,
            state: 'OK',
          },
          data: {
            schemaVersion: 1,
            generatedAt: 456,
            rollingWindowDays: 180,
            methodology: 'test methodology',
            totals: { entries: 1, resolved: 1, pending: 0, pendingJudge: 0, scored: 1, void: 0, voidRate: 0, publicationCoverage: 1 },
          },
        }),
      }), { status: 200 });
    }) as typeof fetch;

    const res = await getForecastScorecard(makeCtx(), {});

    assert.equal(res.degraded, false);
    assert.equal(res.stale, true);
  });

  it('returns a well-formed degraded empty response on backend failure', async () => {
    const errors: unknown[][] = [];
    console.error = (...args: unknown[]) => {
      errors.push(args);
    };
    globalThis.fetch = (async () => {
      throw new Error('redis unavailable');
    }) as typeof fetch;

    const res = await getForecastScorecard(makeCtx(), {});

    assert.equal(res.degraded, true);
    assert.equal(res.error, 'forecast_scorecard_backend_unavailable');
    assert.equal(res.generatedAt, 0);
    assert.equal(res.totals?.entries, 0);
    assert.deepEqual(errors, [
      ['[forecast] getForecastScorecard market-alerts read failed:', 'redis unavailable'],
      ['[forecast] getForecastScorecard getRawJson failed:', 'redis unavailable'],
    ]);
  });
});

// #8990: the audit lifts by itself once the seeder calls the headline
// measurable. REST derives it from the same scorecard as the seeder.
describe('the accuracy audit lifts with the scorecard (#8990)', () => {
  const NOW = Date.parse('2026-10-08T00:00:00Z');
  const DAY = 86_400_000;
  // families forecast ids, one resolved window each; the first `yes` came true.
  function ledger(families: number, yes: number) {
    return Object.fromEntries(Array.from({ length: families }, (_, i) => [`fam-${i}`, {
      id: `fam-${i}`, status: 'resolved', outcome: i < yes ? 'YES' : 'NO', probability: 0.3, domain: 'market',
      generationOrigin: 'detector', firstSeenAt: NOW - 5 * DAY, resolvedAt: NOW - DAY,
    }]));
  }
  const seed = (families: number, yes: number) => computeScorecard(ledger(families, yes), NOW) as Record<string, unknown> & { skill: { measurable: boolean } };

  afterEach(() => {
    globalThis.fetch = originalFetch;
    restoreEnv();
  });

  const NOTICE = { since: STANDING_ACCURACY_AUDIT.since, issue: STANDING_ACCURACY_AUDIT.issue, reason: STANDING_ACCURACY_AUDIT.reason };

  it('holds the audit for a missing, degraded or errored scorecard', () => {
    const lifted = seed(30, 5);
    for (const card of [null, undefined, {}, [], { ...lifted, degraded: true }, { ...lifted, error: 'forecast_scorecard_backend_unavailable' }, { ...lifted, skill: { ...lifted.skill, count: 0 } }]) {
      assert.equal(forecastAccuracyAudit(card, { override: null }), STANDING_ACCURACY_AUDIT);
    }
  });

  // Fail-safe (#8990): an old reading cannot lift the audit on any surface.
  it('holds the audit on a stale REST response even when the stale seed is measurable', async () => {
    if (FORECAST_ACCURACY_AUDIT_OVERRIDE) return;
    process.env.UPSTASH_REDIS_REST_URL = 'https://fake-upstash.example';
    process.env.UPSTASH_REDIS_REST_TOKEN = 'fake-token';
    const { getForecastScorecard } = await import('../server/koreamonitor/forecast/v1/get-forecast-scorecard.ts');
    const ageMs = (hours: number) => Date.now() - hours * 3_600_000;
    serveRedis({ [REDIS_KEY]: { _seed: { fetchedAt: ageMs(37) }, data: seed(30, 5) } });
    const stale = await getForecastScorecard(makeCtx() as never, {});
    assert.equal(stale.stale, true);
    assert.deepEqual(stale.underAudit, NOTICE);
    serveRedis({ [REDIS_KEY]: { _seed: { fetchedAt: ageMs(35) }, data: seed(30, 5) } });
    const fresh = await getForecastScorecard(makeCtx() as never, {});
    assert.equal(fresh.stale, false);
    assert.equal(fresh.underAudit, undefined);
  });

  it('holds the REST audit when the seed clock is missing, unusable or in the future', async () => {
    if (FORECAST_ACCURACY_AUDIT_OVERRIDE) return;
    process.env.UPSTASH_REDIS_REST_URL = 'https://fake-upstash.example';
    process.env.UPSTASH_REDIS_REST_TOKEN = 'fake-token';
    const { getForecastScorecard } = await import('../server/koreamonitor/forecast/v1/get-forecast-scorecard.ts');
    const data = seed(30, 5);
    for (const [label, stored] of [
      ['future clock', { _seed: { fetchedAt: Date.now() + 3_600_000 }, data }],
      ['null clock', { _seed: { fetchedAt: null }, data }],
      ['string clock', { _seed: { fetchedAt: String(Date.now()) }, data }],
      ['zero clock', { _seed: { fetchedAt: 0 }, data }],
      ['no envelope', data],
    ] as const) {
      serveRedis({ [REDIS_KEY]: stored });
      const res = await getForecastScorecard(makeCtx() as never, {});
      assert.deepEqual(res.underAudit, NOTICE, label);
    }
  });

  it('lets a manual override force the audit on while measurable, and never off', () => {
    const FORCED = Object.freeze({ since: '2027-01-02', issue: 9999, reason: 'Fixture incident.' });
    assert.equal(forecastAccuracyAudit(seed(30, 5), { override: FORCED }), FORCED);
    assert.equal(forecastAccuracyAudit(seed(29, 5), { override: FORCED }), FORCED);
    for (const off of [null, undefined, false, 0, '']) {
      assert.equal(forecastAccuracyAudit(seed(29, 5), { override: off as never }), STANDING_ACCURACY_AUDIT, `override ${String(off)} cannot lift an unmeasurable record`);
    }
  });

  it('never prints a malformed override: it holds the standing notice instead', () => {
    for (const bad of [{}, { since: 'yesterday', issue: 1, reason: 'x' }, { since: '2027-01-02', issue: 0, reason: 'x' }, { since: '2027-01-02', issue: 1, reason: ' ' }, true]) {
      assert.equal(accuracyAuditOverride(bad as never), STANDING_ACCURACY_AUDIT, JSON.stringify(bad));
      assert.equal(forecastAccuracyAudit(seed(30, 5), { override: bad as never }), STANDING_ACCURACY_AUDIT, JSON.stringify(bad));
    }
    assert.equal(accuracyAuditOverride(null), null);
    if (FORECAST_ACCURACY_AUDIT_OVERRIDE) assert.ok(isAccuracyAudit(FORECAST_ACCURACY_AUDIT_OVERRIDE), 'the configured override is well-formed');
  });
});
