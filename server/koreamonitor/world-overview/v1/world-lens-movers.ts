import type { WorldLensMover } from '../../../../src/generated/server/koreamonitor/world_overview/v1/service_server';
import { lensChangeClass, lensChangeThresholds, lensDisplay, lensDisplayClass } from '../../../../shared/world-lens-scales';
import {
  LENS_CATALOG, lensChangeKind, lensComparisonChange, lensComparisonDates, lensDelta, measuredLensReading, readingAt,
  sharedLensReadingKey, sharedLensSeries,
  type WorldLensArchive,
} from '../../../../shared/world-lenses';

type Candidate = WorldLensMover & { score: number };
const LIMIT = 7;

function compare(a: Candidate, b: Candidate) {
  return b.score - a.score || b.horizon - a.horizon
    || a.lens.localeCompare(b.lens, 'en') || a.country.localeCompare(b.country, 'en');
}

export function rankWorldLensMovers(archive: WorldLensArchive, date: string) {
  if (!date) return { worldMovers: [], lensesWithBaselines: 0 };
  const prior = lensComparisonDates(archive, date);
  const groups = new Map<string, Candidate>();
  let lensesWithBaselines = 0;
  for (const { id } of LENS_CATALOG) {
    let hasBaseline = false;
    const ownReturn = lensChangeKind(id) === 'own-return';
    for (const [country, runs] of Object.entries(archive.lenses[id] ?? {})) {
      const reading = readingAt(runs, date);
      if (!measuredLensReading(id, reading)) continue;
      const [value, asOf, period] = reading;
      const currentClass = lensDisplayClass(lensDisplay(id, value));
      const sharedSeries = sharedLensSeries(id, reading) ?? '';
      let best: Candidate | undefined;
      let groupKey = '';
      for (const horizon of [30, 7] as const) {
        const change = lensComparisonChange(id, runs, reading, horizon, prior[horizon]);
        if (change === undefined) continue;
        hasBaseline = true;
        const [noise, goalpost] = lensChangeThresholds(id, horizon);
        if (!Number.isFinite(change) || Math.abs(change) < noise) continue;
        // A level that changed class jumps. A return has no earlier level, so a strong move counts as one class.
        const jump = ownReturn
          ? Number(Math.abs(lensChangeClass(id, change, horizon) - 2) === 2)
          : Math.abs(currentClass - lensDisplayClass(lensDisplay(id, lensDelta(value, change))));
        const score = Math.log1p(Math.abs(change) / goalpost) + jump;
        const candidate = { lens: id, country, countries: [country], sharedSeries, horizon, change, value, score };
        if (best && compare(candidate, best) >= 0) continue;
        best = candidate;
        groupKey = sharedLensReadingKey(id, sharedSeries, asOf, period, value, horizon, change) ?? `${id}:${country}`;
      }
      if (!best) continue;
      const group = groups.get(groupKey);
      if (group) group.countries.push(country);
      else groups.set(groupKey, best);
    }
    if (hasBaseline) lensesWithBaselines++;
  }
  const ranked = [...groups.values()];
  for (const candidate of ranked) {
    candidate.countries.sort();
    candidate.country = candidate.countries[0]!;
    if (candidate.countries.length === 1) candidate.sharedSeries = '';
  }
  ranked.sort(compare);
  const selected = new Set<Candidate>();
  const lensCounts = new Map<string, number>();
  const usedCountries = new Set<string>();
  // Fill gaps by relaxing the lens cap first, then the country cap.
  for (const [capLenses, capCountries] of [[true, true], [false, true], [false, false]]) {
    for (const candidate of ranked) {
      if (selected.size === LIMIT) break;
      if (selected.has(candidate)) continue;
      const count = lensCounts.get(candidate.lens) ?? 0;
      if ((capLenses && count >= 2) || (capCountries && candidate.countries.some(country => usedCountries.has(country)))) continue;
      selected.add(candidate);
      lensCounts.set(candidate.lens, count + 1);
      candidate.countries.forEach(country => usedCountries.add(country));
    }
  }
  const worldMovers = ranked.filter(candidate => selected.has(candidate)).map(({ score: _score, ...row }) => row);
  return { worldMovers, lensesWithBaselines };
}
