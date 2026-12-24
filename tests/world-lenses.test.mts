import assert from 'node:assert/strict';
import test from 'node:test';
import { parseUnhcrOrigins, parseWdi, parseWeo } from '../scripts/seed-world-lens-indicators.mjs';
import { collectWorldLenses, conflictDeaths, monthlyInflation, monthlyLens, policyPressure } from '../scripts/seed-world-lenses.mjs';
import ucdp from '../shared/ucdp-candidate.cjs';
import {
  lensChangeKind, publishLensDay, rankLens, readingAt, shiftLensDate, WORLD_LENSES_KEY, WORLD_LENS_INDICATORS_KEY, WORLD_LENS_DAY,
  LENS_CATALOG, type LensReading, type LensReadings,
} from '../shared/world-lenses';
import { getCountryLensProfile, getWorldLenses } from '../server/worldmonitor/world-overview/v1/get-world-lenses';
import { getEventExposure } from '../server/worldmonitor/world-overview/v1/get-event-exposure';
import { worldOverviewHandler } from '../server/worldmonitor/world-overview/v1/handler';
import {
  createWorldOverviewServiceRoutes, type ServerContext,
} from '../src/generated/server/worldmonitor/world_overview/v1/service_server';
import { CHOKEPOINT_EXPOSURE_KEY, CHOKEPOINT_EXPOSURE_SEED_META_KEY } from '../server/_shared/cache-keys';
import { lensChangeClass, lensChangeThresholds, lensChangeTone, lensClassCuts, lensDisplay, WORLD_LENS_SCALES } from '../shared/world-lens-scales';

const date = '2026-11-30';
const at = Date.parse(date);
const old = shiftLensDate(date, -30);
const week = shiftLensDate(date, -7);
const reading = (value: number): LensReading => [value, at, '2026-11'];
const initial = publishLensDay(null, { growth: { KR: reading(1), US: reading(2), CN: reading(4) } }, old);
const lastWeek = publishLensDay(initial, { growth: { KR: reading(3), US: reading(3), CN: reading(0) } }, week);
const archive = publishLensDay(lastWeek, { growth: { KR: reading(5), US: reading(5), JP: reading(0) } }, date);
const ctx = {} as ServerContext;
const readArchive = async (key: string) => {
  assert.equal(key, WORLD_LENSES_KEY);
  return archive;
};

test('annual sources keep actual zero, drop aggregates and reject incomplete pages', () => {
  const wdi = (countryiso3code: string, date: string, value: number | null) => ({
    countryiso3code, date, value, indicator: { id: 'WDI' },
  });
  assert.deepEqual(parseWdi([{ pages: 1 }, [
    wdi('KOR', '2025', null), wdi('KOR', '2024', 0), wdi('KOR', '2023', 3), wdi('WLD', '2025', 50),
  ]], 'WDI', 2025), { KR: [0, Date.UTC(2024, 11, 31), '2024'] });
  assert.throws(() => parseWdi([{ pages: 2 }, []], 'WDI', 2025), /Incomplete/);
  assert.deepEqual(parseWeo({
    indicators: { I: { dataset: 'WEO' } },
    values: { I: { KOR: { 2025: 0, 2026: 5 }, USA: { 2026: 6 }, WLD: { 2025: 50 } } },
  }, 'I', 2025), { KR: [0, Date.UTC(2025, 11, 31), '2025'] });
  assert.deepEqual(parseUnhcrOrigins({ maxPages: 1, items: [
    { coo_iso: 'KOR', coa_iso: '-', year: 2025, refugees: 117 },
    { coo_iso: 'JPN', coa_iso: '-', year: 2025, refugees: '-' },
    { coo_iso: 'USA', coa_iso: 'FRA', year: 2025, refugees: 50 },
  ] }, 2025), { KR: [117, Date.UTC(2025, 11, 31), '2025'] });
});

