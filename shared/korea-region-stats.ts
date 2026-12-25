/**
 * Regional statistics of the 지역 통계 tab (design: docs/superpowers/specs/2026-12-25-region-stats-design.md):
 * reading the agencies' CSV files, joining them onto the current regions, checking them and computing the indicators.
 * Pure: no network, no file system, no clock. Fetching and storage are in
 * server/worldmonitor/infrastructure/v1/region-stats-collect.ts.
 *
 * What is stored is counts, not ratios, so that 시도 and national figures are always ratios of sums.
 */
import { cityOf, KOREA_CITIES, KOREA_SGG, KOREA_SIDO } from './korea-regions.ts';

/** The monthly resident-registration tables. */
export const MONTHLY_TABLES = ['age', 'house', 'single', 'birth', 'death'] as const;
export type MonthlyTable = (typeof MONTHLY_TABLES)[number];
export type AnnualTable = 'accident' | 'crime';

/**
 * Counts by code (2 digits 시도, 5 digits 시군구 or city). Columns:
 * age [인구, 0~9, 0~14, 20~39, 65+], house [인구, 세대], single [세대, 1인세대], birth and death [건],
 * accident [사고, 사망자], crime [발생].
 */
export type Counts = Record<string, number[]>;

export interface RegionStatsData {
  version: 1;
  /** `YYYY-MM` to the tables that passed their checks for that month. */
  months: Record<string, Partial<Record<MonthlyTable, Counts>>>;
  annual: Partial<Record<AnnualTable, { year: string; counts: Counts; receivedAt: number }>>;
  /** When anything was last added, epoch ms. */
  receivedAt: number;
}

export const emptyRegionStats = (): RegionStatsData => ({ version: 1, months: {}, annual: {}, receivedAt: 0 });

/** The first month the tab shows. */
export const FIRST_SHOWN_MONTH = '2024-11';
/** The year of the annual files (도로교통공단, 경찰청). */
export const ANNUAL_YEAR = '2025';
/** The month whose population is the denominator of the annual rates. */
export const ANNUAL_POPULATION_MONTH = `${ANNUAL_YEAR}-12`;

export function addMonths(month: string, offset: number): string {
  const date = new Date(Date.UTC(Number(month.slice(0, 4)), Number(month.slice(5)) - 1 + offset, 1));
  return date.toISOString().slice(0, 7);
}

export function monthRange(from: string, to: string): string[] {
  const months: string[] = [];
  for (let month = from; month <= to; month = addMonths(month, 1)) months.push(month);
  return months;
}

/**
 * The oldest month each table is wanted from: 12 months before the first shown one for population (the yearly
 * change) and 11 for births and deaths (the 12-month sum).
 */
export const TABLE_FIRST_MONTH: Record<MonthlyTable, string> = {
  age: FIRST_SHOWN_MONTH,
  house: addMonths(FIRST_SHOWN_MONTH, -12),
  single: FIRST_SHOWN_MONTH,
  birth: addMonths(FIRST_SHOWN_MONTH, -11),
  death: addMonths(FIRST_SHOWN_MONTH, -11),
};

/** The newest month 행정안전부 should have published: last month from the 1st at 12:00 KST, the one before until then. */
export function dueMonth(now: number): string {
  const kst = new Date(now + 9 * 60 * 60 * 1000);
  const published = kst.getUTCDate() > 1 || kst.getUTCHours() >= 12;
  return addMonths(kst.toISOString().slice(0, 7), published ? -1 : -2);
}

// --- Regions that did not always exist -------------------------------------------------------------------------------

interface RegionBreak {
  readonly since: string;
  readonly codes: readonly string[];
  readonly reason: string;
}

export const REGION_BREAKS: readonly RegionBreak[] = [
  {
    since: '2026-07',
    codes: ['28125', '28155', '28275', '28290'],
    reason: '2026년 7월 인천 행정구역 개편으로 신설되어 이전 구역과 이어 비교할 수 없습니다.',
  },
  {
    since: '2026-02',
    codes: ['41591', '41593', '41595', '41597'],
    reason: '2026년 2월 화성시에 구가 설치되어 이전과 비교할 수 없습니다.',
  },
  {
    since: '2024-01',
    codes: ['41192', '41194', '41196'],
    reason: '2024년 1월 부천시에 구가 다시 설치되어 이전과 비교할 수 없습니다.',
  },
];

