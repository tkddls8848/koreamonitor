/**
 * The KOSIS tables of the 지역 통계 tab: what is asked, and how each table's own region codes are matched onto the
 * current 시도, 시군구 and cities. Pure: no network, no key, no clock. Fetching is in
 * server/worldmonitor/infrastructure/v1/region-stats-kosis-collect.ts, computing in korea-region-stats.ts.
 *
 * Every table numbers regions its own way and several still use the areas of before 2026, so a row is matched by its
 * 시도 (read from the table's code or name) and its name under it, never by a bare name. A name nobody listed stops the
 * table instead of being dropped.
 */
import { addMonths, breakReason, type Counts } from './korea-region-stats.ts';
import { cityOf, KOREA_CITIES, KOREA_SGG, KOREA_SIDO } from './korea-regions.ts';

export type KosisTable = 'migration' | 'fertility' | 'employment' | 'apartment' | 'unsold' | 'vacant' | 'doctors';
export type Frequency = 'month' | 'quarter' | 'half' | 'year';

/** One row of a `statisticsParameterData.do` answer. */
export interface KosisRow {
  readonly C1: string;
  readonly C1_NM: string;
  readonly C2?: string;
  readonly C2_NM?: string;
  readonly ITM_ID: string;
  readonly PRD_DE: string;
  readonly DT: string;
}

export interface KosisQuery {
  /** Names the answer inside its table and in the raw file name. */
  readonly key: string;
  readonly orgId: string;
  readonly tblId: string;
  readonly itmId: string;
  readonly objL1: string;
  readonly objL2?: string;
  /** The most periods one request may cover (40,000 cells). */
  readonly maxPeriods?: number;
}

export interface KosisTableSpec {
  readonly id: KosisTable;
  readonly frequency: Frequency;
  /** The oldest period asked for: the first one shown, less what its computation needs. */
  readonly first: string;
  /** Days after a period ends before it is worth asking for it. */
  readonly lagDays: number;
  readonly queries: readonly KosisQuery[];
}

export const KOSIS_TABLES: readonly KosisTableSpec[] = [
  {
    // 12-month sums from 2024-11.
    id: 'migration', frequency: 'month', first: '2023-12', lagDays: 24,
    queries: [{ key: 'net', orgId: '101', tblId: 'DT_1B26001_A01', itmId: 'T25', objL1: 'ALL' }],
  },
  {
    id: 'fertility', frequency: 'year', first: '2021', lagDays: 230,
    queries: [{ key: 'tfr', orgId: '101', tblId: 'DT_1B81A23', itmId: 'T2', objL1: 'ALL' }],
  },
  {
    // 15세 이상 everywhere: the 시도 table of the same survey has no other age group.
    id: 'employment', frequency: 'half', first: '2021-H1', lagDays: 50,
    queries: [
      { key: 'sgg', orgId: '101', tblId: 'DT_1ES3A03_A01S', itmId: 'T00+T12', objL1: 'ALL', objL2: '000' },
      { key: 'sido', orgId: '101', tblId: 'DT_1ES3B01J', itmId: 'T1+T3+T7', objL1: 'ALL', objL2: 'S0' },
    ],
  },
  {
    // The 시도 index is monthly; its quarter-end months stand for the quarters.
    id: 'apartment', frequency: 'quarter', first: '2023-Q4', lagDays: 55,
    queries: [
      { key: 'sgg', orgId: '408', tblId: 'DT_KAB_11672_S5', itmId: 'T1', objL1: 'ALL' },
      { key: 'sido', orgId: '408', tblId: 'DT_KAB_11672_S1', itmId: 'T1', objL1: 'ALL' },
    ],
  },
  {
    id: 'unsold', frequency: 'month', first: '2024-11', lagDays: 28,
    queries: [{ key: 'homes', orgId: '116', tblId: 'DT_MLTM_2082', itmId: 'ALL', objL1: 'ALL', objL2: 'ALL', maxPeriods: 9 }],
  },
  {
    id: 'vacant', frequency: 'year', first: '2021', lagDays: 200,
    queries: [
      { key: 'vacant', orgId: '101', tblId: 'DT_1JU1512', itmId: 'T000', objL1: 'ALL', objL2: '00' },
      { key: 'homes', orgId: '101', tblId: 'DT_1JU1501', itmId: 'T10', objL1: 'ALL' },
    ],
  },
  {
    id: 'doctors', frequency: 'quarter', first: '2024-Q3', lagDays: 25,
    queries: [{ key: 'doctors', orgId: '354', tblId: 'DT_HIRA4T', itmId: 'ALL', objL1: 'ALL', objL2: '1535413102140072B02.1' }],
  },
];