test('monthly inflation requires the same previous-year month and a recent national series', () => {
  const point = (date: string, value: number) => ({ date, value });
  const points = [point('2025-09', 100), point('2026-09', 102.5), point('2026-10', 117)];
  assert.deepEqual(monthlyInflation({
    KR: { frequency: 'M', points },
    JP: { frequency: 'Q', points },
    US: { frequency: 'M', points: [point('2024-10', 99), point('2025-10', 100)] },
  }, at), { KR: [2.5, Date.parse('2026-09-01'), '2026-09'] });
});

test('inflation accepts a month up to 150 days old while other monthly lenses keep 120', () => {
  const point = (date: string, value: number) => ({ date, value });
  const series = (month: string, year = Number(month.slice(0, 4))) =>
    ({ frequency: 'M', points: [point(`${year - 1}${month.slice(4)}`, 100), point(month, 110)] });
  // On 2026-12-06 August is 127 days old and July is 158.
  const now = Date.parse('2026-12-06');
  assert.deepEqual(monthlyInflation({ TH: series('2026-08'), KW: series('2026-07') }, now),
    { TH: [10, Date.parse('2026-08-01'), '2026-08'] });
  // The cycle and geopolitical-risk lenses keep their 120-day rule.
  assert.deepEqual(monthlyLens({ TH: { value: 1, period: '2026-08' }, KR: { value: 2, period: '2026-09' } }, now), { KR: [2, Date.parse('2026-09-01'), '2026-09'] });
});

test('conflict uses exact best estimates by event location and measures zero only with a complete 12-month window', async () => {
  assert.equal(ucdp.parseUcdpDate('2026-11-30 00:00:00'), at);
  const start = Date.parse('2025-12-01');
  const summary = ucdp.summarizeUcdpWindow([
    { country: 'Ukraine', dateStart: start - WORLD_LENS_DAY, deathsBest: 90 },
    { country: 'Ukraine', dateStart: start, deathsBest: 4 },
    { country: 'Ukraine', dateStart: at, deathsBest: 0 },
    { country: 'Myanmar', dateStart: at, deathsBest: 3 },
  ], { startMs: start - WORLD_LENS_DAY, endMs: at });
  assert.equal(summary.countryDays.Ukraine[2][2], 1, 'legacy activity count floors to one');
  const payload = { ...summary, window: { complete: true, startMs: start - WORLD_LENS_DAY, endMs: at }, events: [] };
  const rows = conflictDeaths(payload, at + 1);
  assert.deepEqual(rows.UA, [4, at, '2025-12-01 – 2026-11-30']);
  assert.equal(rows.MM?.[0], 3);
  assert.equal(rows.KR?.[0], 0);
  assert.deepEqual(conflictDeaths({ ...payload, window: { ...payload.window, complete: false } }, at), {});
  assert.deepEqual(conflictDeaths({ ...payload, window: { ...payload.window, startMs: start + 1 } }, at), {});
  assert.deepEqual(conflictDeaths({ ...payload, bestCountryDays: undefined }, at), {});
  const seeded = await collectWorldLenses(async key => key === 'conflict:ucdp-events:v1' ? payload : null, at);
  const response = await getWorldLenses(ctx, { lens: 'conflict', date }, async () => seeded);
  assert.equal(response.catalog.find(lens => lens.id === 'conflict')?.coverage, response.countries.length);
  for (const code of ['KR', 'JP']) {
    const zero = response.countries.find(row => row.country === code);
    assert.deepEqual([zero?.value, zero?.display, zero?.rank], [0, 0, undefined]);
  }
  const profile = await getCountryLensProfile(ctx, { countries: 'KR', date }, async () => seeded);
  const zero = profile.profiles[0]?.lenses.find(row => row.lens === 'conflict')?.current;
  assert.deepEqual([zero?.value, zero?.display, zero?.rank], [0, 0, undefined]);
});