export const ANNUAL_BREAK_REASON = `${ANNUAL_YEAR}년 자료는 개편 전 구역이라 표시할 수 없습니다.`;

/** Why `code` has nothing comparable in `month`, or '' when it existed then. */
export function breakReason(code: string, month: string): string {
  return REGION_BREAKS.find((entry) => month < entry.since && entry.codes.includes(code))?.reason ?? '';
}

// --- Reading CSV -----------------------------------------------------------------------------------------------------

/** data.go.kr and jumin serve CP949, whatever their headers say; a UTF-8 file is accepted too. */
export function decodeKorean(bytes: Uint8Array): string {
  try {
    return new TextDecoder('utf-8', { fatal: true }).decode(bytes);
  } catch {
    return new TextDecoder('euc-kr').decode(bytes);
  }
}

export function parseCsv(text: string): string[][] {
  const rows: string[][] = [];
  let row: string[] = [];
  let field = '';
  let quoted = false;
  for (let i = 0; i < text.length; i += 1) {
    const char = text[i];
    if (quoted) {
      if (char !== '"') field += char;
      else if (text[i + 1] === '"') { field += '"'; i += 1; }
      else quoted = false;
    } else if (char === '"') quoted = true;
    else if (char === ',') { row.push(field); field = ''; }
    else if (char === '\n') { row.push(field); rows.push(row); row = []; field = ''; }
    else if (char !== '\r') field += char;
  }
  if (field || row.length) rows.push([...row, field]);
  return rows.filter((entry) => entry.some((value) => value !== ''));
}

const toNumber = (text: string | undefined): number | null => {
  const clean = (text ?? '').replace(/,/g, '').trim();
  return /^-?\d+$/.test(clean) ? Number(clean) : null;
};

/** One line of an agency table for one month: a 10-digit code, the agency's name and the counts. */
export interface SourceRow {
  readonly code: string;
  readonly name: string;
  readonly values: number[];
}

const band = (from: number, to: number): string[] => {
  const names: string[] = [];
  for (let age = from; age <= to; age += 5) names.push(age === 100 ? '계_100세 이상' : `계_${age}~${age + 4}세`);
  return names;
};

/** Each stored column is the sum of these source columns. */
const COLUMNS: Record<MonthlyTable, readonly (readonly string[])[]> = {
  age: [['계_총인구수'], band(0, 5), band(0, 10), band(20, 35), band(65, 100)],
  house: [['총인구수'], ['세대수']],
  single: [['전체세대'], ['1인세대']],
  birth: [['계']],
  death: [['계']],
};

/** Reads a jumin.mois.go.kr CSV: one column group per month. A month with a blank cell in a row has no line for it. */
export function parseJuminCsv(table: MonthlyTable, text: string): Map<string, SourceRow[]> {
  const [header = [], ...lines] = parseCsv(text);
  if (header[0] !== '행정구역') throw new Error(`${table}: not a jumin table`);
  const columnsByMonth = new Map<string, Map<string, number>>();
  header.forEach((label, index) => {
    const match = /^(\d{4})년(\d{2})월_(.+)$/.exec(label);
    if (!match) return;
    const month = `${match[1]}-${match[2]}`;
    if (!columnsByMonth.has(month)) columnsByMonth.set(month, new Map());
    columnsByMonth.get(month)?.set(match[3] as string, index);
  });
  const months = new Map<string, SourceRow[]>();
  for (const [month, columns] of columnsByMonth) {
    const indexes = COLUMNS[table].map((names) => names.map((name) => {
      const index = columns.get(name);
      if (index === undefined) throw new Error(`${table}: column ${name} is missing for ${month}`);
      return index;
    }));
    const rows: SourceRow[] = [];
    for (const line of lines) {
      const place = /^(.*?)\s*\((\d{10})\)\s*$/.exec(line[0] ?? '');
      if (!place) throw new Error(`${table}: a row has no region code`);
      const values = indexes.map((group) => {
        const parts = group.map((index) => toNumber(line[index]));
        return parts.some((part) => part === null) ? null : (parts as number[]).reduce((sum, part) => sum + part, 0);
      });
      if (values.some((value) => value === null)) continue;
      rows.push({ code: place[2] as string, name: (place[1] as string).replace(/\s+/g, ' '), values: values as number[] });
    }
    months.set(month, rows);
  }
  return months;
}

/**
 * Reads data.go.kr 15097972 (one line per 읍면동, one column per year of age) into the same lines as the jumin age
 * table: 시군구, cities and 시도 summed here.
 */
