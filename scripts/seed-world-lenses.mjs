/**
 * Embedded store baseline, snapshot captured 2026-11-30 UTC.
 * Candidate        | Recent country coverage in existing store | Freshness / retained history
 * Policy pressure  | 13 with incoming sanctions or tariff links | snapshot dated Nov 30; short-lived links, no daily lens archive
 * Conflict         | 84 UCDP country-day series; 39 unrest; 31 military CII | UCDP 366-day table through Oct; CII point-in-time
 * Economic cycle   | 17 CLI, excluding G20/OECD                  | monthly; latest level and monthly change
 * Growth           | 191 IMF WEO countries                     | November fetch; annual WEO projections and release deltas
 * Inflation        | 133 recent IMF monthly YoY; 27 Eurostat series | Aug–Oct; IMF latest projection holds about 14 months per monthly series
 * Food prices      | 27 with recent local prices across 33 keys   | Aug–Nov. FAO FFPI has 12 global monthly points.
 * Energy           | 24 oil trade; 18 country gas storage        | oil data through Oct; monthly, plus regional gas and disruptions
 * Financial stress | 186 WEO public debt; 120 WB external debt   | November fetches; FX, yields and funding have separate coverage
 * Trade exposure   | 197 in chokepoint manifest; 259 Comtrade reporter keys (includes aggregates) | 17 HS2 chapters; latest modeled snapshot; Comtrade annual series
 * Displacement     | 210 UNHCR summary rows; 26 DTM operations           | annual UNHCR stock
 * Geopolitical risk| 44 country GPR                            | latest month; 730 daily points in the global series
 * Sanctions        | 177 in country counts; 12 in preview       | Nov 19 list date; stock and separate change stream
 *
 * The collector runs after its inputs. UTC snapshots retain both ends of a 90-day span.
 */
import { isMainModule } from './lib/main-module.mjs';
import { IMPACT_LINKS_KEY } from '../shared/impact-links.ts';
import { GLOBAL_POLICY_KEY } from './_global-policy.mjs';
import countryNames from '../shared/country-name-to-iso2.cjs';
import {
  WORLD_LENSES_KEY, WORLD_LENS_INDICATORS_KEY, WORLD_LENS_COUNTRIES, WORLD_LENS_DAY,
  WORLD_LENS_FX_KEY, WORLD_LENS_STOCKS_KEY,
  publishLensDay, utcDay,
} from '../shared/world-lenses.ts';
import { loadEnvFile, readCanonicalValue, runSeed } from './_seed-utils.mjs';
import { markActivated } from './_world-overview-io.mjs';
import { GDELT_BULK_COUNTRY_EVENTS_KEY } from './_gdelt-bulk-contract.mjs';
import { EARTHQUAKE_PROVIDERS_KEY } from './seismology/nrcan-atom.mjs';
import {
  advisoryReadings, designationReadings, earthquakeReadings, freshMarketReadings,
  industrialReadings, newsTensionReadings, outbreakReadings,
} from './_world-lens-observations.mjs';

const countries = new Set(WORLD_LENS_COUNTRIES);
const PRESSURE_KINDS = new Set(['sanctions', 'tariffs']);
const MONTH = /^\d{4}-(0[1-9]|1[0-2])$/;

export function conflictDeaths(snapshot, now) {
  const window = snapshot?.window;
  if (!window?.complete || !Number.isSafeInteger(window.endMs) || window.endMs <= 0
    || window.endMs > now || !snapshot.bestCountryDays || !Object.keys(snapshot.bestCountryDays).length) return {};
  const end = Math.floor(window.endMs / WORLD_LENS_DAY);
  const anniversary = new Date(end * WORLD_LENS_DAY);
  anniversary.setUTCFullYear(anniversary.getUTCFullYear() - 1);
  // Feb 29 → Feb 28 in a non-leap year.
  if (anniversary.getUTCMonth() === 2 && new Date(end * WORLD_LENS_DAY).getUTCMonth() === 1) {
    anniversary.setUTCDate(0);
  }
  const start = Math.floor(anniversary.getTime() / WORLD_LENS_DAY) + 1;
  if (!Number.isSafeInteger(window.startMs) || window.startMs > start * WORLD_LENS_DAY) return {};
  const period = `${utcDay(start * WORLD_LENS_DAY)} – ${utcDay(end * WORLD_LENS_DAY)}`;
  const readings = Object.fromEntries(WORLD_LENS_COUNTRIES.map(code => [code, [0, window.endMs, period]]));
  for (const [location, days] of Object.entries(snapshot.bestCountryDays)) {
    const code = countryNames.countryNameToIso2(location);
    if (!code || !countries.has(code)) continue;
    if (!Array.isArray(days)) return {};
    for (const row of days) {
      if (!Array.isArray(row)) return {};
      const [day, deaths] = row;
      if (!Number.isSafeInteger(day) || !Number.isSafeInteger(deaths) || deaths < 0) return {};
      if (day >= start && day <= end) readings[code][0] += deaths;
    }
  }
  return readings;
}