test('change classes are symmetric, including exact thresholds and measured zero', () => {
  for (const lens of Object.keys(WORLD_LENS_SCALES)) {
    const [inner, outer] = lensChangeThresholds(lens);
    assert.deepEqual([-outer, -inner, 0, inner, outer].map(delta => lensChangeClass(lens, delta)), [0, 1, 2, 3, 4]);
    assert.equal(lensChangeClass(lens, inner / 2), 2);
    assert.equal(lensChangeClass(lens, -inner / 2), 2);
  }
});

const hue = (hex: string) => {
  const [r, g, b] = [1, 3, 5].map(i => Number.parseInt(hex.slice(i, i + 2), 16) / 255) as [number, number, number];
  const max = Math.max(r, g, b);
  const delta = max - Math.min(r, g, b);
  if (!delta) return 0;
  const raw = max === r ? ((g - b) / delta) % 6 : max === g ? (b - r) / delta + 2 : (r - g) / delta + 4;
  return Math.round(((raw * 60) + 360) % 360);
};
const luminance = (hex: string) => {
  const [r, g, b] = [1, 3, 5].map(i => Number.parseInt(hex.slice(i, i + 2), 16) / 255).map(c => (c <= 0.04045 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4)) as [number, number, number];
  return 0.2126 * r + 0.7152 * g + 0.0722 * b;
};
const contrast = (a: string, b: string) => {
  const [hi, lo] = [luminance(a), luminance(b)].sort((x, y) => y - x) as [number, number];
  return (hi + 0.05) / (lo + 0.05);
};

test('change direction ignores whether higher is worse or better', () => {
  // conflict and debt are higher-is-worse, growth and stocks are higher-is-better.
  for (const lens of Object.keys(WORLD_LENS_SCALES)) {
    const [inner, outer] = lensChangeThresholds(lens);
    assert.deepEqual([-outer, -inner, -inner / 2, 0, inner / 2, inner, outer].map(delta => lensChangeTone(lens, delta)),
      ['down', 'down', 'flat', 'flat', 'flat', 'up', 'up'], lens);
  }
});

test('the catalog carries ordered domain membership into both Workbench responses', async () => {
  const expected = {
    security: ['conflict', 'news-tension', 'advisories', 'designation-stock', 'pressure', 'gpr'],
    economy: ['fx-pressure', 'stocks', 'inflation', 'growth', 'debt', 'cycle'],
    'trade-energy': ['trade', 'fuel-imports', 'industrial'],
    society: ['displacement', 'outbreaks', 'earthquakes'],
  };
  assert.equal(LENS_CATALOG.length, 18);
  assert.equal(new Set(LENS_CATALOG.map(lens => lens.id)).size, 18);
  for (const result of [
    await getWorldLenses(ctx, { lens: 'growth', date }, readArchive),
    await getCountryLensProfile(ctx, { countries: 'KR', date }, readArchive),
  ]) {
    for (const [domain, ids] of Object.entries(expected)) {
      assert.deepEqual(result.catalog.filter(lens => lens.domain === domain).map(lens => lens.id), ids);
    }
  }
});

const movement = (value: number, baseline: number, period = date): LensReading =>
  [value, at, period, {}, { 7: baseline, 30: baseline }];
// Own-return lenses: the level is the 30-day move, and the reading carries the series' own 7- and 30-day moves.
const returns = (value: number, weekMove: number, period = date, series?: string): LensReading =>
  [value, at, period, {}, {}, series, { 7: weekMove, 30: value }];
const news = (value: number | null, baseline: number, currentArticles = 300, baselineArticles = 300): LensReading =>
  [value, at, date, { currentArticles, previousArticles: 300, baselineArticles }, { 7: baseline }];
const worldMovers = (readings: LensReadings, lens = 'growth') =>
  getWorldLenses(ctx, { lens, date }, async () => publishLensDay(null, readings, date));