export function parseAdminDongCsv(text: string): { month: string; rows: SourceRow[] } {
  const [header = [], ...lines] = parseCsv(text);
  const at = (name: string): number => {
    const index = header.indexOf(name);
    if (index < 0) throw new Error(`dong table: column ${name} is missing`);
    return index;
  };
  const [codeAt, monthAt, totalAt, sidoAt, sggAt] = ['행정기관코드', '기준연월', '계', '시도명', '시군구명'].map(at) as [number, number, number, number, number];
  const ages: [number, number][] = [];
  header.forEach((label, index) => {
    const match = /^(\d+)세(?:이상)?\s*(?:남자|여자)$/.exec(label);
    if (match) ages.push([Number(match[1]), index]);
  });
  if (ages.length < 200) throw new Error('dong table: age columns are missing');
  const month = (lines[0]?.[monthAt] ?? '').slice(0, 7);
  const sums = new Map<string, SourceRow>();
  const add = (code: string, name: string, values: number[]) => {
    const found = sums.get(code);
    if (!found) sums.set(code, { code, name, values: [...values] });
    else values.forEach((value, i) => { found.values[i] = (found.values[i] ?? 0) + value; });
  };
  for (const line of lines) {
    const code = line[codeAt] ?? '';
    const total = toNumber(line[totalAt]);
    if (!/^\d{10}$/.test(code) || total === null || (line[monthAt] ?? '').slice(0, 7) !== month) {
      throw new Error('dong table: a row cannot be read');
    }
    const values = [total, 0, 0, 0, 0];
    for (const [age, index] of ages) {
      const count = toNumber(line[index]) ?? 0;
      if (age <= 9) values[1] = (values[1] as number) + count;
      if (age <= 14) values[2] = (values[2] as number) + count;
      if (age >= 20 && age <= 39) values[3] = (values[3] as number) + count;
      if (age >= 65) values[4] = (values[4] as number) + count;
    }
    const sido = line[sidoAt] ?? '';
    const sgg = line[sggAt] || sido;
    const sggCode = code.slice(0, 5);
    add(`${code.slice(0, 2)}00000000`, sido, values);
    add(`${sggCode}00000`, `${sido} ${sgg}`, values);
    const city = cityOf(sggCode);
    if (city) add(`${city}00000`, `${sido} ${KOREA_CITIES.get(city)}`, values);
  }
  return { month, rows: [...sums.values()] };
}

// --- Joining onto the current regions --------------------------------------------------------------------------------

/** 시도 codes that changed: 광주 and 전남 merged, 강원 and 전북 were renumbered. */
const SIDO_SUCCESSOR: Record<string, string> = { '29': '12', '46': '12', '42': '51', '45': '52' };

const SGG_BY_SIDO_AND_NAME = new Map<string, string>(
  [...KOREA_SGG, ...KOREA_CITIES].map(([code, name]) => [`${code.slice(0, 2)} ${name}`, code]),
);

const addInto = (counts: Counts, code: string, values: readonly number[]): void => {
  const found = counts[code];
  counts[code] = found ? found.map((value, i) => value + (values[i] ?? 0)) : [...values];
};

const POPULATION_TABLES: ReadonlySet<MonthlyTable> = new Set(['age', 'house']);
const CITY_ONLY_TABLES: ReadonlySet<MonthlyTable> = new Set(['single', 'birth', 'death']);

/**
 * Joins one month of one table onto the current codes and checks it. Throws, naming the region, when the lines do not
 * add up to the 시도 lines or a region that existed is missing: a partial answer must not be stored.
 */