export const kosisTable = (id: KosisTable): KosisTableSpec => KOSIS_TABLES.find((entry) => entry.id === id) as KosisTableSpec;

// --- Periods ---------------------------------------------------------------------------------------------------------

/** `2026-11`, `2026-Q3`, `2026-H1` or `2025`. */
export function addPeriods(period: string, offset: number): string {
  const part = /^(\d{4})-([QH])(\d)$/.exec(period);
  if (part) {
    const size = part[2] === 'Q' ? 4 : 2;
    const at = Number(part[1]) * size + Number(part[3]) - 1 + offset;
    return `${Math.floor(at / size)}-${part[2]}${(at % size) + 1}`;
  }
  return period.length === 4 ? String(Number(period) + offset) : addMonths(period, offset);
}

/** The last month a period covers. */
export function periodEndMonth(period: string): string {
  const part = /^(\d{4})-([QH])(\d)$/.exec(period);
  if (part) return `${part[1]}-${String(Number(part[3]) * (part[2] === 'Q' ? 3 : 6)).padStart(2, '0')}`;
  return period.length === 4 ? `${period}-12` : period;
}

export function periodRange(from: string, to: string): string[] {
  const periods: string[] = [];
  for (let period = from; period <= to; period = addPeriods(period, 1)) periods.push(period);
  return periods;
}

/** The newest period worth asking for: the last one that ended `lagDays` ago (KST). */
export function duePeriod(spec: KosisTableSpec, now: number): string {
  const then = new Date(now + 9 * 60 * 60 * 1000 - spec.lagDays * 24 * 60 * 60 * 1000);
  // The newest month that had ended by then.
  const month = addMonths(then.toISOString().slice(0, 7), -1);
  const year = Number(month.slice(0, 4));
  const number = Number(month.slice(5));
  if (spec.frequency === 'month') return month;
  if (spec.frequency === 'year') return String(number === 12 ? year : year - 1);
  const size = spec.frequency === 'quarter' ? 3 : 6;
  const mark = spec.frequency === 'quarter' ? 'Q' : 'H';
  const done = Math.floor(number / size);
  return done > 0 ? `${year}-${mark}${done}` : `${year - 1}-${mark}${12 / size}`;
}

export const prdSe = (frequency: Frequency): string => ({ month: 'M', quarter: 'Q', half: 'H', year: 'Y' })[frequency];
/** KOSIS writes `202611`, `202603` (3rd quarter), `202601` (first half) and `2025`. */
export const toPrdDe = (period: string): string => period.replace(/-[QH]/, '0').replace('-', '');
export function fromPrdDe(frequency: Frequency, text: string): string {
  if (frequency === 'year') return text.slice(0, 4);
  const [year, rest] = [text.slice(0, 4), text.slice(4)];
  if (frequency === 'month') return `${year}-${rest}`;
  return `${year}-${frequency === 'quarter' ? 'Q' : 'H'}${Number(rest)}`;
}

// --- Matching regions ------------------------------------------------------------------------------------------------