test('world movers use noise, log-normalized magnitude, class jumps and deterministic ties', async () => {
  const result = await worldMovers({
    growth: { KR: movement(100, 90), JP: movement(102, 92), US: movement(2, -2), EG: movement(1, 0.8) },
    'news-tension': { AR: news(100, 88), MX: news(4, 4) },
    debt: { GB: [70, at, date, {}, { 7: 40, 30: 69 }], CL: reading(20) },
    inflation: { BE: movement(2, 2) },
  });
  assert.equal(result.lensesWithBaselines, 4);
  // Class jumps outweigh larger raw moves within a single class.
  assert.deepEqual(result.worldMovers.map(row => [row.lens, row.country, row.horizon, row.change]), [
    ['debt', 'GB', 7, 30], ['growth', 'US', 30, 4], ['growth', 'JP', 30, 10],
    ['growth', 'KR', 30, 10], ['news-tension', 'AR', 7, 12],
  ]);
  const boundary = await worldMovers({ 'news-tension': { AR: news(2, 1) } });
  assert.equal(boundary.worldMovers[0]?.change, 1);
});

test('news coverage and movers share the floor, even with legacy values or an archived comparison', async () => {
  const qualifiedPrior = news(55, 40);
  qualifiedPrior[1] -= 7 * WORLD_LENS_DAY;
  const prior = publishLensDay(null, { 'news-tension': { GT: qualifiedPrior } }, week);
  const current = publishLensDay(prior, { 'news-tension': {
    CR: news(null, 60, 299), GT: news(5, 55, 300, 299), HN: news(0, 10),
    HT: movement(90, 10),
  } }, date);
  const read = async () => current;
  const result = await getWorldLenses(ctx, { lens: 'news-tension', date }, read);
  assert.equal(result.catalog.find(lens => lens.id === 'news-tension')?.coverage, 2);
  assert.equal(result.countries.find(row => row.country === 'CR')?.value, undefined);
  assert.equal(result.countries.find(row => row.country === 'CR')?.components.currentArticles, 299);
  assert.equal(result.countries.find(row => row.country === 'GT')?.change7d, undefined);
  assert.equal(result.countries.find(row => row.country === 'HN')?.value, 0);
  assert.deepEqual(result.movers7d.map(row => row.country), ['HN']);
  assert.deepEqual(result.worldMovers.map(row => row.country), ['HN']);
  const profile = await getCountryLensProfile(ctx, { countries: 'CR', date }, read);
  const series = profile.profiles[0]?.lenses.find(row => row.lens === 'news-tension');
  assert.equal(series?.current?.components.currentArticles, 299);
  assert.equal(series?.current?.value, undefined);
  assert.equal(series?.history.at(-1)?.value, undefined);
});

test('the FX archive published as USD loss is negated once into currency value, keeping history continuous', () => {
  // [value, baselines] as the loss lens stored them; USD users sat at zero.
  const loss = (value: number, series: string): LensReading => [value, at, series, {}, { 7: value - 1, 30: 0 }, series];
  const legacy = { dates: [week], lenses: {
    'fx-pressure': { TR: [[week, loss(4.2, 'TRY')]], US: [[week, loss(0, 'USD')]], JP: [[week, loss(-1, 'JPY')], [week]] },
    growth: { KR: [[week, reading(3)]] },
  } } as unknown as Parameters<typeof publishLensDay>[0];
  const value: LensReading = [-4.2, at, 'TRY', {}, { 7: -3.2, 30: 0 }, 'TRY'];
  const published = publishLensDay(legacy, { 'fx-pressure': { TR: value }, growth: { KR: reading(3) } }, date);
  assert.equal(published.fxBasis, 'value');
  assert.deepEqual(published.lenses['fx-pressure']?.TR, [[week, value]], 'an unchanged rate adds no run');
  assert.ok(Object.is(published.lenses['fx-pressure']?.US?.[0]?.[1]?.[0], 0), 'zero stays unsigned');
  assert.deepEqual(published.lenses.growth?.KR, [[week, reading(3)]], 'other lenses keep their sign');
  assert.equal(rankLens(published, 'fx-pressure', date).find(row => row.country === 'TR')?.change30d, -4.2, 'the level is the 30-day move');
  assert.equal(rankLens(published, 'fx-pressure', date)[0]?.change7d, undefined, 'no 7-day move was recorded then');
  const next = publishLensDay(published, { 'fx-pressure': { TR: value } }, shiftLensDate(date, 1));
  assert.deepEqual(next.lenses['fx-pressure']?.TR, [[week, value]], 'a converted archive is not negated again');
});