export function joinMonth(table: MonthlyTable, month: string, rows: readonly SourceRow[]): Counts {
  const counts: Counts = {};
  const sidoLines: Counts = {};
  /** Sum of the lines that make up each 시도, including old regions that no current one succeeds. */
  const leafSums: Counts = {};
  const cityLines: Counts = {};
  const childSeen = new Set<string>();
  for (const { code, name, values } of rows) {
    if (code === '1000000000') continue;
    const oldSido = code.slice(0, 2);
    const sido = SIDO_SUCCESSOR[oldSido] ?? oldSido;
    // A 출장소 line, and a region that did not exist, hold no people. A month with no births is a real zero.
    if (POPULATION_TABLES.has(table) && values[0] === 0) continue;
    if (code.endsWith('00000000')) { addInto(sidoLines, sido, values); continue; }
    let region = code.slice(0, 5);
    if (!KOREA_SGG.has(region) && !KOREA_CITIES.has(region)) {
      region = SIDO_SUCCESSOR[oldSido] ? SGG_BY_SIDO_AND_NAME.get(`${sido} ${name.split(' ').slice(1).join('')}`) ?? '' : '';
    }
    if (KOREA_CITIES.has(region)) { addInto(cityLines, region, values); continue; }
    addInto(leafSums, sido, values);
    if (!region) continue;
    addInto(counts, region, values);
    const city = cityOf(region);
    if (city) childSeen.add(city);
  }
  for (const [city, values] of Object.entries(cityLines)) {
    counts[city] = values;
    // Before its 구 existed, and in the tables that list no 구, the city line is the leaf.
    if (!childSeen.has(city)) addInto(leafSums, city.slice(0, 2), values);
  }

  const cityOnly = CITY_ONLY_TABLES.has(table);
  const expected = [...KOREA_SGG.keys()].filter((code) => !breakReason(code, month) && !(cityOnly && cityOf(code)));
  for (const city of KOREA_CITIES.keys()) expected.push(city);
  const missing = expected.filter((code) => !counts[code]);
  if (missing.length > 0) throw new Error(`${table} ${month}: ${missing.length} regions missing (${missing.slice(0, 3).join(', ')})`);
  for (const { code } of KOREA_SIDO) {
    const line = sidoLines[code];
    const sum = leafSums[code];
    if (!line || !sum) throw new Error(`${table} ${month}: 시도 ${code} is missing`);
    if (line.some((value, i) => value !== sum[i])) throw new Error(`${table} ${month}: 시군구 do not add up to 시도 ${code}`);
    counts[code] = line;
  }
  return counts;
}

/**
 * Adds one table's months to `data`, all or none. Population in the two population tables must agree; `receivedAt`
 * is the caller's clock.
 */
export function addMonthlyRows(data: RegionStatsData, table: MonthlyTable, months: ReadonlyMap<string, readonly SourceRow[]>, receivedAt: number): void {
  const joined = [...months].map(([month, rows]) => {
    const counts = joinMonth(table, month, rows);
    const other = table === 'age' ? data.months[month]?.house : table === 'house' ? data.months[month]?.age : undefined;
    for (const [code, values] of Object.entries(other ?? {})) {
      if (counts[code] && counts[code]?.[0] !== values[0]) throw new Error(`${table} ${month}: population of ${code} differs between tables`);
    }
    return [month, counts] as const;
  });
  for (const [month, counts] of joined) data.months[month] = { ...data.months[month], [table]: counts };
  data.receivedAt = Math.max(data.receivedAt, receivedAt);
}

// --- Annual files ----------------------------------------------------------------------------------------------------

/** 시도 as the annual files write them, by how the word starts. */
const ANNUAL_SIDO: readonly (readonly [string, string])[] = [
  ['전남광주', '12'], ['서울', '11'], ['부산', '26'], ['대구', '27'], ['인천', '28'], ['광주', '12'], ['대전', '30'], ['울산', '31'],
  ['세종', '36'], ['경기', '41'], ['강원', '51'], ['충북', '43'], ['충남', '44'], ['전북', '52'], ['전남', '12'], ['경북', '47'],
  ['경남', '48'], ['제주', '50'],
];
/** 인천 districts that were split or merged in 2026; their figures count towards 인천 only. */
const DISSOLVED = new Set(['28 중구', '28 동구', '28 서구']);
const NAME_ALIASES: Record<string, string> = { '26 진구': '부산진구' };

/** The current code of a region name, '' for a dissolved 인천 district, null when the name is not known. */
export function annualRegionCode(sidoName: string, name: string): { sido: string; region: string } | null {
  const sido = ANNUAL_SIDO.find(([prefix]) => sidoName.startsWith(prefix))?.[1];
  if (!sido) return null;
  if (sido === '36') return { sido, region: '36110' };
  const key = `${sido} ${name}`;
  if (DISSOLVED.has(key)) return { sido, region: '' };
  const region = SGG_BY_SIDO_AND_NAME.get(`${sido} ${NAME_ALIASES[key] ?? name}`);
  return region ? { sido, region } : null;
}

