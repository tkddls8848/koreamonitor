import { pathToFileURL } from 'node:url';
import iso3ToIso2 from '../shared/iso3-to-iso2.json' with { type: 'json' };
import { WORLD_LENS_INDICATORS_KEY } from '../shared/world-lenses.ts';
import { loadEnvFile, runSeed } from './_seed-utils.mjs';
import { markActivated } from './_world-overview-io.mjs';

const WEO = { growth: 'NGDP_RPCH', debt: 'GGXWDG_NGDP' };
const WDI = { trade: 'NE.TRD.GNFS.ZS', 'fuel-imports': 'TM.VAL.FUEL.ZS.UN' };
const annual = (value, year) => [value, Date.UTC(Number(year), 11, 31), String(year)];
const countryCode = (code) => /^[A-Z]{3}$/.test(code) ? iso3ToIso2[code] : undefined;
// The IMF DataMapper uses its own codes for two economies the ISO table spells differently.
const WEO_COUNTRY_ALIASES = { WBG: 'PS', UVK: 'XK' };

export function parseWeo(payload, indicator, year) {
  if (payload?.indicators?.[indicator]?.dataset !== 'WEO') throw new Error(`Missing WEO series ${indicator}`);
  const values = payload.values?.[indicator] ?? {};
  return Object.fromEntries(Object.entries(values).flatMap(([code, series]) => {
    const country = WEO_COUNTRY_ALIASES[code] ?? countryCode(code);
    const value = series?.[year];
    return country && Number.isFinite(value) ? [[country, annual(value, year)]] : [];
  }));
}

export function parseWdi(payload, indicator, year) {
  if (payload?.[0]?.pages !== 1 || !Array.isArray(payload[1])) throw new Error(`Incomplete WDI response for ${indicator}`);
  const results = {};
  for (const row of payload[1]) {
    const country = countryCode(row.countryiso3code);
    const period = Number(row.date);
    if (!country || row.indicator?.id !== indicator || !Number.isInteger(period) || period < year - 2 || period > year
      || !Number.isFinite(row.value) || row.value < 0 || (results[country] && Number(results[country][2]) >= period)) continue;
    results[country] = annual(row.value, period);
  }
  return results;
}

export function parseUnhcrOrigins(payload, year) {
  if (Number(payload?.maxPages) !== 1 || !Array.isArray(payload.items)) throw new Error('Incomplete UNHCR country-of-origin response');
  const results = {};
  for (const row of payload.items) {
    const country = countryCode(row.coo_iso);
    const people = row.refugees === '0' ? 0 : row.refugees;
    if (!country || row.coa_iso !== '-' || row.year !== year || !Number.isSafeInteger(people) || people < 0) continue;
    if (results[country]) throw new Error(`Duplicate UNHCR origin ${country}`);
    results[country] = annual(people, year);
  }
  return results;
}

async function fetchJson(url) {
  const response = await fetch(url, {
    headers: { Accept: 'application/json', 'User-Agent': 'personal-data-client/1.0' },
    redirect: 'error',
    signal: AbortSignal.timeout(20_000),
  });
  if (!response.ok) throw new Error(`${new URL(url).hostname} HTTP ${response.status}`);
  return response.json();
}

async function refugees(year) {
  for (const period of [year, year - 1, year - 2]) {
    const payload = await fetchJson(`https://api.unhcr.org/population/v1/population/?year=${period}&coo_all=true&limit=1000`);
    const rows = parseUnhcrOrigins(payload, period);
    if (Object.keys(rows).length >= 100) return rows;
  }
  throw new Error('UNHCR has fewer than 100 country-of-origin observations in each candidate year');
}

export async function fetchLensIndicators(now = Date.now()) {
  const year = new Date(now).getUTCFullYear() - 1;
  const entries = await Promise.all([
    ...Object.entries(WEO).map(async ([lens, series]) => [lens, parseWeo(
      await fetchJson(`https://www.imf.org/external/datamapper/api/v2/${series}`), series, year,
    )]),
    ...Object.entries(WDI).map(async ([lens, series]) => [lens, parseWdi(
      await fetchJson(`https://api.worldbank.org/v2/country/all/indicator/${series}?format=json&date=${year - 2}:${year}&per_page=1000`), series, year,
    )]),
    refugees(year).then(rows => ['displacement', rows]),
  ]);
  for (const [lens, rows] of entries) {
    if (Object.keys(rows).length < 100) throw new Error(`Insufficient ${lens} country coverage in annual input`);
  }
  return Object.fromEntries(entries);
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  loadEnvFile(import.meta.url);
  await runSeed('world', 'lens-indicators', WORLD_LENS_INDICATORS_KEY, () => fetchLensIndicators(), {
    ttlSeconds: 3 * 86_400,
    declareRecords: data => Object.values(data).reduce((total, rows) => total + Object.keys(rows).length, 0),
    schemaVersion: 1,
    sourceVersion: 'weo-wdi-unhcr-v1',
    maxStaleMin: 2880,
    afterFreshness: () => markActivated('seed-activated:world:lens-indicators'),
  });
}