test('world movers group identical source series and apply both diversity caps before filling slots', async () => {
  const eur = 'EUR · 2026-10-31 – 2026-11-30';
  const fx = {
    FR: returns(43, 2, eur), DE: returns(43, 2, eur), PT: returns(43, 2, eur),
    CA: returns(43, 2, 'CAD · 2026-10-31 – 2026-11-30'),
    CH: returns(11, 1, 'CHF · 2026-10-31 – 2026-11-30'),
  };
  const sparse = await worldMovers({
    'fx-pressure': fx, growth: { FR: movement(5, 4), JP: movement(2, 0) },
  });
  assert.deepEqual(sparse.worldMovers.map(row => [row.lens, row.country]), [
    ['fx-pressure', 'CA'], ['fx-pressure', 'DE'], ['fx-pressure', 'CH'], ['growth', 'JP'], ['growth', 'FR'],
  ]);
  const group = sparse.worldMovers.find(row => row.country === 'DE');
  assert.deepEqual(group?.countries, ['DE', 'FR', 'PT']);
  assert.equal(group?.sharedSeries, 'EUR');
  const abundant = await worldMovers({
    'fx-pressure': fx,
    growth: { FR: movement(3, 1), KR: movement(5, 2), JP: movement(2, 0) },
    advisories: { TR: movement(4, 1), GB: movement(2, 1) },
    earthquakes: { AU: movement(5, 2), CN: movement(4, 3) },
  });
  assert.equal(abundant.worldMovers.length, 7);
  assert.deepEqual(abundant.worldMovers.filter(row => row.lens === 'fx-pressure').map(row => row.country), ['CA', 'DE']);
  assert(!abundant.worldMovers.some(row => row.country === 'FR'));
  const members = abundant.worldMovers.flatMap(row => row.countries);
  assert.equal(new Set(members).size, members.length);
  assert.deepEqual((await worldMovers({ growth: { JP: reading(2) } })).worldMovers, []);
});

test('own-return lenses show the series\u2019 own move over the horizon, never the shift of the 30-day figure', async () => {
  assert.deepEqual(LENS_CATALOG.filter(({ id }) => lensChangeKind(id) === 'own-return').map(({ id }) => id), ['fx-pressure', 'stocks']);
  assert.equal(lensChangeKind('growth'), 'archive-delta');
  for (const lens of ['fx-pressure', 'stocks'] as const) {
    // The 30-day figure improved from -9 to -3.53, but the series still fell over 30 days.
    const prior = publishLensDay(publishLensDay(null, { [lens]: { BR: returns(-9, -1) } }, old), { [lens]: { BR: returns(-9, -1) } }, week);
    const current = publishLensDay(prior, { [lens]: { BR: returns(-3.53, 0.8) } }, date);
    const read = async () => current;
    const response = await getWorldLenses(ctx, { lens, date }, read);
    const row = response.countries.find(item => item.country === 'BR');
    assert.deepEqual([row?.change7d, row?.change30d], [0.8, -3.53]);
    assert.deepEqual(response.movers30d.map(item => [item.country, item.change30d]), [['BR', -3.53]]);
    const profile = await getCountryLensProfile(ctx, { countries: 'BR', date }, read);
    const series = profile.profiles[0]?.lenses.find(item => item.lens === lens);
    assert.deepEqual([series?.current?.change7d, series?.current?.change30d], [0.8, -3.53]);
    assert.ok(response.catalog.every(definition => !('changeKind' in definition)), 'the response keeps the proto shape');
  }
});

