import { GEOMETRY_ISO2_CODES } from './geometry-iso2-codes.ts';
import { describeLensScale, lensDisplay, WORLD_LENS_SCALES } from './world-lens-scales.ts';

export const WORLD_LENSES_KEY = 'world:lenses:v1';
export const WORLD_LENS_INDICATORS_KEY = 'world:lens-indicators:v1';
export const WORLD_LENS_FX_KEY = 'world:lens-fx:v2';
export const WORLD_LENS_STOCKS_KEY = 'world:lens-stocks:v1';
export const WORLD_LENS_COUNTRIES = GEOMETRY_ISO2_CODES;
export const WORLD_LENS_DAY = 86_400_000;
// Include both endpoints of a 90-day comparison.
export const WORLD_LENS_HISTORY_DAYS = 91;

const weo = { name: 'IMF World Economic Outlook via DataMapper', url: 'https://www.imf.org/external/datamapper/datasets/WEO' };
const wdi = { name: 'World Bank World Development Indicators', url: 'https://data.worldbank.org/' };

export const LENS_CATALOG = [
  { id: 'conflict', domain: 'security', label: 'Recorded conflict deaths', metric: 'UCDP best estimate of deaths from organized violence by event location', unit: 'deaths', direction: 'More recorded deaths', cadence: 'UCDP releases', sources: [{ name: 'Uppsala Conflict Data Program GED and Candidate Events', url: 'https://ucdp.uu.se/downloads/' }], method: 'Sum of UCDP best estimates in the 12 months ending on the latest available event date, using the complete uncapped country-day aggregate. A country with no recorded deaths in that window is measured as zero.' },
  { id: 'news-tension', domain: 'security', label: 'Conflict news coverage', metric: 'Seven-day conflict-coded article share minus the preceding seven-day share', unit: 'percentage points', direction: 'Greater increase in conflict coverage', cadence: 'Daily UTC windows', sources: [{ name: 'GDELT 2.0 Events', url: 'https://www.gdeltproject.org/data.html' }], method: 'Compare the conflict-coded share of articles located in each country in two successive seven-day periods. Counts are deduplicated per export cohort. Each week needs all 96 cohorts each day and at least 300 article observations in that country. Changes require both readings to qualify. Measures coverage, including geocoding and classification errors.' },
  { id: 'advisories', domain: 'security', label: 'Travel advisories', metric: 'Highest national travel advisory tier among the US and Australian registers', unit: 'tier', direction: 'More restrictive published advice', cadence: '30 minutes', sources: [{ name: 'US Department of State', url: 'https://travel.state.gov/content/travel/en/traveladvisories/traveladvisories.html/' }, { name: 'Australia Smartraveller', url: 'https://www.smartraveller.gov.au/destinations' }], method: 'Maximum country-level tier on the comparable four-tier US and Australian scales. Regional warnings and other registers use different scales. The date is the snapshot date.' },
  { id: 'designation-stock', domain: 'security', label: 'Sanctions designations', metric: 'Active sanctions list associations with a country', unit: 'designations', direction: 'More recorded list associations', cadence: 'Four hours', sources: [{ name: 'US Treasury OFAC Sanctions List Service', url: 'https://ofac.treasury.gov/sanctions-list-service' }, { name: 'Global Affairs Canada consolidated sanctions list', url: 'https://www.international.gc.ca/world-monde/international_relations-relations_internationales/sanctions/index.aspx?lang=eng' }, { name: 'EU Financial Sanctions Files', url: 'https://www.sanctionsmap.eu/' }, { name: 'UK Sanctions List (FCDO)', url: 'https://www.gov.uk/government/publications/the-uk-sanctions-list' }, { name: 'UN Security Council consolidated list', url: 'https://main.un.org/securitycouncil/en/content/un-sc-consolidated-list' }], method: 'Stock of active OFAC, EU, UK, UN Security Council and Canadian entries attributed to each country. One person on two lists counts twice. OFAC attributes by the address, nationality or flag it publishes. The EU, UK and UN lists attribute a designation to the state a country-specific regime targets, otherwise to the designee nationality or address country. The Canadian list publishes only the regulation, so it counts where that regulation targets one state; its Ukraine, Moldova and thematic (JVCFOR, Hamas, settler violence) listings are not counted. The 7- and 30-day changes compare only readings built from the same lists. Countries without an attributed count are unmeasured.' },
  { id: 'pressure', domain: 'security', label: 'Incoming policy pressure', metric: 'Observed sanctions and tariff impact-link magnitude', unit: 'impact-link points', direction: 'More observed pressure', cadence: '30 minutes', partial: true, sources: [{ name: 'World Monitor impact links', url: '/api/world-overview/v1/get-impact-links' }], method: 'Sum of directed sanctions and tariff link magnitudes with evidence in the previous 30 days. Actors are the US (Federal Register, OFAC), Canada, the EU, the UK and the UN Security Council (new list entries), plus EU anti-dumping and countervailing regulations. Components are observed sums by kind. Coverage follows captured actions.' },
  { id: 'gpr', domain: 'security', label: 'Geopolitical risk', metric: 'Country geopolitical risk index', unit: 'index', direction: 'More geopolitical risk coverage', cadence: 'Monthly', partial: true, sources: [{ name: 'Caldara and Iacoviello GPR', url: 'https://www.matteoiacoviello.com/gpr.htm' }], method: 'Latest monthly country GPR from newspaper articles. Cross-country ranks reflect relative press coverage and use the published index levels.' },
  { id: 'fx-pressure', domain: 'economy', label: 'Currency value', metric: '30-day change in currency value against USD', unit: '%', changeKind: 'own-return', direction: 'Stronger currency against USD', cadence: 'Daily', sources: [{ name: 'Fawaz Ahmed Currency API', url: 'https://github.com/fawazahmed0/exchange-api' }, { name: 'Unicode CLDR currency data', url: 'https://cldr.unicode.org/' }], method: 'Change in the USD price of one unit of local currency over 30 calendar days; positive means the currency strengthened. Shared currencies have the same return. USD users have a measured zero. The 7- and 30-day change is the same measure over that horizon, from the daily rate tables. Aggregated reference rates may differ from rates available locally.' },
  { id: 'stocks', domain: 'economy', label: 'Equity benchmarks', metric: '30-day local benchmark price return', unit: '%', changeKind: 'own-return', direction: 'Higher local index return', cadence: 'Daily', sources: [{ name: 'Yahoo Finance', url: 'https://finance.yahoo.com/' }, { name: 'Moscow Exchange ISS (Russia)', url: 'https://iss.moex.com/iss/reference/' }, { name: 'Tehran Securities Exchange TSETMC (Iran)', url: 'https://www.tsetmc.com/' }], method: 'Local-currency price return for the benchmark between completed daily closes, using the previous session when the 30-day target is a non-trading day. The 7- and 30-day change is the benchmark price return over that horizon. Dividends and FX are excluded. The period of each reading names the provider that supplied it. Where Yahoo returns only the latest quote, the collector keeps its own daily closes and reports once they span 30 days.' },
  { id: 'inflation', domain: 'economy', label: 'Consumer inflation', metric: 'National consumer price index, year-over-year change', unit: '% year-over-year', direction: 'Higher inflation', cadence: 'Monthly', sources: [{ name: 'IMF Consumer Price Index', url: 'https://data.imf.org/en/datasets/IMF.STA:CPI' }], method: 'Latest usable month within 150 days, using national CPI for that month and the same month a year earlier. Negative readings indicate deflation.' },
  { id: 'growth', domain: 'economy', label: 'Economic growth', metric: 'Real GDP growth', unit: '% annual change', direction: 'Higher growth', cadence: 'Annual', sources: [weo], method: 'Prior calendar year, latest WEO vintage. WEO historical estimates may be revised.' },
  { id: 'debt', domain: 'economy', label: 'Public debt', metric: 'General government gross debt', unit: '% of GDP', direction: 'Higher debt ratio', cadence: 'Annual', sources: [weo], method: 'Prior calendar year, latest WEO vintage. A debt stock measure.' },
  { id: 'cycle', domain: 'economy', label: 'Economic cycle', metric: 'OECD composite leading indicator, amplitude adjusted', unit: 'index (100 = trend)', direction: 'Higher relative to trend', cadence: 'Monthly', partial: true, sources: [{ name: 'OECD Composite Leading Indicators', url: 'https://www.oecd.org/en/data/indicators/composite-leading-indicator-cli.html' }], method: 'Latest published country level in the local OECD CLI feed, excluding aggregate areas.' },
  { id: 'trade', domain: 'trade-energy', label: 'Trade openness', metric: 'Goods and services imports plus exports', unit: '% of GDP', direction: 'Higher trade intensity', cadence: 'Annual', sources: [wdi], method: 'WDI NE.TRD.GNFS.ZS. Latest reported year in the last three completed calendar years. The headline measures total trade, with no partner split.' },
  { id: 'fuel-imports', domain: 'trade-energy', label: 'Fuel import share', metric: 'Fuels in merchandise imports', unit: '% of merchandise imports', direction: 'Higher fuel share', cadence: 'Annual', sources: [wdi], method: 'WDI TM.VAL.FUEL.ZS.UN. Latest reported year in the last three completed calendar years. This measures the composition of merchandise imports.' },
  { id: 'industrial', domain: 'trade-energy', label: 'Industrial activity proxy', metric: 'Satellite-observed national tropospheric NO₂ year-over-year change', unit: '%', direction: 'Higher observed NO₂', cadence: 'Daily', sources: [{ name: 'NASA Aura/OMI OMNO2d', url: 'https://doi.org/10.5067/Aura/OMI/DATA3007' }], method: 'Compare the mean of valid days in the latest 56-day window with the matching calendar window one year earlier. Clouds and holidays are filtered by the source method. Weather, traffic, and other emissions also affect NO₂.' },
  { id: 'displacement', domain: 'society', label: 'Refugees abroad', metric: 'Refugees by country of origin', unit: 'people', direction: 'More refugees abroad', cadence: 'Annual', sources: [{ name: 'UNHCR Refugee Data Finder', url: 'https://www.unhcr.org/refugee-statistics/' }], method: 'UNHCR year-end refugee stock aggregated by origin. The absolute count excludes asylum seekers and internally displaced people. UNHCR may suppress small counts.' },
  { id: 'outbreaks', domain: 'society', label: 'WHO outbreak reports', metric: 'WHO Disease Outbreak News notices in 30 days', unit: 'notices', direction: 'More country-coded WHO notices', cadence: 'Daily', partial: true, sources: [{ name: 'WHO Disease Outbreak News', url: 'https://www.who.int/emergencies/disease-outbreak-news' }], method: 'Count recent country-coded WHO notices retained in the local outbreak feed. A single notice may cover several events or countries; the local country coverage reflects its coded destination. Countries without matched notices are unmeasured.' },
  { id: 'earthquakes', domain: 'society', label: 'Recent earthquakes', metric: 'Land-based USGS earthquakes M4.5+ in seven days', unit: 'events', direction: 'More recorded inland epicenters', cadence: '30 minutes', sources: [{ name: 'USGS M4.5+ weekly GeoJSON feed', url: 'https://earthquake.usgs.gov/earthquakes/feed/v1.0/geojson.php' }], method: 'Count epicenters inside the dashboard’s country land polygons in the USGS rolling seven-day feed. Offshore events are excluded. Zero means no matched epicenters in a country with mapped land.' },
] as const;

