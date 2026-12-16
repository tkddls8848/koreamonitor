import { readFileSync } from 'node:fs';
import { NEWS_TENSION_MIN_ARTICLES, WORLD_LENS_COUNTRIES, WORLD_LENS_DAY, shiftLensDate, utcDay } from '../shared/world-lenses.ts';
import { pointInRing } from '../shared/point-in-ring.mjs';

const countries = new Set(WORLD_LENS_COUNTRIES);
const finiteTime = (at, now, maxAge) => Number.isSafeInteger(at) && at <= now && at >= now - maxAge;
const range = (start, end) => `${start} – ${end}`;

export function industrialReadings(snapshot, now) {
  if (!finiteTime(Date.parse(snapshot?.generatedAt), now, 3 * WORLD_LENS_DAY)) return {};
  const readings = {};
  for (const row of Object.values(snapshot.regions ?? {})) {
    const code = row.countryCode;
    if (row.kind !== 'country' || !countries.has(code)) continue;
    // Older payloads carry no effective windows; fall back to the nominal current window.
    const effective = row.yearOverYearWindows?.[0];
    const current = effective?.start && effective?.end ? { windowStart: effective.start, windowEnd: effective.end } : row.current;
    const asOf = Date.parse(current?.windowEnd);
    if (!finiteTime(asOf, now, 10 * WORLD_LENS_DAY)) continue;
    const { 0: value, 7: week, 30: month } = row.yearOverYear ?? {};
    if (Number.isFinite(value)) {
      const period = effective?.start && effective?.end ? `${effective.start.slice(5)} ~ ${effective.end.slice(5)} vs 전년 동기` : range(current.windowStart, current.windowEnd);
      readings[code] = [value, asOf, period, {}, {
        ...(Number.isFinite(week) ? { 7: week } : {}), ...(Number.isFinite(month) ? { 30: month } : {}),
      }];
    }
  }
  return readings;
}

const TRAVEL_TIER = new Map([['normal', 1], ['caution', 2], ['reconsider', 3], ['do-not-travel', 4]]);
export function advisoryReadings(snapshot, now) {
  const asOf = Date.parse(snapshot?.fetchedAt);
  if (!finiteTime(asOf, now, 2 * 60 * 60_000) || !Array.isArray(snapshot.registerLevels)) return {};
  const readings = {};
  const registerCounts = { US: 0, AU: 0 };
  const date = utcDay(asOf);
  for (const row of snapshot.registerLevels) {
    const tier = TRAVEL_TIER.get(row.level);
    if (!tier || !Object.hasOwn(registerCounts, row.sourceCountry) || !countries.has(row.country)) continue;
    registerCounts[row.sourceCountry]++;
    const reading = readings[row.country] ??= [tier, asOf, date, {}];
    reading[0] = Math.max(reading[0], tier);
    reading[3][row.sourceCountry] = tier;
  }
  // A missing travel register could otherwise look like widespread easing.
  return registerCounts.US && registerCounts.AU ? readings : {};
}

export function outbreakReadings(snapshot, now) {
  const asOf = snapshot?.fetchedAt;
  if (!finiteTime(asOf, now, 2 * WORLD_LENS_DAY) || !Array.isArray(snapshot.outbreaks)) return {};
  const start = asOf - 30 * WORLD_LENS_DAY;
  const period = range(utcDay(start), utcDay(asOf));
  const seen = new Set();
  const readings = {};
  for (const row of snapshot.outbreaks) {
    if (row.sourceName !== 'WHO' || !countries.has(row.countryCode) || !row.id || seen.has(row.id)
      || !finiteTime(row.publishedAt, asOf, 30 * WORLD_LENS_DAY)) continue;
    seen.add(row.id);
    const reading = readings[row.countryCode] ??= [0, row.publishedAt, period];
    reading[0]++;
    reading[1] = Math.max(reading[1], row.publishedAt);
  }
  return readings;
}

const GLOBAL_STOCK_LISTS = [['EU', 'EU'], ['GB', 'UK'], ['UN', 'UN'], ['CA', 'CA']];

/**
 * Stock of active list entries attributed to each country. OFAC comes from the
 * sanctions collector (its country counts carry no SEMA rows); the EU, UK, UN
 * and Canadian lists come from policy:global-actions:v1 and join while their
 * copy is under three days old. The value counts list associations, so one
 * person on two lists counts twice. The period names the lists in the value;
 * shared/world-lenses.ts compares two readings only when those names match.
 */
export function designationReadings(counts, meta, snapshot, now, global) {
  const asOf = Number(snapshot?.datasetDate);
  const fetchedAt = Number(snapshot?.fetchedAt);
  const base = finiteTime(meta?.fetchedAt, now, 12 * 60 * 60_000) && finiteTime(asOf, now, 45 * WORLD_LENS_DAY)
    && Math.abs(meta.fetchedAt - fetchedAt) <= 15 * 60_000 && Number.isFinite(fetchedAt);
  const extra = GLOBAL_STOCK_LISTS.flatMap(([id, name]) => {
    const list = global?.lists?.[id];
    return ['ok', 'retained'].includes(list?.status) && finiteTime(list.fetchedAt, now, 3 * WORLD_LENS_DAY)
      && finiteTime(list.publishedAt, now, 45 * WORLD_LENS_DAY) ? [{ id, name, list }] : [];
  });
  if (!base && !extra.length) return {};
  const newest = Math.max(base ? asOf : 0, ...extra.map(({ list }) => list.publishedAt));
  const period = extra.length ? `${utcDay(newest)} · ${[...(base ? ['OFAC'] : []), ...extra.map(({ name }) => name)].join('·')}` : utcDay(newest);
  const readings = {};
  const codes = new Set([...(base ? Object.keys(counts ?? {}) : []), ...extra.flatMap(({ list }) => Object.keys(list.stock ?? {}))]);
  for (const code of codes) {
    if (!countries.has(code)) continue;
    const own = base && Number.isSafeInteger(counts?.[code]) && counts[code] > 0 ? counts[code] : 0;
    const parts = Object.fromEntries(extra.flatMap(({ id, list }) => Number.isSafeInteger(list.stock?.[code]) && list.stock[code] > 0
      ? [[id, list.stock[code]]] : []));
    const value = own + Object.values(parts).reduce((sum, count) => sum + count, 0);
    if (value > 0) readings[code] = extra.length ? [value, newest, period, { ...(own ? { OFAC: own } : {}), ...parts }] : [value, newest, period];
  }
  return readings;
}