/** 통계청 codes (인구동향, 주택총조사, 지역별고용조사): 시도 prefix to the current 시도, 29 and 46 for 광주 and 전남. */
const STAT_SIDO: Record<string, string> = {
  '11': '11', '12': '12', '21': '26', '22': '27', '23': '28', '24': '29', '25': '30', '26': '31', '29': '36', '31': '41', '32': '51',
  '33': '43', '34': '44', '35': '52', '36': '46', '37': '47', '38': '48', '39': '50',
};
/** 심사평가원: as 통계청, except that 세종 is 41. */
const HIRA_SIDO: Record<string, string> = { ...STAT_SIDO, '41': '36', '29': '' };
/** 한국부동산원 시군구 table: the first two digits of its codes. */
const REB_SIDO: Record<string, string> = { '10': '11', '11': '12', '20': '26', '30': '27', '40': '28', '60': '30', '70': '31', '80': '41' };
/** 한국부동산원 시도 table. `00` is the nation; 광주, 전남 and the groups of 시도 are not used. */
const REB_PROVINCES: Record<string, string> = {
  '000': '00', '030': '11', '240': '12', '040': '26', '050': '27', '060': '28', '080': '30', '090': '31', '091': '36', '100': '41',
  '110': '51', '120': '43', '130': '44', '140': '52', '160': '47', '170': '48', '180': '50',
};

/** Regions the tables still list and that no longer exist; their figures, where any, are inside their 시도. */
const GONE = new Set([
  '28 중구', '28 동구', '28 서구', '28 남구', '41 여주군', '41 화성군', '41 파주군', '41 광주군', '41 양주군', '41 포천군', '41 이천군',
  '41 용인군', '41 안성군', '41 김포군', '43 청원군', '44 연기군', '44 논산군', '44 당진군', '46 여천시', '46 여천군', '48 마산시',
  '48 진해시', '48 양산군', '48 울산시', '50 북제주군', '50 남제주군',
]);
const ALIASES: Record<string, string> = { '26 진구': '부산진구' };

const SGG_BY_NAME = new Map<string, string>([...KOREA_SGG, ...KOREA_CITIES].map(([code, name]) => [`${code.slice(0, 2)} ${name}`, code]));

export interface Place {
  /** A current code, or `00` for the nation. */
  readonly code: string;
  /** 광주 or 전남 (`29`, `46`) for a 전남광주 시도 line that has to be added up. */
  readonly part?: string;
  /** Used only where no line under the current code has a value (old 광주, 전남 and 군위 lines). */
  readonly old?: boolean;
}

/** `null` for a name nobody listed, `'skip'` for a line that is not a region we show. */
export function matchPlace(sido: string, rawName: string): Place | 'skip' | null {
  const name = rawName.replace(/\s+/g, '').replace(/\(.*\)$/, '');
  if (/^(동부|읍부|면부)$/.test(name)) return 'skip';
  // 군위 moved from 경북 to 대구 in 2023.
  if (sido === '47' && name === '군위군') return { code: '27720', old: true };
  const merged = sido === '29' || sido === '46';
  const current = merged ? '12' : sido;
  if (GONE.has(`${sido} ${name}`)) return 'skip';
  if (current === '36') return { code: '36110' };
  const code = SGG_BY_NAME.get(`${current} ${ALIASES[`${current} ${name}`] ?? name}`);
  if (!code) return null;
  return merged ? { code, old: true } : { code };
}

/** A whole 시도. */
function sidoPlace(sido: string): Place | 'skip' {
  if (!sido) return 'skip';
  return sido === '29' || sido === '46' ? { code: '12', part: sido, old: true } : { code: sido };
}

// --- Reading each table ----------------------------------------------------------------------------------------------

/** `-`, `x`, `*` and blanks are not numbers: the cell stays without a value, never 0. */
export function kosisNumber(text: string | undefined): number | null {
  const clean = (text ?? '').replace(/,/g, '').trim();
  return /^-?\d+(\.\d+)?$/.test(clean) ? Number(clean) : null;
}

const bySidoName = new Map(KOREA_SIDO.flatMap((sido): [string, string][] => [[sido.name, sido.code], [sido.short, sido.code]]));
bySidoName.set('광주', '29').set('전남', '46').set('광주광역시', '29').set('전라남도', '46').set('강원도', '51').set('전라북도', '52');

type Placer = (row: KosisRow, names: ReadonlyMap<string, string>) => Place | 'skip' | null;