export type LensId = typeof LENS_CATALOG[number]['id'];
export type LensDomain = typeof LENS_CATALOG[number]['domain'];
export const NEWS_TENSION_MIN_ARTICLES = 300;
/**
 * How a lens measures its 7- and 30-day change. 'archive-delta' (the default) subtracts the reading as it
 * stood then. 'own-return' is for lenses whose level is itself a 30-day return: the change is the source
 * series' own move over the horizon, computed by the collector from the source's daily history.
 */
export type LensChangeKind = 'archive-delta' | 'own-return';
const OWN_RETURN_LEVEL_DAYS = 30;
export const lensChangeKind = (id: string): LensChangeKind => {
  const definition = LENS_CATALOG.find(item => item.id === id);
  return definition && 'changeKind' in definition ? definition.changeKind : 'archive-delta';
};
export type LensReading = [value: number | null, asOf: number, period: string, components?: Record<string, number>, sourceBaseline?: Partial<Record<7 | 30, number>>, sharedSeries?: string, ownReturn?: Partial<Record<7 | 30, number>>];
type MeasuredLensReading = LensReading & [value: number, ...metadata: unknown[]];
type ReadingRun = [date: string, reading?: LensReading];
export type LensReadings = Partial<Record<LensId, Record<string, LensReading>>>;
export type WorldLensArchive = {
  dates: string[];
  /** Set once the FX history holds the change in currency value. Without it, it holds the loss against USD. */
  fxBasis?: 'value';
  lenses: Partial<Record<LensId, Record<string, ReadingRun[]>>>;
};

