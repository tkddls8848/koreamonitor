import {
  ValidationError,
  type GetCountryLensProfileRequest,
  type GetCountryLensProfileResponse,
  type GetWorldLensesRequest,
  type GetWorldLensesResponse,
  type LensCountryValue,
  type ServerContext,
} from '../../../../src/generated/server/koreamonitor/world_overview/v1/service_server';
import { isAssignedCountryCode } from '../../../../shared/country-code-resolve';
import {
  LENS_CATALOG, WORLD_LENSES_KEY, WORLD_LENS_COUNTRIES,
  describeLenses, lensPeriod, measuredLensReading, rankLens, readingAt, utcDay,
  type LensId, type LensReading, type WorldLensArchive,
} from '../../../../shared/world-lenses';
import { getCachedJson } from '../../../_shared/redis';
import { rankWorldLensMovers } from './world-lens-movers';

type ReadSnapshot = (key: string) => Promise<unknown>;
const readSnapshot: ReadSnapshot = key => getCachedJson(key, true);

function validateDate(date: string) {
  if (!date) return;
  if (!/^\d{4}-\d{2}-\d{2}$/.test(date) || !Number.isFinite(Date.parse(date)) || utcDay(Date.parse(date)) !== date) {
    throw new ValidationError([{ field: 'date', description: 'Use a valid UTC date in YYYY-MM-DD format.' }]);
  }
}

async function readLenses(requestedDate: string, read: ReadSnapshot) {
  validateDate(requestedDate);
  const snapshot = await read(WORLD_LENSES_KEY) as WorldLensArchive | null;
  const archive = snapshot?.lenses && Array.isArray(snapshot.dates) ? snapshot : { dates: [], lenses: {} };
  const availableDates = archive.dates;
  const date = requestedDate ? (availableDates.includes(requestedDate) ? requestedDate : '') : availableDates[availableDates.length - 1] ?? '';
  const rank = (lens: LensId) => date ? rankLens(archive, lens, date) : [];
  const coverages = Object.fromEntries(LENS_CATALOG.map(({ id }) => [
    id, date ? Object.values(archive.lenses[id] ?? {}).filter(runs => measuredLensReading(id, readingAt(runs, date))).length : 0,
  ]));
  return { archive, date, availableDates, rank, catalog: describeLenses(coverages) };
}

const noData = (country: string, lens: LensId, reading?: LensReading): LensCountryValue =>
  ({ country, ...lensPeriod(lens, reading), components: reading?.[3] ?? {} });

export function selectLensMovers(rows: LensCountryValue[], field: 'change7d' | 'change30d') {
  return rows.filter(row => row[field] !== undefined && row[field] !== 0)
    .sort((a, b) => Math.abs(b[field] ?? 0) - Math.abs(a[field] ?? 0) || a.country.localeCompare(b.country))
    .slice(0, 10);
}

export async function getWorldLenses(
  _ctx: ServerContext, req: GetWorldLensesRequest, read = readSnapshot,
): Promise<GetWorldLensesResponse> {
  const lens = req.lens.trim().toLowerCase() || 'growth';
  const definition = LENS_CATALOG.find(item => item.id === lens);
  if (!definition) throw new ValidationError([{ field: 'lens', description: 'Use a lens ID from the catalog.' }]);
  const { archive, date, availableDates, catalog, rank } = await readLenses(req.date.trim(), read);
  const rows = rank(definition.id);
  const measured = new Set(rows.map(row => row.country));
  return {
    catalog, lens, date, availableDates,
    countries: [...rows, ...WORLD_LENS_COUNTRIES.filter(country => !measured.has(country)).map(country =>
      noData(country, definition.id, date ? readingAt(archive.lenses[definition.id]?.[country], date) : undefined))],
    movers7d: selectLensMovers(rows, 'change7d'),
    movers30d: selectLensMovers(rows, 'change30d'),
    ...rankWorldLensMovers(archive, date),
  };
}

export async function getCountryLensProfile(
  _ctx: ServerContext, req: GetCountryLensProfileRequest, read = readSnapshot,
): Promise<GetCountryLensProfileResponse> {
  const countries = req.countries.split(',').map(country => country.trim().toUpperCase());
  if (countries.length > 3 || new Set(countries).size !== countries.length || !countries.every(isAssignedCountryCode)) {
    throw new ValidationError([{ field: 'countries', description: 'Use one to three distinct ISO alpha-2 country codes.' }]);
  }
  const { archive, date, availableDates, rank, catalog } = await readLenses(req.date.trim(), read);
  const ranks = new Map(LENS_CATALOG.map(({ id }) => [id, rank(id)]));
  const dates = availableDates.filter(day => day <= date);
  const profiles = countries.map(country => ({
    country,
    lenses: LENS_CATALOG.map(({ id }) => ({
      lens: id,
      current: ranks.get(id)?.find(row => row.country === country)
        ?? noData(country, id, date ? readingAt(archive.lenses[id]?.[country], date) : undefined),
      history: dates.map(day => ({ date: day, ...lensPeriod(id, readingAt(archive.lenses[id]?.[country], day)) })),
    })),
  }));
  return { catalog, date, availableDates, profiles };
}