function joinAnnual(table: AnnualTable, lines: readonly { sidoName: string; name: string; values: number[] }[]): Counts {
  const counts: Counts = {};
  for (const { sidoName, name, values } of lines) {
    const place = annualRegionCode(sidoName, name);
    if (!place) throw new Error(`${table}: unknown region ${sidoName} ${name}`);
    addInto(counts, place.sido, values);
    if (place.region) addInto(counts, place.region, values);
  }
  const newSince2026 = new Set(REGION_BREAKS.filter((entry) => entry.since > ANNUAL_POPULATION_MONTH).flatMap((entry) => entry.codes));
  const expected = [...KOREA_SGG.keys()].filter((code) => !cityOf(code) && !newSince2026.has(code));
  const missing = [...expected, ...KOREA_CITIES.keys(), ...KOREA_SIDO.map((sido) => sido.code)].filter((code) => !counts[code]);
  if (missing.length > 0) throw new Error(`${table}: ${missing.length} regions missing (${missing.slice(0, 3).join(', ')})`);
  return counts;
}

/** 도로교통공단 15070297: 시도, 시군구, 사고건수, 사망자수, … */
export function parseAccidentCsv(text: string): Counts {
  const [header = [], ...lines] = parseCsv(text);
  if (header[0] !== '시도' || header[2] !== '사고건수' || header[3] !== '사망자수') throw new Error('accident: unexpected columns');
  return joinAnnual('accident', lines.map((line) => {
    const accidents = toNumber(line[2]);
    const deaths = toNumber(line[3]);
    if (accidents === null || deaths === null) throw new Error('accident: a row cannot be read');
    return { sidoName: line[0] ?? '', name: line[1] ?? '', values: [accidents, deaths] };
  }));
}

/** 경찰청 3074462: one row per offence, one column per region (`서울 종로구`), plus columns for abroad. */
export function parseCrimeCsv(text: string): Counts {
  const [header = [], ...lines] = parseCsv(text);
  if (header[0] !== '범죄대분류' || lines.length < 10) throw new Error('crime: unexpected table');
  const columns = header.map((label, index) => ({ label: label.trim(), index })).slice(2)
    .filter(({ label }) => !/^(외국|국외|기타|도시이외)/.test(label));
  return joinAnnual('crime', columns.map(({ label, index }) => {
    const [sidoName = '', ...rest] = label.split(/\s+/);
    const total = lines.reduce((sum, line) => {
      const value = toNumber(line[index]);
      if (value === null) throw new Error(`crime: a cell of ${label} cannot be read`);
      return sum + value;
    }, 0);
    return { sidoName, name: rest.join(''), values: [total] };
  }));
}

export function addAnnualCounts(data: RegionStatsData, table: AnnualTable, counts: Counts, receivedAt: number): void {
  data.annual[table] = { year: ANNUAL_YEAR, counts, receivedAt };
  data.receivedAt = Math.max(data.receivedAt, receivedAt);
}

// --- Indicators ------------------------------------------------------------------------------------------------------

export type IndicatorKind = 'change' | 'level' | 'ratio';

export interface RegionIndicator {
  readonly id: string;
  readonly name: string;
  readonly group: string;
  readonly unit: string;
  readonly kind: IndicatorKind;
  /** The unit of `count`, the number behind the value. */
  readonly countUnit: string;
  /** 1인 세대, births, deaths, accidents and crime: a 구 of a city carries the whole city's value. */
  readonly cityLevel: boolean;
  readonly annual: boolean;
  readonly meaning: string;
  readonly limits: string;
  readonly source: string;
  readonly publication: string;
}

const RESIDENTS = '행정안전부 주민등록 인구통계';
const MONTHLY = '매월 1일 12시 이후 전월분 공표';
const NO_FOREIGNERS = '외국인은 포함되지 않습니다.';
const REGISTERED = '출생등록·사망말소 신고 기준이라 통계청 인구동태통계와 다릅니다.';

function indicator(
  id: string, name: string, group: string, unit: string, kind: IndicatorKind, countUnit: string, meaning: string, limits: string,
  source = RESIDENTS, publication = MONTHLY, flags: { cityLevel?: boolean; annual?: boolean } = {},
): RegionIndicator {
  return { id, name, group, unit, kind, countUnit, meaning, limits, source, publication, cityLevel: flags.cityLevel === true, annual: flags.annual === true };
}

const yearly = { cityLevel: true, annual: true };
const rolling = { cityLevel: true };