export const utcDay = (time: number) => new Date(time).toISOString().slice(0, 10);
export const shiftLensDate = (date: string, days: number) => utcDay(Date.parse(date) + days * WORLD_LENS_DAY);

export function readingAt(runs: ReadingRun[] | undefined, date: string): LensReading | undefined {
  if (!runs) return undefined;
  for (let index = runs.length - 1; index >= 0; index--) {
    const [from, reading] = runs[index]!;
    if (from <= date) return reading;
  }
  return undefined;
}

export function measuredLensReading(lens: LensId, reading?: LensReading): reading is MeasuredLensReading {
  return !!reading && Number.isFinite(reading[0]) && (lens !== 'news-tension'
    || ((reading[3]?.currentArticles ?? 0) >= NEWS_TENSION_MIN_ARTICLES
      && (reading[3]?.previousArticles ?? 0) >= NEWS_TENSION_MIN_ARTICLES));
}

export function sharedLensSeries(lens: LensId, reading: LensReading) {
  // FX archives created before the explicit key stored the currency in the period.
  return reading[5] ?? (lens === 'fx-pressure' ? /^([A-Z]{3}) · /.exec(reading[2])?.[1] : undefined);
}

export function sharedLensReadingKey(
  lens: string, series: string | undefined, asOf: number, period: string, value: number, ...comparison: number[]
) {
  return series ? JSON.stringify([lens, series, asOf, period, value, ...comparison]) : undefined;
}