test('own-return change thresholds are percentages that widen with the horizon', () => {
  assert.deepEqual([lensChangeThresholds('fx-pressure', 7), lensChangeThresholds('fx-pressure', 30)], [[0.5, 2], [1, 4]]);
  assert.deepEqual([lensChangeThresholds('stocks', 7), lensChangeThresholds('stocks', 30)], [[1, 4], [2, 7]]);
  assert.deepEqual(lensChangeThresholds('growth', 7), lensChangeThresholds('growth', 30));
  assert.deepEqual([lensChangeClass('fx-pressure', -3.53, 30), lensChangeClass('fx-pressure', -3.53, 7)], [1, 0]);
  assert.deepEqual([lensChangeTone('stocks', 1.5, 7), lensChangeTone('stocks', 1.5, 30)], ['up', 'flat']);
});

test('world movers rank own-return lenses on the move itself with that horizon\u2019s thresholds', async () => {
  const result = await worldMovers({ 'fx-pressure': {
    BR: returns(-3.53, -0.2), KR: returns(0.6, -2.5), JP: returns(0.9, 0.4), TR: returns(-8, -0.3),
  } });
  assert.deepEqual(result.worldMovers.map(row => [row.country, row.horizon, row.change, row.value]), [
    ['TR', 30, -8, -8], ['KR', 7, -2.5, 0.6], ['BR', 30, -3.53, -3.53],
  ]);
  assert.equal(result.lensesWithBaselines, 1);
});

test('pressure counts only supported, directed, recent incoming policy links', async () => {
  const link = { actor: 'US', target: 'KR', kind: 'tariffs', magnitude: 8, direction: 'pressure', lastSeen: at - 5 };
  const impact = { generatedAt: at - 1, links: [
    link, { ...link, kind: 'sanctions', magnitude: 4 },
    { ...link, target: 'JP', undirected: true },
    { ...link, target: 'CA', lastSeen: Date.parse(old) - 1 },
    { ...link, target: 'CN', kind: 'support' },
  ] };
  assert.deepEqual(policyPressure(impact, at), { KR: [12, at - 5, '2026-11-29', { tariffs: 8, sanctions: 4 }] });
  assert.deepEqual(policyPressure({ ...impact, generatedAt: at - 7_200_000 }, at), {});
  const seeded = await collectWorldLenses(async (key: string) => ({
    [WORLD_LENS_INDICATORS_KEY]: { growth: { KR: reading(0) } },
    'world:impact-links:v1': impact,
    'economic:oecd-cli:v1': { series: { KR: { value: 101, period: '2026-10' }, EU: { value: 100, period: '2026-09' }, G20: { value: 100, period: '2026-10' } } },
  })[key] ?? null, at);
  assert.equal(rankLens(seeded, 'pressure', date)[0]?.value, 12);
  assert.equal(rankLens(seeded, 'growth', date)[0]?.display, 50);
  assert.deepEqual(rankLens(seeded, 'cycle', date).map(row => row.country), ['KR']);
});

test('compact history rewrites the same day, preserves gaps and rolls out expired runs', () => {
  const next = shiftLensDate(date, 1);
  const restored = publishLensDay(archive, { growth: { KR: reading(5), CN: reading(0) } }, next);
  assert.equal(restored.lenses.growth?.KR?.length, 3, 'unchanged reading is not rewritten');
  assert.equal(readingAt(restored.lenses.growth?.CN, date), undefined);
  assert.equal(readingAt(restored.lenses.growth?.CN, next)?.[0], 0);
  const rewritten = publishLensDay(restored, { growth: { CN: reading(2) } }, next);
  assert.deepEqual(rewritten.dates, [old, week, date, next]);
  assert.equal(readingAt(rewritten.lenses.growth?.KR, next), undefined);
  const far = shiftLensDate(next, 90);
  const pruned = publishLensDay(rewritten, { growth: { CN: reading(2) } }, far);
  assert.deepEqual(pruned.dates, [next, far]);
  assert.equal(readingAt(pruned.lenses.growth?.CN, next)?.[0], 2);
  assert.equal(pruned.lenses.growth?.KR, undefined);
});