export const REGION_INDICATORS: readonly RegionIndicator[] = [
  indicator('population_change', '인구 증감률', '인구', '%', 'change', '명', '전년 같은 달보다 주민등록 인구가 얼마나 늘거나 줄었는지입니다.', NO_FOREIGNERS),
  indicator('population', '인구', '인구', '명', 'level', '명', '그 달 말 주민등록 인구입니다.', NO_FOREIGNERS),
  indicator('age_65_plus', '65세 이상 비율', '연령', '%', 'ratio', '명', '주민등록 인구 가운데 65세 이상의 비율입니다.', NO_FOREIGNERS),
  indicator('age_0_14', '0~14세 비율', '연령', '%', 'ratio', '명', '주민등록 인구 가운데 0~14세의 비율입니다.', NO_FOREIGNERS),
  indicator('age_20_39', '20~39세 비율', '연령', '%', 'ratio', '명', '주민등록 인구 가운데 20~39세의 비율입니다.', NO_FOREIGNERS),
  indicator('households', '세대 수', '세대', '세대', 'level', '세대', '주민등록 세대 수입니다.', '주민등록표의 세대라 실제로 함께 사는 가구와 다를 수 있습니다.'),
  indicator('persons_per_household', '세대당 인구', '세대', '명', 'ratio', '명', '주민등록 인구를 세대 수로 나눈 값입니다.', '주민등록표의 세대 기준입니다.'),
  indicator('single_household_share', '1인 세대 비율', '세대', '%', 'ratio', '세대', '전체 세대 가운데 구성원이 한 명인 세대의 비율입니다.', '주민등록 기준이라 실제 1인 가구(인구총조사)와 다릅니다.', RESIDENTS, MONTHLY, { cityLevel: true }),
  indicator('births', '출생', '출생·사망', '1천 명당', 'ratio', '명', '최근 12개월 출생등록 합계를 그 달 인구 1천 명당으로 나타낸 값입니다.', REGISTERED, RESIDENTS, MONTHLY, rolling),
  indicator('deaths', '사망', '출생·사망', '1천 명당', 'ratio', '명', '최근 12개월 사망말소 합계를 그 달 인구 1천 명당으로 나타낸 값입니다.', `${REGISTERED} 고령 인구가 많은 곳이 높게 나옵니다.`, RESIDENTS, MONTHLY, rolling),
  indicator('natural_change', '출생−사망', '출생·사망', '1천 명당', 'change', '명', '최근 12개월 출생에서 사망을 뺀 수를 그 달 인구 1천 명당으로 나타낸 값입니다.', `${REGISTERED} 이사로 인한 증감은 들어 있지 않습니다.`, RESIDENTS, MONTHLY, rolling),
  indicator('traffic_deaths', '교통사고 사망자', '안전', '10만 명당', 'ratio', '명', `${ANNUAL_YEAR}년 교통사고 사망자를 인구 10만 명당으로 나타낸 값입니다.`, `사고가 난 곳 기준입니다. 인구는 ${ANNUAL_YEAR}년 12월 주민등록 인구입니다. 통행량이 많고 인구가 적은 곳은 높게 나옵니다.`, '한국도로교통공단 시도 시군구별 교통사고 통계', '연 1회 공표', yearly),
  indicator('traffic_accidents', '교통사고 건수', '안전', '10만 명당', 'ratio', '건', `${ANNUAL_YEAR}년 교통사고 건수를 인구 10만 명당으로 나타낸 값입니다.`, `사고가 난 곳 기준입니다. 인구는 ${ANNUAL_YEAR}년 12월 주민등록 인구입니다.`, '한국도로교통공단 시도 시군구별 교통사고 통계', '연 1회 공표', yearly),
  indicator('crimes', '범죄 발생', '안전', '10만 명당', 'ratio', '건', `${ANNUAL_YEAR}년 경찰에 접수된 범죄 발생 건수를 인구 10만 명당으로 나타낸 값입니다.`, `발생지 기준이라 유동인구가 많은 도심·관광지가 높게 나옵니다. 거주자의 위험을 뜻하지 않습니다. 인구는 ${ANNUAL_YEAR}년 12월 주민등록 인구입니다.`, '경찰청 범죄 발생 지역별 통계', '연 1회 공표', yearly),
];

export const indicatorById = (id: string): RegionIndicator | undefined => REGION_INDICATORS.find((entry) => entry.id === id);

/** `city` is a value that belongs to the whole city of a 구. */
export type PointState = 'value' | 'no_data' | 'not_comparable' | 'city';