// The FX lens first stored the loss against USD, which is the exact negation of the change in currency value.
function negateRuns(cells: Record<string, ReadingRun[]>): Record<string, ReadingRun[]> {
  const negate = (value: number) => 0 - value; // keeps zero unsigned
  return Object.fromEntries(Object.entries(cells).map(([country, runs]) => [country, runs.map(([date, reading]): ReadingRun => {
    if (!reading) return [date];
    const next: LensReading = [...reading];
    if (next[0] !== null) next[0] = negate(next[0]);
    if (next[4]) next[4] = Object.fromEntries(Object.entries(next[4]).map(([horizon, value]) => [horizon, negate(value)]));
    return [date, next];
  })]));
}

/** Store each changed reading once and preserve explicit gaps. Refreshing today replaces today's state. */
export function publishLensDay(previous: WorldLensArchive | null, readings: LensReadings, date: string): WorldLensArchive {
  const latest = previous?.dates[previous.dates.length - 1];
  if (latest && latest > date) throw new Error('Cannot publish a world lens date before the latest snapshot');
  const cutoff = shiftLensDate(date, 1 - WORLD_LENS_HISTORY_DAYS);
  const dates = [...(previous?.dates.filter(day => day >= cutoff && day < date) ?? []), date];
  const start = dates[0]!;
  const lenses: WorldLensArchive['lenses'] = {};
  for (const { id } of LENS_CATALOG) {
    const stored = previous?.lenses[id] ?? {};
    const prior = id === 'fx-pressure' && previous?.fxBasis !== 'value' ? negateRuns(stored) : stored;
    const current = readings[id] ?? {};
    const cells: Record<string, ReadingRun[]> = {};
    for (const country of new Set([...Object.keys(prior), ...Object.keys(current)])) {
      const runs: ReadingRun[] = [];
      const initial = date === start ? undefined : readingAt(prior[country], start);
      if (initial) runs.push([start, initial]);
      runs.push(...(prior[country]?.filter(([day]) => day > start && day < date) ?? []));
      const next = current[country];
      if (JSON.stringify(runs[runs.length - 1]?.[1]) !== JSON.stringify(next)) runs.push(next ? [date, next] : [date]);
      if (runs.some((run) => run[1])) cells[country] = runs;
    }
    lenses[id] = cells;
  }
  return { dates, fxBasis: 'value', lenses };
}

export function describeLenses(coverages: Partial<Record<LensId, number>>) {
  return LENS_CATALOG.map(({ sources, ...entry }) => {
    // The change definition is shared code, not part of the response schema.
    const { changeKind: _changeKind, ...definition } = { changeKind: undefined, ...entry };
    return {
    ...definition,
    normalization: describeLensScale(definition.id, definition.unit),
    sources: [...sources],
    coverage: coverages[definition.id] ?? 0,
    partial: ('partial' in entry && entry.partial) || (coverages[definition.id] ?? 0) < 100,
    };
  });
}