/** 행정안전부 codes: the code itself, checked by its name; old 광주 and 전남 lines join by name. */
const adminPlace: Placer = (row) => {
  const code = row.C1;
  if (code === '00') return { code: '00' };
  const sido = code.slice(0, 2);
  if (code.length === 2) return KOREA_SIDO.some((entry) => entry.code === code) || code === '29' || code === '46' ? sidoPlace(code) : null;
  if (sido === '29' || sido === '46') {
    return matchPlace(sido, row.C1_NM);
  }
  if (sido === '36') return { code: '36110' };
  if (KOREA_SGG.has(code) || KOREA_CITIES.has(code)) {
    const match = matchPlace(sido, row.C1_NM);
    return match && match !== 'skip' && match.code === code ? match : null;
  }
  return 'skip';
};

/** 통계청 codes: 2 digits a 시도, 5 (4 for the employment survey) a 시군구; a 구 carries only its own name. */
const statPlace: Placer = (row, names) => {
  const code = row.C1;
  // 읍면동 lines (8 digits), which the table of all homes also lists.
  if (code.length > 5) return 'skip';
  if (code === '00' || code === '0000') return { code: '00' };
  if (code.length === 2 || /^\d{2}00$/.test(code)) {
    if (/^0[345]$/.test(code)) return 'skip';
    const sido = STAT_SIDO[code.slice(0, 2)];
    return sido ? sidoPlace(sido) : null;
  }
  const sido = STAT_SIDO[code.slice(0, 2)];
  if (!sido) return null;
  // `서울 종로구`, `대구 군위군` in the employment survey.
  const short = row.C1_NM.split(' ')[0] ?? '';
  const name = bySidoName.has(short) && row.C1_NM.includes(' ') ? row.C1_NM.slice(short.length + 1) : row.C1_NM;
  if (bySidoName.get(short) === '27' && name === '군위군') return { code: '27720' };
  if (code.length === 5 && code[4] !== '0' && /구$/.test(name)) {
    const city = names.get(`${code.slice(0, 4)}0`);
    if (city && /시$/.test(city)) return matchPlace(sido, `${city}${name}`);
  }
  return matchPlace(sido, name);
};

/** 심사평가원 codes end in `.11` for a 시도 and `.110001` for a 시군구. */
const hiraPlace: Placer = (row) => {
  const code = row.C1.slice(row.C1.lastIndexOf('.') + 1);
  if (code === '00') return { code: '00' };
  // 군위 as part of 대구, under a code of its own.
  if (code === '1A') return { code: '27720' };
  const sido = HIRA_SIDO[code.slice(0, 2)];
  if (sido === undefined) return null;
  if (code.length === 2) return sidoPlace(sido);
  return matchPlace(sido, row.C1_NM);
};

const rebPlace: Placer = (row) => {
  const sido = REB_SIDO[row.C1.slice(0, 2)];
  if (!sido) return null;
  return row.C1.length === 2 ? sidoPlace(sido) : matchPlace(sido, row.C1_NM);
};

const rebProvince: Placer = (row) => {
  const code = REB_PROVINCES[row.C1];
  return code ? { code } : 'skip';
};

/** 국토교통부: 시도 by name in C1, 시군구 by name in C2, `계` for the 시도. */
const unsoldPlace: Placer = (row) => {
  if (row.C1_NM === '전국') return 'skip';
  const sido = bySidoName.get(row.C1_NM);
  if (!sido) return null;
  if (row.C2_NM === '계') return sidoPlace(sido);
  return matchPlace(sido, row.C2_NM ?? '');
};

/**
 * Period to current code to the numbers asked for, in the order of `items`; a region missing one of them is left out.
 * `rates` marks numbers that cannot be added up, so old 광주 and 전남 lines make no 전남광주.
 */