export interface RegionPoint {
  readonly value: number;
  readonly count: number;
  readonly state: PointState;
  /** Why the state is not `value`; may be empty for `no_data`. */
  readonly reason: string;
}

const NO_DATA: RegionPoint = { value: 0, count: 0, state: 'no_data', reason: '' };
const found = (value: number, count: number): RegionPoint => ({ value, count, state: 'value', reason: '' });
const notComparable = (reason: string): RegionPoint => ({ value: 0, count: 0, state: 'not_comparable', reason });
const round = (value: number): number => Math.round(value * 10_000) / 10_000;
const ratio = (numerator: number, denominator: number, scale: number): RegionPoint =>
  denominator > 0 ? found(round((numerator / denominator) * scale), numerator) : NO_DATA;

export const NATION_CODE = '00';

/** The national count is the sum of the 16 시도. */
function countsOf(counts: Counts | undefined, code: string): number[] | undefined {
  if (!counts) return undefined;
  if (code !== NATION_CODE) return counts[code];
  const total: Counts = {};
  for (const sido of KOREA_SIDO) {
    const values = counts[sido.code];
    if (!values) return undefined;
    addInto(total, NATION_CODE, values);
  }
  return total[NATION_CODE];
}

/** Months every table has, oldest first; only these are shown. */
export function shownMonths(data: RegionStatsData): string[] {
  return Object.keys(data.months)
    .filter((month) => month >= FIRST_SHOWN_MONTH && MONTHLY_TABLES.every((table) => data.months[month]?.[table]))
    .sort();
}

export function indicatorPeriods(data: RegionStatsData, entry: RegionIndicator): string[] {
  if (!entry.annual) return shownMonths(data);
  const table = entry.id === 'crimes' ? 'crime' : 'accident';
  return data.annual[table] && data.months[ANNUAL_POPULATION_MONTH]?.house ? [data.annual[table].year] : [];
}

const counted = (data: RegionStatsData, table: MonthlyTable, month: string, code: string): number[] | undefined =>
  countsOf(data.months[month]?.[table], code);

function annualPoint(data: RegionStatsData, entry: RegionIndicator, code: string): RegionPoint {
  const file = data.annual[entry.id === 'crimes' ? 'crime' : 'accident'];
  if (!file) return NO_DATA;
  const values = countsOf(file.counts, code);
  if (!values) return breakReason(code, ANNUAL_POPULATION_MONTH) ? notComparable(ANNUAL_BREAK_REASON) : NO_DATA;
  const people = counted(data, 'house', ANNUAL_POPULATION_MONTH, code)?.[0];
  if (people === undefined) return NO_DATA;
  return ratio(values[entry.id === 'traffic_deaths' ? 1 : 0] ?? 0, people, 100_000);
}

/** The 12 months ending with `month`, for births, deaths or their difference. */
function rollingPoint(data: RegionStatsData, entry: RegionIndicator, code: string, month: string): RegionPoint {
  const source = cityOf(code) || code;
  let births = 0;
  let deaths = 0;
  for (const each of monthRange(addMonths(month, -11), month)) {
    // A region that did not exist in one of the months has no 12-month figure of its own.
    const reason = breakReason(source, each);
    if (reason) return notComparable(reason);
    const born = counted(data, 'birth', each, source)?.[0];
    const died = counted(data, 'death', each, source)?.[0];
    if (born === undefined || died === undefined) return NO_DATA;
    births += born;
    deaths += died;
  }
  const people = counted(data, 'house', month, source)?.[0];
  if (people === undefined) return NO_DATA;
  const number = entry.id === 'births' ? births : entry.id === 'deaths' ? deaths : births - deaths;
  return ratio(number, people, 1_000);
}