export function policyPressure(snapshot, now) {
  const results = {};
  if (!Array.isArray(snapshot?.links) || !Number.isSafeInteger(snapshot.generatedAt)
    || snapshot.generatedAt < now - 90 * 60_000 || snapshot.generatedAt > now) return results;
  for (const link of snapshot.links) {
    if (!countries.has(link.target) || !PRESSURE_KINDS.has(link.kind) || link.undirected
      || link.actor === link.target || link.direction !== 'pressure' || !Number.isFinite(link.magnitude)
      || link.magnitude < 0 || !Number.isSafeInteger(link.lastSeen)
      || link.lastSeen < now - 30 * WORLD_LENS_DAY || link.lastSeen > now) continue;
    const row = results[link.target] ??= [0, link.lastSeen, utcDay(link.lastSeen), {}];
    row[0] += link.magnitude;
    if (link.lastSeen > row[1]) {
      row[1] = link.lastSeen;
      row[2] = utcDay(link.lastSeen);
    }
    row[3][link.kind] = (row[3][link.kind] ?? 0) + link.magnitude;
  }
  return results;
}

// Statistics offices publish consumer prices with a lag that varies by country, so
// inflation accepts a month up to 150 days old; the other monthly lenses keep 120.
export const INFLATION_MAX_AGE_DAYS = 150;

export function monthlyLens(series, now, maxAgeDays = 120) {
  const results = {};
  for (const [country, row] of Object.entries(series ?? {})) {
    if (!countries.has(country) || !Number.isFinite(row?.value) || !MONTH.test(row.period)) continue;
    const asOf = Date.parse(`${row.period}-01`);
    if (asOf <= now && asOf >= now - maxAgeDays * WORLD_LENS_DAY) results[country] = [row.value, asOf, row.period];
  }
  return results;
}

export function monthlyInflation(series, now) {
  const yoy = {};
  for (const [country, row] of Object.entries(series ?? {})) {
    if (!countries.has(country) || row?.frequency !== 'M' || !Array.isArray(row.points)) continue;
    const points = new Map(row.points.filter(point => MONTH.test(point?.date)
      && Number.isFinite(point.value) && point.value > 0).map(point => [point.date, point.value]));
    const periods = [...points.keys()].sort().reverse();
    for (const period of periods) {
      const asOf = Date.parse(`${period}-01`);
      if (asOf > now || asOf < now - INFLATION_MAX_AGE_DAYS * WORLD_LENS_DAY) continue;
      const prior = points.get(`${Number(period.slice(0, 4)) - 1}${period.slice(4)}`);
      if (!prior) continue;
      const value = Number((100 * (points.get(period) / prior - 1)).toFixed(4));
      yoy[country] = { value, period };
      break;
    }
  }
  return monthlyLens(yoy, now, INFLATION_MAX_AGE_DAYS);
}

export async function collectWorldLenses(read = key => readCanonicalValue(key, { strict: true }), now = Date.now()) {
  const [annual, impact, cli, gpr, cpi, ucdp, previous, no2, advisories, quakes, outbreaks,
    sanctions, sanctionsMeta, sanctionsStock, fx, stocks, gdelt, globalPolicy] = await Promise.all([
    WORLD_LENS_INDICATORS_KEY, IMPACT_LINKS_KEY, 'economic:oecd-cli:v1', 'economic:gpr:v1',
    'economic:world-cpi:imf:latest:v1', 'conflict:ucdp-events:v1', WORLD_LENSES_KEY,
    'economic:no2-activity:v1', 'intelligence:advisories:v1', EARTHQUAKE_PROVIDERS_KEY, 'health:disease-outbreaks:v1',
    'sanctions:country-counts:v1', 'seed-meta:sanctions:country-counts', 'sanctions:pressure:v1',
    WORLD_LENS_FX_KEY, WORLD_LENS_STOCKS_KEY, GDELT_BULK_COUNTRY_EVENTS_KEY, GLOBAL_POLICY_KEY,
  ].map(read));
  const readings = {
    ...annual,
    conflict: conflictDeaths(ucdp, now),
    pressure: policyPressure(impact, now),
    cycle: monthlyLens(cli?.series, now),
    gpr: monthlyLens(gpr?.countries, now),
    inflation: monthlyInflation(cpi?.countries, now),
    industrial: industrialReadings(no2, now),
    advisories: advisoryReadings(advisories, now),
    earthquakes: earthquakeReadings(quakes?.usgs, now),
    outbreaks: outbreakReadings(outbreaks, now),
    'designation-stock': designationReadings(sanctions, sanctionsMeta, sanctionsStock, now, globalPolicy),
    'fx-pressure': freshMarketReadings(fx, now, 4),
    stocks: freshMarketReadings(stocks, now, 6),
    'news-tension': newsTensionReadings(gdelt, now),
  };
  if (!Object.values(readings).some(rows => Object.keys(rows).length)) throw new Error('No country lens inputs in the personal store');
  return publishLensDay(previous, readings, utcDay(now));
}

if (isMainModule(import.meta.url, process.argv[1])) {
  loadEnvFile(import.meta.url);
  await runSeed('world', 'lenses', WORLD_LENSES_KEY, () => collectWorldLenses(), {
    // An operator can leave the server down between runs. Observations still age normally.
    ttlSeconds: 90 * 86_400,
    declareRecords: data => Object.values(data.lenses).reduce((count, countries) => count
      + Object.values(countries).filter(runs => runs.at(-1)?.[1]).length, 0),
    schemaVersion: 1,
    sourceVersion: 'world-lenses-v1',
    maxStaleMin: 90,
    afterFreshness: () => markActivated('seed-activated:world:lenses'),
  });
}