function read(spec: KosisTableSpec, rows: readonly KosisRow[], place: Placer, items: readonly string[], label: string, rates = false): Map<string, Counts> {
  const names = new Map(rows.map((row) => [row.C1, row.C1_NM]));
  const lines = new Map<string, { place: Place; values: (number | undefined)[] }>();
  const places = new Map<string, Place | 'skip' | null>();
  for (const row of rows) {
    const column = items.indexOf(row.ITM_ID);
    if (column < 0) continue;
    const id = `${row.C1}|${row.C2 ?? ''}`;
    const named = `${id}|${row.C1_NM}|${row.C2_NM ?? ''}`;
    let at = places.get(named);
    if (at === undefined) places.set(named, (at = place(row, names)));
    if (at === null) throw new Error(`${label}: unknown region ${row.C1} ${row.C1_NM}${row.C2_NM ? ` ${row.C2_NM}` : ''}`);
    const value = kosisNumber(row.DT);
    if (at === 'skip' || value === null) continue;
    const period = fromPrdDe(spec.frequency, row.PRD_DE);
    const key = `${period}|${id}`;
    let line = lines.get(key);
    if (!line) lines.set(key, (line = { place: at, values: [] }));
    line.values[column] = value;
  }

  const current = new Map<string, Counts>();
  const older = new Map<string, Counts>();
  const parts = new Map<string, Map<string, number[]>>();
  for (const [key, { place: at, values }] of lines) {
    if (items.some((_, i) => values[i] === undefined)) continue;
    const period = key.slice(0, key.indexOf('|'));
    const numbers = values as number[];
    if (at.part) {
      let both = parts.get(period);
      if (!both) parts.set(period, (both = new Map()));
      both.set(at.part, numbers);
      continue;
    }
    const target = at.old ? older : current;
    let counts = target.get(period);
    if (!counts) target.set(period, (counts = {}));
    if (counts[at.code]) throw new Error(`${label}: two lines for ${at.code} in ${period}`);
    counts[at.code] = numbers;
  }
  for (const [period, both] of parts) {
    const gwangju = both.get('29');
    const jeonnam = both.get('46');
    if (rates || !gwangju || !jeonnam) continue;
    let counts = older.get(period);
    if (!counts) older.set(period, (counts = {}));
    counts['12'] = gwangju.map((value, i) => value + (jeonnam[i] as number));
  }
  for (const [period, counts] of older) current.set(period, { ...counts, ...current.get(period) });
  return current;
}

/** A region that did not exist in a period has nothing there, whatever a table prints for its code. */
function dropBeforeExisting(periods: Map<string, Counts>): Map<string, Counts> {
  for (const [period, counts] of periods) {
    for (const code of Object.keys(counts)) if (breakReason(code, periodEndMonth(period))) delete counts[code];
  }
  return periods;
}

/** The city line of a count the table gives for its 구 only. */
function addCities(counts: Counts, period: string): void {
  for (const city of KOREA_CITIES.keys()) {
    if (counts[city]) continue;
    const districts = [...KOREA_SGG.keys()].filter((code) => cityOf(code) === city && !breakReason(code, periodEndMonth(period)));
    if (districts.length === 0 || !districts.every((code) => counts[code])) continue;
    counts[city] = [districts.reduce((sum, code) => sum + (counts[code]![0] as number), 0)];
  }
}

/** The least the newest period must hold, so that half an answer is not stored. */
const AT_LEAST: Record<KosisTable, { sido: number; sgg: number }> = {
  migration: { sido: 16, sgg: 200 },
  fertility: { sido: 15, sgg: 230 },
  employment: { sido: 16, sgg: 200 },
  // 전남광주 has had an index of its own only since the merger.
  apartment: { sido: 15, sgg: 100 },
  unsold: { sido: 16, sgg: 150 },
  vacant: { sido: 16, sgg: 230 },
  doctors: { sido: 16, sgg: 230 },
};