test('world and comparison RPCs retain rank ties, exact-day movers, zero, and missing values', async () => {
  const ranked = await getWorldLenses(ctx, { lens: 'growth', date }, readArchive);
  assert.deepEqual(ranked.countries.slice(0, 3).map(row => [row.country, row.value, row.rank, row.display]), [
    ['KR', 5, 1, 80], ['US', 5, 1, 80], ['JP', 0, 3, 50],
  ]);
  assert.equal(ranked.countries.find(row => row.country === 'CN')?.value, undefined);
  assert.deepEqual(ranked.movers7d.map(row => [row.country, row.change7d]), [['KR', 2], ['US', 2]]);
  assert.deepEqual(ranked.movers30d.map(row => [row.country, row.change30d]), [['KR', 4], ['US', 3]]);
  const compared = await getCountryLensProfile(ctx, { countries: 'CN, kr', date }, readArchive);
  assert.deepEqual(compared.profiles.map(profile => profile.country), ['CN', 'KR']);
  assert.deepEqual(compared.profiles[0]?.lenses.find(lens => lens.lens === 'growth')?.history.map(row => row.value), [4, 0, undefined]);
  assert.equal((await getWorldLenses(ctx, { lens: '', date: '2026-11-29' }, readArchive)).date, '');
  await assert.rejects(getWorldLenses(ctx, { lens: '', date: '2026-02-30' }, readArchive), /validation/i);
  await assert.rejects(getCountryLensProfile(ctx, { countries: 'KR,KR', date }, readArchive), /validation/i);
});

const scenario = { templateId: 'hormuz-tanker-blockade', linkId: '', kind: '', actor: '' };
const impact = { links: [
  { id: 'tariffs:US:KR', actor: 'US', target: 'KR', kind: 'tariffs', magnitude: 42, lastSeen: at, undirected: false },
  { id: 'tension:JP:KR', actor: 'JP', target: 'KR', kind: 'tension', magnitude: 8, lastSeen: at, undirected: true },
] };

test('event lookups reuse scenario sector scores and directed or explicit bilateral link evidence', async () => {
  const exposure = await getEventExposure(ctx, scenario, async key => {
    assert.equal(key, CHOKEPOINT_EXPOSURE_SEED_META_KEY);
    return { manifestVersion: 1, countryIds: ['KR', 'JP', 'US'], hs2Codes: ['27', '29'] };
  }, async keys => {
    assert.equal(keys.length, 6);
    return new Map([
      [CHOKEPOINT_EXPOSURE_KEY('KR', '27'), {
        iso2: 'KR', hs2: '27', coverage: 'flow_weighted', fetchedAt: date,
        exposures: [{ chokepointId: 'hormuz_strait', exposureScore: 36 }],
      }],
      [CHOKEPOINT_EXPOSURE_KEY('JP', '27'), {
        iso2: 'JP', hs2: '27', coverage: 'country_route_fallback', fetchedAt: date,
        exposures: [{ chokepointId: 'hormuz_strait', exposureScore: 0 }],
      }],
    ]);
  });
  assert.equal(exposure.countriesRequested, 3);
  assert.equal(exposure.countriesWithEvidence, 2);
  assert.deepEqual(exposure.countries.map(row => [row.country, row.value, row.partial]), [['KR', 36, true]]);
  const byActor = await getEventExposure(ctx, { ...scenario, templateId: '', kind: 'tariffs', actor: 'US' }, async () => impact);
  assert.deepEqual(byActor.countries.map(row => [row.country, row.value]), [['KR', 42]]);
  const bilateral = await getEventExposure(ctx, { ...scenario, templateId: '', linkId: 'tension:JP:KR' }, async () => impact);
  assert.deepEqual(bilateral.countries.map(row => row.country), ['JP', 'KR']);
  await assert.rejects(getEventExposure(ctx, { ...scenario, linkId: 'tariffs:US:KR' }), /validation/i);
});