export function landPolygons(features) {
  return features.flatMap(({ properties, geometry }) => {
    const code = properties['ISO3166-1-Alpha-2'];
    if (!countries.has(code)) return [];
    const polygons = geometry?.type === 'MultiPolygon' ? geometry.coordinates
      : geometry?.type === 'Polygon' ? [geometry.coordinates] : [];
    return polygons.length ? [{ code, polygons }] : [];
  });
}

let worldLand;
export function earthquakeReadings(snapshot, now, land) {
  const asOf = snapshot?.newestAt;
  if (!finiteTime(asOf, now, 2 * 60 * 60_000) || !Array.isArray(snapshot.earthquakes)) return {};
  land ??= worldLand ??= landPolygons(JSON.parse(readFileSync(new URL('../public/data/countries.geojson', import.meta.url), 'utf8')).features);
  const period = range(utcDay(asOf - 7 * WORLD_LENS_DAY), utcDay(asOf));
  const readings = Object.fromEntries(land.map(({ code }) => [code, [0, asOf, period]]));
  const ids = new Set();
  for (const row of snapshot.earthquakes) {
    if (!row.id || ids.has(row.id) || !(row.magnitude >= 4.5) || !finiteTime(row.occurredAt, asOf, 7 * WORLD_LENS_DAY)) continue;
    const { longitude: lon, latitude: lat } = row.location ?? {};
    if (!Number.isFinite(lon) || !Number.isFinite(lat)) continue;
    ids.add(row.id);
    const match = new Set(land.filter(({ polygons }) => polygons.some(([outer, ...holes]) =>
      pointInRing(lon, lat, outer) && !holes.some(hole => pointInRing(lon, lat, hole)))).map(({ code }) => code));
    if (match.size === 1) readings[[...match][0]][0]++;
  }
  return readings;
}

function articleTotals(days, end) {
  const totals = {};
  for (let offset = 0; offset < 7; offset++) {
    const day = days[shiftLensDate(end, -offset)];
    if (day?.cohorts !== 96 || !day.countries) return undefined;
    for (const [code, counts] of Object.entries(day.countries)) {
      if (!Array.isArray(counts)) continue;
      const [all, conflict] = counts;
      if (!countries.has(code) || !Number.isSafeInteger(all) || !Number.isSafeInteger(conflict)
        || all < 0 || conflict < 0 || conflict > all) continue;
      const [a, c] = totals[code] ?? [0, 0];
      totals[code] = [a + all, c + conflict];
    }
  }
  return totals;
}

function coverageShift([all, conflict], [priorAll, priorConflict]) {
  if (all < NEWS_TENSION_MIN_ARTICLES || priorAll < NEWS_TENSION_MIN_ARTICLES) return null;
  return Number((100 * (conflict / all - priorConflict / priorAll)).toFixed(4));
}

export function newsTensionReadings(snapshot, now) {
  if (!snapshot?.days) return {};
  const yesterday = shiftLensDate(utcDay(now), -1);
  // A cohort may be awaiting repair near UTC midnight. Allow yesterday's preceding
  // day, and compare only complete seven-day windows with the same length.
  for (const end of [yesterday, shiftLensDate(yesterday, -1)]) {
    const weeks = [0, 7, 14].map(offset => articleTotals(snapshot.days, shiftLensDate(end, -offset)));
    if (!weeks[0] || !weeks[1]) continue;
    const asOf = Date.parse(end);
    const period = range(shiftLensDate(end, -6), end);
    const readings = {};
    for (const code of countries) {
      const current = weeks[0][code] ?? [0, 0];
      const previous = weeks[1][code] ?? [0, 0];
      const baseline = weeks[2] ? weeks[2][code] ?? [0, 0] : undefined;
      const value = coverageShift(current, previous);
      const priorValue = baseline ? coverageShift(previous, baseline) : null;
      readings[code] = [value, asOf, period, {
        currentArticles: current[0], currentConflictArticles: current[1],
        previousArticles: previous[0], previousConflictArticles: previous[1],
        ...(baseline ? { baselineArticles: baseline[0], baselineConflictArticles: baseline[1] } : {}),
      }, priorValue === null ? {} : { 7: priorValue }];
    }
    return readings;
  }
  return {};
}

export function freshMarketReadings(snapshot, now, days) {
  return Object.fromEntries(Object.entries(snapshot ?? {}).filter(([code, row]) =>
    countries.has(code) && Array.isArray(row) && Number.isFinite(row[0]) && finiteTime(row[1], now, days * WORLD_LENS_DAY)));
}