function parse(spec: KosisTableSpec, answers: Readonly<Record<string, readonly KosisRow[]>>): Map<string, Counts> {
  const rows = (key: string) => answers[key] ?? [];
  const label = (key: string) => `kosis ${spec.id}${spec.queries.length > 1 ? ` ${key}` : ''}`;
  const table = (key: string, place: Placer, items: readonly string[], rates = false) => read(spec, rows(key), place, items, label(key), rates);
  switch (spec.id) {
    case 'migration': {
      const itm = spec.queries[0]!.itmId;
      return dropBeforeExisting(table('net', adminPlace, [itm]));
    }
    case 'fertility': return dropBeforeExisting(table('tfr', statPlace, ['T2'], true));
    case 'employment': {
      const sgg = dropBeforeExisting(table('sgg', statPlace, ['T12', 'T00']));
      // 시도 and nation: [15세 이상 인구, 취업자, 고용률]; 전남광주 is the two added up.
      const sido = table('sido', statPlace, ['T1', 'T3', 'T7']);
      for (const [period, counts] of sido) {
        const merged: Counts = sgg.get(period) ?? {};
        for (const [code, [people, employed, rate]] of Object.entries(counts) as [string, [number, number, number]][]) {
          // A summed 시도 has a summed rate, which means nothing: it is computed from the two counts.
          merged[code] = [code === '12' ? Math.round((employed / people) * 1000) / 10 : rate, employed];
        }
        // 세종 is one unit: its 시군구 is the 시도.
        if (merged['36']) merged['36110'] = merged['36'];
        sgg.set(period, merged);
      }
      return sgg;
    }
    case 'apartment': {
      const sgg = table('sgg', rebPlace, ['T1']);
      for (const [period, counts] of table('sido', rebProvince, ['T1'])) {
        const merged: Counts = { ...sgg.get(period), ...counts };
        if (merged['36']) merged['36110'] = merged['36'];
        sgg.set(period, merged);
      }
      return sgg;
    }
    case 'unsold': {
      const periods = dropBeforeExisting(table('homes', unsoldPlace, ['13103871087T1']));
      for (const counts of periods.values()) {
        const provinces = KOREA_SIDO.map((sido) => counts[sido.code]?.[0]);
        if (provinces.every((value) => value !== undefined)) counts['00'] = [(provinces as number[]).reduce((sum, value) => sum + value, 0)];
      }
      return periods;
    }
    case 'vacant': {
      const vacant = table('vacant', statPlace, ['T000']);
      const homes = table('homes', statPlace, ['T10']);
      const result = new Map<string, Counts>();
      for (const [period, counts] of vacant) {
        const joined: Counts = {};
        for (const [code, [empty]] of Object.entries(counts)) {
          const all = homes.get(period)?.[code]?.[0];
          if (all !== undefined) joined[code] = [empty as number, all];
        }
        result.set(period, joined);
      }
      return dropBeforeExisting(result);
    }
    case 'doctors': {
      const periods = dropBeforeExisting(table('doctors', hiraPlace, ['1635413103140072AAA']));
      for (const [period, counts] of periods) addCities(counts, period);
      return periods;
    }
  }
}

/**
 * The stored form of a table's answers: period to code to the numbers. Throws, naming the region, on a name nobody
 * listed or on an answer too thin to be the table.
 */
export function parseKosisTable(id: KosisTable, answers: Readonly<Record<string, readonly KosisRow[]>>): Record<string, Counts> {
  const spec = kosisTable(id);
  // Only the quarter-end months of the monthly 시도 index are used, numbered as quarters.
  const prepared = id !== 'apartment' ? answers : {
    ...answers,
    sido: (answers.sido ?? []).filter((row) => Number(row.PRD_DE.slice(4)) % 3 === 0)
      .map((row) => ({ ...row, PRD_DE: `${row.PRD_DE.slice(0, 4)}0${Number(row.PRD_DE.slice(4)) / 3}` })),
  };
  const periods = parse(spec, prepared);
  const sorted = [...periods.keys()].sort();
  const newest = sorted[sorted.length - 1];
  if (!newest) throw new Error(`kosis ${id}: no period with a value`);
  const codes = Object.keys(periods.get(newest) as Counts);
  const sido = codes.filter((code) => code.length === 2 && code !== '00').length;
  const sgg = codes.filter((code) => KOREA_SGG.has(code)).length;
  const need = AT_LEAST[id];
  if (sido < need.sido || sgg < need.sgg) {
    throw new Error(`kosis ${id} ${newest}: only ${sido} 시도 and ${sgg} 시군구, so the answer is partial`);
  }
  return Object.fromEntries(sorted.map((period) => [period, periods.get(period) as Counts]));
}