function monthlyPoint(data: RegionStatsData, entry: RegionIndicator, code: string, month: string): RegionPoint {
  if (entry.id === 'births' || entry.id === 'deaths' || entry.id === 'natural_change') return rollingPoint(data, entry, code, month);
  const age = () => counted(data, 'age', month, code);
  const house = () => counted(data, 'house', month, code);
  switch (entry.id) {
    case 'population': {
      const values = house();
      return values ? found(values[0] as number, values[0] as number) : NO_DATA;
    }
    case 'population_change': {
      const now = house()?.[0];
      const then = counted(data, 'house', addMonths(month, -12), code)?.[0];
      if (now === undefined) return NO_DATA;
      if (then === undefined) {
        const reason = breakReason(code, addMonths(month, -12));
        return reason ? notComparable(reason) : NO_DATA;
      }
      return { ...ratio(now - then, then, 100), count: now - then };
    }
    case 'households': {
      const values = house();
      return values ? found(values[1] as number, values[1] as number) : NO_DATA;
    }
    case 'persons_per_household': {
      const values = house();
      return values ? ratio(values[0] as number, values[1] as number, 1) : NO_DATA;
    }
    case 'single_household_share': {
      // Published for whole cities only; `code` is the city for a 구.
      const values = counted(data, 'single', month, code);
      return values ? ratio(values[1] as number, values[0] as number, 100) : NO_DATA;
    }
    default: {
      const column = { age_0_14: 2, age_20_39: 3, age_65_plus: 4 }[entry.id];
      const values = age();
      return values && column !== undefined ? ratio(values[column] as number, values[0] as number, 100) : NO_DATA;
    }
  }
}

/** One region at one period: `YYYY-MM`, or the year for an annual indicator. */
export function regionPoint(data: RegionStatsData, entry: RegionIndicator, code: string, period: string): RegionPoint {
  const compute = (source: string): RegionPoint => entry.annual ? annualPoint(data, entry, source) : monthlyPoint(data, entry, source, period);
  // A 구 carries its city's figure, which runs through the months before the 구 existed.
  const city = entry.cityLevel ? cityOf(code) : '';
  if (city) {
    const point = compute(city);
    return point.state === 'value' ? { ...point, state: 'city', reason: `${KOREA_CITIES.get(city)} 전체 값입니다.` } : point;
  }
  // A 구 or a new district that did not exist yet is not the same thing as missing data.
  const gone = breakReason(code, entry.annual ? ANNUAL_POPULATION_MONTH : period);
  if (gone) return notComparable(entry.annual ? ANNUAL_BREAK_REASON : gone);
  return compute(code);
}

export type RegionLevel = 'sido' | 'sgg' | 'city';

export interface RegionEntry {
  readonly code: string;
  readonly name: string;
  readonly level: RegionLevel;
  /** The 시도 code of a 시군구 or city, '' for a 시도. */
  readonly parentCode: string;
  /** The city of a 구, else ''. */
  readonly cityCode: string;
}

export const REGION_ENTRIES: readonly RegionEntry[] = [
  ...KOREA_SIDO.map(({ code, name }): RegionEntry => ({ code, name, level: 'sido', parentCode: '', cityCode: '' })),
  ...[...KOREA_SGG].map(([code, name]): RegionEntry => ({ code, name, level: 'sgg', parentCode: code.slice(0, 2), cityCode: cityOf(code) })),
  ...[...KOREA_CITIES].map(([code, name]): RegionEntry => ({ code, name, level: 'city', parentCode: code.slice(0, 2), cityCode: '' })),
];

const ENTRY_BY_CODE = new Map(REGION_ENTRIES.map((entry) => [entry.code, entry]));
export const regionEntry = (code: string): RegionEntry | undefined => ENTRY_BY_CODE.get(code);

/**
 * The regions ranked against `region`: the 16 시도, or all 시군구, where a city counts once for a city-level
 * indicator (and a city ranks among them).
 */
function peers(entry: RegionIndicator, region: RegionEntry): RegionEntry[] {
  if (region.level === 'sido') return REGION_ENTRIES.filter((other) => other.level === 'sido');
  const byCity = entry.cityLevel || region.level === 'city';
  return REGION_ENTRIES.filter((other) => byCity
    ? (other.level === 'sgg' && !other.cityCode) || other.level === 'city'
    : other.level === 'sgg');
}

/** Rank from the largest value (1) among the peers that have one; 0 when the region has no value. */
export function regionRank(data: RegionStatsData, entry: RegionIndicator, code: string, period: string): { rank: number; rankOf: number } {
  const region = regionEntry(code);
  if (!region) return { rank: 0, rankOf: 0 };
  const ranked = entry.cityLevel && region.cityCode ? (regionEntry(region.cityCode) as RegionEntry) : region;
  const values = peers(entry, ranked)
    .map((other) => regionPoint(data, entry, other.code, period))
    .filter((point) => point.state === 'value')
    .map((point) => point.value);
  const own = regionPoint(data, entry, ranked.code, period);
  return { rank: own.state === 'value' ? values.filter((value) => value > own.value).length + 1 : 0, rankOf: values.length };
}