export function lensPeriod(lens: LensId, reading: LensReading | undefined) {
  if (!reading) return { asOf: 0, period: '' };
  const [, asOf, period] = reading;
  return { asOf, period, ...(measuredLensReading(lens, reading) ? { value: reading[0] } : {}) };
}

export function lensComparisonDates(archive: WorldLensArchive, date: string) {
  const week = shiftLensDate(date, -7);
  const month = shiftLensDate(date, -30);
  return { 7: archive.dates.includes(week) ? week : '', 30: archive.dates.includes(month) ? month : '' };
}

function lensComparisonBaseline(lens: LensId, runs: ReadingRun[], reading: MeasuredLensReading, horizon: 7 | 30, priorDate: string) {
  const prior = priorDate ? readingAt(runs, priorDate) : undefined;
  if (lens === 'news-tension' && horizon === 7 && reading[3]?.baselineArticles !== undefined) {
    const baseline = reading[4]?.[7];
    return reading[3].baselineArticles >= NEWS_TENSION_MIN_ARTICLES && Number.isFinite(baseline) ? baseline : undefined;
  }
  // A list joining or dropping out moves the stock without any designation.
  if (lens === 'designation-stock' && prior && prior[2].split(' · ')[1] !== reading[2].split(' · ')[1]) return undefined;
  const archived = measuredLensReading(lens, prior)
    && (lens !== 'news-tension' || reading[1] - prior[1] === horizon * WORLD_LENS_DAY) ? prior[0] : undefined;
  const baseline = archived ?? (lens === 'news-tension' ? undefined : reading[4]?.[horizon]);
  return Number.isFinite(baseline) ? baseline : undefined;
}

export const lensDelta = (current: number, baseline: number) => Number((current - baseline).toFixed(8));

/** The change a lens shows for a horizon, according to its change definition. */
export function lensComparisonChange(lens: LensId, runs: ReadingRun[], reading: MeasuredLensReading, horizon: 7 | 30, priorDate: string) {
  if (lensChangeKind(lens) === 'own-return') {
    // Readings archived before the collectors recorded moves still know their own level window.
    const move = reading[6]?.[horizon] ?? (horizon === OWN_RETURN_LEVEL_DAYS ? reading[0] : undefined);
    return Number.isFinite(move) ? move : undefined;
  }
  const baseline = lensComparisonBaseline(lens, runs, reading, horizon, priorDate);
  return baseline === undefined ? undefined : lensDelta(reading[0], baseline);
}

/** Rank by raw value, even when outliers have the same clamped display score. */
export function rankLens(archive: WorldLensArchive, lens: LensId, date: string) {
  const cells = archive.lenses[lens] ?? {};
  const measured = Object.entries(cells).flatMap(([country, runs]) => {
    const reading = readingAt(runs, date);
    return measuredLensReading(lens, reading) ? [{ country, reading }] : [];
  }).sort((a, b) => b.reading[0] - a.reading[0] || a.country.localeCompare(b.country));
  const prior = lensComparisonDates(archive, date);
  const result = [];
  for (let start = 0; start < measured.length;) {
    const value = measured[start]!.reading[0];
    let end = start + 1;
    while (measured[end]?.reading[0] === value) end++;
    const display = lensDisplay(lens, value);
    const unranked = value === 0 && WORLD_LENS_SCALES[lens].kind === 'count';
    for (const { country, reading } of measured.slice(start, end)) {
      result.push({
        country,
        ...lensPeriod(lens, reading),
        sharedSeries: sharedLensSeries(lens, reading),
        display,
        ...(unranked ? {} : { rank: start + 1 }),
        ...changeField('change7d', lensComparisonChange(lens, cells[country]!, reading, 7, prior[7])),
        ...changeField('change30d', lensComparisonChange(lens, cells[country]!, reading, 30, prior[30])),
        components: reading[3] ?? {},
      });
    }
    start = end;
  }
  return result;
}

function changeField<K extends 'change7d' | 'change30d'>(field: K, change: number | undefined) {
  return change === undefined ? {} : { [field]: change } as Record<K, number>;
}
