/**
 * The KOSIS half of the regional statistics: matching each table's own region codes, the periods, the computed
 * figures, and filling without ever showing the key. Every figure and most codes here are invented; the region names
 * and the quirks of the tables' code lists are real.
 */
import assert from 'node:assert/strict';
import { existsSync, mkdtempSync, readdirSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { after, describe, it } from 'node:test';

import { RETRY_AFTER_FAILURE_MS, type RegionStatsStore } from '../server/sources/jumin.ts';
import {
  collectKosisStats,
  createKosisRefresher,
  KOSIS_GAP_MS,
  KOSIS_RECHECK_MS,
  KOSIS_STATE_KEY,
  KOSIS_STATS_KEY,
  readKosisState,
} from '../server/sources/kosis.ts';
import {
  addPeriods,
  duePeriod,
  fromPrdDe,
  KOSIS_TABLES,
  kosisNumber,
  matchPlace,
  parseKosisTable,
  periodEndMonth,
  periodRange,
  toPrdDe,
  type KosisRow,
  type KosisTable,
} from '../shared/korea-region-kosis.ts';
import {
  emptyRegionStats,
  indicatorById,
  indicatorPeriods,
  monthRange,
  REGION_ENTRIES,
  REGION_INDICATORS,
  regionPoint,
  regionRank,
  type Counts,
  type RegionStatsData,
} from '../shared/korea-region-stats.ts';
import { cityOf, KOREA_CITIES, KOREA_SGG, KOREA_SIDO } from '../shared/korea-regions.ts';

const NEW_INCHEON = ['28125', '28155', '28275', '28290'];
const HWASEONG = ['41591', '41593', '41595', '41597'];

const row = (C1: string, C1_NM: string, ITM_ID: string, PRD_DE: string, DT: string | number, C2?: string, C2_NM?: string): KosisRow =>
  ({ C1, C1_NM, ITM_ID, PRD_DE, DT: String(DT), C2, C2_NM });

// --- Invented code lists in each table's manner -----------------------------------------------------------------------

/** 통계청 prefixes: current 시도 code to the prefix, 광주 and 전남 apart. */
const STAT: Record<string, string> = {
  11: '11', 26: '21', 27: '22', 28: '23', 30: '25', 31: '26', 36: '29', 41: '31', 51: '32', 43: '33', 44: '34', 52: '35', 47: '37', 48: '38', 50: '39',
};
const GWANGJU = ['12210', '12240', '12270', '12300', '12330'];
const statPrefix = (code: string) => (code.startsWith('12') ? (GWANGJU.includes(code) ? '24' : '36') : STAT[code.slice(0, 2)]!);

/** Every region as the census tables of 2025 know it: old 광주, 전남 and 인천, 화성 whole, a 구 under its own name. */
function statRegions(): { code: string; name: string }[] {
  const list: { code: string; name: string }[] = [{ code: '00', name: '전국' }, { code: '03', name: '동부' }];
  for (const prefix of [...Object.values(STAT), '24', '36']) list.push({ code: prefix, name: `시도 ${prefix}` });
  let next = 0;
  const cityCodes = new Map<string, string>();
  for (const [code, name] of KOREA_CITIES) {
    const at = `${statPrefix(code)}${String((next += 1)).padStart(2, '0')}0`;
    cityCodes.set(code, at);
    list.push({ code: at, name });
  }
  const districts = new Map<string, number>();
  for (const [code, name] of KOREA_SGG) {
    if (NEW_INCHEON.includes(code) || HWASEONG.includes(code)) continue;
    const city = cityOf(code);
    if (city) {
      const n = (districts.get(city) ?? 0) + 1;
      districts.set(city, n);
      list.push({ code: `${cityCodes.get(city)!.slice(0, 4)}${n}`, name: name.slice(KOREA_CITIES.get(city)!.length) });
    } else {
      list.push({ code: `${statPrefix(code)}${String((next += 1)).padStart(3, '0')}`, name: name === '세종시' ? '세종시' : name });
    }
  }
  list.push({ code: '23901', name: '중구' }, { code: '23902', name: '서구' }, { code: '31903', name: '여주군' }, { code: '37901', name: '군위군(변동전)' });
  return list;
}

const statRows = (item: string, prd: string, value: (code: string) => string | number) =>
  statRegions().map((region) => row(region.code, region.name, item, prd, value(region.code)));

/** 행정안전부 codes, as the migration table: today's codes, with the old 광주 and 전남 ones beside them. */
function adminRows(month: string, value: number): KosisRow[] {
  const prd = month.replace('-', '');
  const merged = month >= '2026-07';
  const rows = [row('00', '전국', 'T25', prd, 0)];
  for (const sido of KOREA_SIDO) {
    if (sido.code !== '12') rows.push(row(sido.code, sido.name, 'T25', prd, value * 10));
  }
  rows.push(row('29', '광주광역시', 'T25', prd, merged ? 0 : value), row('46', '전라남도', 'T25', prd, merged ? 0 : value * 2));
  if (merged) rows.push(row('12', '전남광주통합특별시', 'T25', prd, value * 3));
  for (const [code, name] of KOREA_SGG) {
    if (cityOf(code) || (!merged && NEW_INCHEON.includes(code))) continue;
    if (!code.startsWith('12')) rows.push(row(code, name.replace(/구$/, '  구'), 'T25', prd, value));
    else {
      const old = `${GWANGJU.includes(code) ? '29' : '46'}${code.slice(2)}`;
      rows.push(row(old, name, 'T25', prd, merged ? 0 : value));
      if (merged) rows.push(row(code, name, 'T25', prd, value));
    }
  }
  for (const [code, name] of KOREA_CITIES) rows.push(row(code, name, 'T25', prd, value));
  rows.push(row('41750', '화성군', 'T25', prd, 0), row('46190', '여천시', 'T25', prd, 0));
  return rows;
}

/** 심사평가원 codes, after 화성 got its 구 and before 인천 was redrawn. */
function doctorRows(prd: string, hwaseongSplit = true): KosisRow[] {
  const hira: Record<string, string> = { ...STAT, 36: '41', 12: '' };
  const code = (tail: string) => `1535413102140072HC3.${tail}`;
  const line = (tail: string, name: string, value: number) => row(code(tail), name, '1635413103140072AAA', prd, value);
  const rows = [line('00', '전체', 9999), line('24', '광주', 100), line('36', '전남', 200)];
  for (const [sido, prefix] of Object.entries(hira)) if (prefix) rows.push(line(prefix, `시도${sido}`, 50));
  let next = 0;
  for (const [sgg, name] of KOREA_SGG) {
    if (NEW_INCHEON.includes(sgg) || sgg === '27720' || (!hwaseongSplit && HWASEONG.includes(sgg))) continue;
    const prefix = sgg.startsWith('12') ? statPrefix(sgg) : hira[sgg.slice(0, 2)]!;
    const city = cityOf(sgg);
    const shown = city ? `${KOREA_CITIES.get(city)} ${name.slice(KOREA_CITIES.get(city)!.length).replace(/^일산/, '일산 ')}` : name.replace('부산진구', '진구');
    rows.push(line(`${prefix}${String((next += 1)).padStart(4, '0')}`, shown, 10));
  }
  rows.push(line('1A', '군위군', 14), line('239001', '동구', 7));
  if (!hwaseongSplit) rows.push(line('312500', '화성시', 1200));
  return rows;
}

/** 국토교통부: 시도 and 시군구 by name, 광주 and 전남 apart until July 2026. */
function unsoldRows(month: string): KosisRow[] {
  const prd = month.replace('-', '');
  const merged = month >= '2026-07';
  const rows: KosisRow[] = [];
  const add = (sido: string, name: string, value: string | number) => rows.push(row('A', sido, '13103871087T1', prd, value, name, name));
  const sidoNames = KOREA_SIDO.filter((sido) => sido.code !== '12').map((sido) => sido.short);
  for (const sido of merged ? [...sidoNames, '전남광주'] : [...sidoNames, '광주', '전남']) add(sido, '계', 100);
  for (const [code, name] of KOREA_SGG) {
    if (cityOf(code) || (!merged && NEW_INCHEON.includes(code))) continue;
    const sido = KOREA_SIDO.find((entry) => entry.code === code.slice(0, 2))!.short;
    add(code.startsWith('12') && !merged ? (GWANGJU.includes(code) ? '광주' : '전남') : sido, name, code === '11110' ? 0 : code === '11140' ? '-' : 2);
  }
  for (const [code, name] of KOREA_CITIES) add(KOREA_SIDO.find((entry) => entry.code === code.slice(0, 2))!.short, name, 3);
  return rows.map((entry) => ({ ...entry, C1: entry.C1_NM, C2: entry.C2_NM }));
}

/** 지역별고용조사: `서울 종로구` in the metros, bare names in the 도, cities whole, 광주 and 전남 apart. */
function employmentRows(prd: string): { sgg: KosisRow[]; sido: KosisRow[] } {
  const sgg: KosisRow[] = [];
  let next = 0;
  const metro = new Set(['11', '26', '27', '28', '30', '31']);
  const add = (code: string, name: string) => {
    const at = `${statPrefix(code)}${String((next += 1)).padStart(2, '0')}`;
    sgg.push(row(at, name, 'T12', prd, 60), row(at, name, 'T00', prd, 100));
  };
  for (const [code, name] of KOREA_SGG) {
    if (cityOf(code) || NEW_INCHEON.includes(code) || code === '36110') continue;
    const sido = code.slice(0, 2);
    if (code === '27720') { sgg.push(row('3731', '대구 군위군', 'T12', prd, 80), row('3731', '대구 군위군', 'T00', prd, 10)); continue; }
    const short = sido === '12' ? (GWANGJU.includes(code) ? '광주' : '') : KOREA_SIDO.find((entry) => entry.code === sido)!.short;
    add(code, metro.has(sido) || GWANGJU.includes(code) ? `${short} ${name}` : name);
  }
  for (const [code, name] of KOREA_CITIES) add(code, name);
  const sido: KosisRow[] = [];
  const province = (code: string, people: number, employed: number, rate: number) => {
    for (const [item, value] of [['T1', people], ['T3', employed], ['T7', rate]] as const) sido.push(row(code, code, item, prd, value));
  };
  province('0000', 1000, 630, 63);
  for (const prefix of Object.values(STAT)) province(`${prefix}00`, 100, 65, 65);
  province('2400', 100, 50, 50);
  province('3600', 300, 210, 70);
  return { sgg, sido };
}

/** 한국부동산원: its own codes, today's areas even for the past, the metros and 경기 only. */
function apartmentRows(quarters: readonly string[]): { sgg: KosisRow[]; sido: KosisRow[] } {
  const prefix: Record<string, string> = { 11: '10', 12: '11', 26: '20', 27: '30', 28: '40', 30: '60', 31: '70', 41: '80' };
  const sgg: KosisRow[] = [];
  const sido: KosisRow[] = [];
  quarters.forEach((quarter, index) => {
    let next = 0;
    for (const [code, name] of KOREA_SGG) {
      const at = prefix[code.slice(0, 2)];
      if (!at || HWASEONG.includes(code) || (code.startsWith('12') && !GWANGJU.includes(code))) continue;
      const shown = cityOf(code) ? name.replace('시', '시 ') : name;
      sgg.push(row(`${at}${String((next += 1)).padStart(3, '0')}`, shown, 'T1', toPrdDe(quarter), 100 + index));
    }
    sgg.push(row('80999', '화성시', 'T1', toPrdDe(quarter), 200 + index * 2));
    const month = periodEndMonth(quarter).replace('-', '');
    for (const code of ['000', '030', '040', '050', '060', '080', '090', '091', '100', '110', '120', '130', '140', '160', '170', '180']) {
      sido.push(row(code, code, 'T1', month, 100 + index));
    }
    // 전남광주 as one only since the merger; its old halves and the groups are not used.
    if (quarter >= '2026-Q2') sido.push(row('240', '전남광주', 'T1', month, 100));
    sido.push(row('0307', '광주', 'T1', month, 90), row('010', '수도권', 'T1', month, 90));
  });
  return { sgg, sido };
}

// --- Matching and periods ---------------------------------------------------------------------------------------------

describe('matching regions', () => {
  it('goes by 시도 and name, never by the name alone', () => {
    for (const [sido, code] of [['11', '11140'], ['26', '26110'], ['27', '27110'], ['30', '30140'], ['31', '31110']] as const) {
      assert.deepEqual(matchPlace(sido, '중구'), { code });
    }
    assert.deepEqual(matchPlace('48', '고성군'), { code: '48820' });
    assert.deepEqual(matchPlace('51', '고성군'), { code: '51820' });
    assert.equal(matchPlace('41', '중구'), null);
    assert.equal(matchPlace('11', '없는구'), null);
  });

  it('joins old 광주 and 전남, moves 군위, and passes over what is gone', () => {
    assert.deepEqual(matchPlace('29', '동  구'), { code: '12210', old: true });
    assert.deepEqual(matchPlace('46', '목포시'), { code: '12110', old: true });
    assert.deepEqual(matchPlace('47', '군위군(변동전)'), { code: '27720', old: true });
    assert.deepEqual(matchPlace('27', '군위군'), { code: '27720' });
    assert.deepEqual(matchPlace('26', '진구'), { code: '26230' });
    assert.deepEqual(matchPlace('36', '세종시'), { code: '36110' });
    for (const [sido, name] of [['28', '서구'], ['41', '여주군'], ['44', '연기군'], ['11', '동부']] as const) assert.equal(matchPlace(sido, name), 'skip');
  });

  it('counts periods of each frequency', () => {
    assert.equal(addPeriods('2026-01', -1), '2025-12');
    assert.equal(addPeriods('2026-Q1', -4), '2025-Q1');
    assert.equal(addPeriods('2025-Q4', 1), '2026-Q1');
    assert.equal(addPeriods('2025-H2', 1), '2026-H1');
    assert.equal(addPeriods('2025', 1), '2026');
    assert.deepEqual(periodRange('2025-H2', '2026-H2'), ['2025-H2', '2026-H1', '2026-H2']);
    assert.equal(periodEndMonth('2026-Q2'), '2026-06');
    assert.equal(periodEndMonth('2026-H2'), '2026-12');
    assert.equal(periodEndMonth('2025'), '2025-12');
    assert.equal(toPrdDe('2026-Q3'), '202603');
    assert.equal(toPrdDe('2026-H1'), '202601');
    assert.equal(fromPrdDe('quarter', '202603'), '2026-Q3');
    assert.equal(fromPrdDe('half', '202601'), '2026-H1');
    assert.equal(fromPrdDe('month', '202611'), '2026-11');
    assert.equal(fromPrdDe('year', '2025'), '2025');
  });

  it('is due by each table’s own rhythm', () => {
    const at = (date: string) => Object.fromEntries(KOSIS_TABLES.map((spec) => [spec.id, duePeriod(spec, Date.parse(`${date}T12:00:00+09:00`))]));
    const december = at('2026-12-25');
    assert.equal(december.migration, '2026-11');
    assert.equal(december.employment, '2026-H1');
    assert.equal(december.fertility, '2025');
    assert.equal(december.apartment, '2026-Q3');
    assert.equal(december.vacant, '2025');
    assert.equal(at('2027-03-01').employment, '2026-H2');
    assert.equal(at('2027-09-01').fertility, '2026');
  });

  it('keeps a hidden cell without a value', () => {
    assert.equal(kosisNumber('0'), 0);
    assert.equal(kosisNumber('-222'), -222);
    for (const text of ['-', 'x', '*', '', undefined]) assert.equal(kosisNumber(text), null);
  });
});

// --- Reading each table ------------------------------------------------------------------------------------------------

describe('reading the tables', () => {
  it('reads migration under today’s codes, from the old 광주 and 전남 lines before the merger', () => {
    const periods = parseKosisTable('migration', { net: [...adminRows('2026-06', 5), ...adminRows('2026-07', 7)] });
    assert.deepEqual(periods['2026-06']!['12210'], [5]);
    assert.deepEqual(periods['2026-06']!['12'], [15], '광주 and 전남 added up');
    assert.equal(periods['2026-06']!['28125'], undefined);
    assert.deepEqual(periods['2026-07']!['12210'], [7], 'the zeros of the abolished codes are not added');
    assert.deepEqual(periods['2026-07']!['12'], [21]);
    assert.deepEqual(periods['2026-07']!['28125'], [7]);
    assert.deepEqual(periods['2026-07']!['11110'], [7]);
  });

  it('stops at a name nobody listed, and at half an answer', () => {
    const rows = adminRows('2026-07', 1);
    assert.throws(() => parseKosisTable('migration', { net: [...rows, row('29999', '새 고을', 'T25', '202607', 1)] }), /unknown region 29999/);
    assert.throws(() => parseKosisTable('migration', { net: rows.map((entry) => (entry.C1 === '11110' ? { ...entry, C1_NM: '중구' } : entry)) }), /unknown region 11110/);
    assert.throws(() => parseKosisTable('migration', { net: rows.slice(0, 40) }), /answer is partial/);
  });

  it('reads the census codes: 구 under its city, old areas, 읍면동 and totals passed over', () => {
    const homes = [...statRows('T10', '2025', () => 200), row('11010530', '사직동', 'T10', '2025', 5)];
    const periods = parseKosisTable('vacant', { vacant: statRows('T000', '2025', (code) => (code === '24' ? 30 : 10)), homes });
    const year = periods['2025']!;
    assert.deepEqual(year['41111'], [10, 200]);
    assert.deepEqual(year['12'], [40, 400], '전남광주 adds the two counts');
    assert.deepEqual(year['36110'], [10, 200]);
    assert.deepEqual(year['27720'], [10, 200]);
    assert.equal(year['28125'], undefined);
    assert.equal(year['41597'], undefined);
    assert.deepEqual(year['41590'], [10, 200]);
  });

  it('never adds up two rates', () => {
    const periods = parseKosisTable('fertility', { tfr: statRows('T2', '2025', (code) => (code === '00' ? 0.8 : 0.9)) });
    assert.equal(periods['2025']!['12'], undefined);
    assert.deepEqual(periods['2025']!['00'], [0.8]);
    assert.deepEqual(periods['2025']!['12210'], [0.9]);
  });

  it('computes 전남광주 employment from its people, not its rates', () => {
    const period = parseKosisTable('employment', employmentRows('202601'))['2026-H1']!;
    assert.deepEqual(period['12'], [65, 260], '(50 + 210) of 400');
    assert.deepEqual(period['00'], [63, 630]);
    assert.deepEqual(period['36110'], period['36']);
    assert.deepEqual(period['27720'], [80, 10]);
    assert.deepEqual(period['12210'], [60, 100]);
    assert.deepEqual(period['48120'], [60, 100]);
  });

  it('reads doctors by their own codes and adds a city from its 구', () => {
    const periods = parseKosisTable('doctors', { doctors: [...doctorRows('202504', false), ...doctorRows('202602')] });
    assert.deepEqual(periods['2026-Q2']!['00'], [9999]);
    assert.deepEqual(periods['2026-Q2']!['12'], [300]);
    assert.deepEqual(periods['2026-Q2']!['27720'], [14]);
    assert.deepEqual(periods['2026-Q2']!['26230'], [10]);
    assert.deepEqual(periods['2026-Q2']!['41590'], [40]);
    assert.deepEqual(periods['2025-Q4']!['41590'], [1200]);
    assert.deepEqual(periods['2026-Q2']!['43110'], [40]);
  });

  it('reads unsold homes by name, with 0 as a value and a dash as none', () => {
    const periods = parseKosisTable('unsold', { homes: [...unsoldRows('2026-06'), ...unsoldRows('2026-07')] });
    assert.deepEqual(periods['2026-07']!['11110'], [0]);
    assert.equal(periods['2026-07']!['11140'], undefined);
    assert.deepEqual(periods['2026-06']!['12210'], [2]);
    assert.deepEqual(periods['2026-06']!['12'], [200]);
    assert.deepEqual(periods['2026-07']!['12'], [100]);
    assert.deepEqual(periods['2026-07']!['00'], [1600], 'the sum of the 16 시도');
    assert.deepEqual(periods['2026-06']!['00'], [1700]);
  });

  it('takes the quarter-end months of the 시도 index', () => {
    const answers = apartmentRows(['2026-Q2', '2026-Q3']);
    answers.sido.push(row('030', '030', 'T1', '202605', 1));
    const periods = parseKosisTable('apartment', answers);
    assert.deepEqual(Object.keys(periods), ['2026-Q2', '2026-Q3']);
    assert.deepEqual(periods['2026-Q2']!['11'], [100]);
    assert.deepEqual(periods['2026-Q2']!['12'], [100]);
    assert.deepEqual(periods['2026-Q2']!['41111'], [100]);
    assert.deepEqual(periods['2026-Q2']!['36110'], [100]);
  });
});

// --- Indicators --------------------------------------------------------------------------------------------------------

/** 1,000 people and 500 households everywhere, from 2023-11. */
function population(): RegionStatsData {
  const data = emptyRegionStats();
  const codes = ['00', ...REGION_ENTRIES.map((entry) => entry.code)];
  for (const month of monthRange('2023-11', '2026-11')) {
    data.months[month] = { house: Object.fromEntries(codes.map((code) => [code, [1000, 500]])) };
  }
  return data;
}

const fill = (periods: string[], counts: (period: string) => Counts) => ({ periods: Object.fromEntries(periods.map((period) => [period, counts(period)])), receivedAt: 1 });

describe('the figures', () => {
  const data = population();
  const months = monthRange('2023-12', '2026-11');
  data.kosis = {
    migration: fill(months, (month) => (parseKosisTable('migration', { net: adminRows(month, 1) }) as Record<string, Counts>)[month]!),
    apartment: fill(periodRange('2023-Q4', '2026-Q3'), (quarter) => parseKosisTable('apartment', apartmentRows(periodRange('2023-Q4', '2026-Q3')))[quarter]!),
    unsold: fill(monthRange('2024-11', '2026-10'), (month) => parseKosisTable('unsold', { homes: unsoldRows(month) })[month]!),
    doctors: fill(['2025-Q4', '2026-Q2'], (quarter) => parseKosisTable('doctors', { doctors: doctorRows(toPrdDe(quarter), quarter === '2026-Q2') })[quarter]!),
    vacant: fill(['2025'], () => parseKosisTable('vacant', { vacant: statRows('T000', '2025', () => 10), homes: statRows('T10', '2025', () => 200) })['2025']!),
  };
  const point = (id: string, code: string, period: string) => regionPoint(data, indicatorById(id)!, code, period);

  it('has 21 figures with a source page, a basis and a frequency each', () => {
    assert.equal(REGION_INDICATORS.length, 21);
    assert.equal(new Set(REGION_INDICATORS.map((entry) => entry.id)).size, 21);
    for (const entry of REGION_INDICATORS) {
      assert.match(entry.sourceUrl, /^https:\/\/(jumin\.mois\.go\.kr|www\.data\.go\.kr|kosis\.kr)\//, entry.id);
      assert.ok(entry.basis, entry.id);
      assert.equal(entry.annual, entry.frequency === 'year', entry.id);
    }
  });

  it('shows two years of months and quarters', () => {
    const periods = (id: string) => indicatorPeriods(data, indicatorById(id)!);
    assert.deepEqual([periods('net_migration')[0], periods('net_migration').length], ['2024-11', 25]);
    assert.deepEqual([periods('unsold_homes')[0], periods('unsold_homes').at(-1)], ['2024-11', '2026-10']);
    assert.deepEqual([periods('apartment_price_change')[0], periods('apartment_price_change').length], ['2024-Q4', 8]);
    assert.deepEqual(periods('doctors'), ['2025-Q4', '2026-Q2']);
    assert.deepEqual(periods('employment_rate'), []);
  });

  it('sums 12 months of migration per 1,000 people, and breaks it for a new district', () => {
    assert.deepEqual(point('net_migration', '11110', '2026-11'), { value: 12, count: 12, state: 'value', reason: '' });
    assert.equal(point('net_migration', '00', '2026-11').value, 0);
    assert.equal(point('net_migration', '12210', '2026-11').value, 12);
    assert.equal(point('net_migration', '41597', '2026-11').state, 'city');
    const broken = point('net_migration', '28125', '2026-11');
    assert.equal(broken.state, 'not_comparable');
    assert.match(broken.reason, /인천/);
  });

  it('gives the apartment index only as change from the same quarter a year earlier', () => {
    assert.equal(point('apartment_price_change', '11110', '2024-Q4').value, round(104 / 100));
    assert.equal(point('apartment_price_change', '11', '2026-Q3').value, round(111 / 107));
    // 화성 is published whole.
    assert.equal(point('apartment_price_change', '41597', '2026-Q3').state, 'city');
    // New 인천 districts have an index for the past, computed by the agency.
    assert.equal(point('apartment_price_change', '28155', '2025-Q3').state, 'value');
    assert.equal(point('apartment_price_change', '12', '2026-Q3').state, 'not_comparable');
    const province = point('apartment_price_change', '43111', '2026-Q3');
    assert.equal(province.state, 'no_data');
    assert.match(province.reason, /수도권과 광역시만/);
  });

  it('gives unsold homes per 1,000 households, 0 apart from missing', () => {
    assert.deepEqual(point('unsold_homes', '11110', '2026-10'), { value: 0, count: 0, state: 'value', reason: '' });
    assert.equal(point('unsold_homes', '11140', '2026-10').state, 'no_data');
    assert.equal(point('unsold_homes', '11170', '2026-10').value, 4);
    assert.equal(point('unsold_homes', '41111', '2026-10').state, 'city');
  });

  it('shows a 구 the table publishes only as a city as that city, and a 구 not yet there as not comparable', () => {
    assert.equal(point('vacant_home_share', '11110', '2025').value, 5);
    assert.equal(point('vacant_home_share', '41597', '2025').state, 'city');
    assert.equal(point('vacant_home_share', '28125', '2025').state, 'not_comparable');
    // 화성's doctors are by 구 from 2026, so the quarters before are not the 구's.
    assert.equal(point('doctors', '41597', '2026-Q2').value, 10);
    assert.equal(point('doctors', '41597', '2025-Q4').state, 'not_comparable');
    assert.equal(point('doctors', '41590', '2025-Q4').value, 1200);
    assert.equal(point('doctors', '28125', '2026-Q2').state, 'not_comparable');
    assert.equal(regionRank(data, indicatorById('unsold_homes')!, '43113', '2026-10').rankOf > 200, true);
  });
});

const round = (ratio: number) => Math.round((ratio - 1) * 100 * 10_000) / 10_000;

// --- Filling -----------------------------------------------------------------------------------------------------------

const scratch = mkdtempSync(join(tmpdir(), 'region-kosis-'));
after(() => rmSync(scratch, { recursive: true, force: true }));
let rawCount = 0;
const rawDir = () => join(scratch, String(++rawCount));
const KEY = 'SECRET+key/for=tests';
const DECEMBER = Date.parse('2026-12-25T12:00:00+09:00');

function memoryStore(): RegionStatsStore & { map: Map<string, unknown> } {
  // Values are copied both ways, as through the file store.
  const map = new Map<string, unknown>();
  return {
    map,
    get: (key) => structuredClone(map.get(key) ?? null),
    set: (key, value) => { map.set(key, structuredClone(value)); },
    setIfAbsent: (key, value) => {
      if (map.has(key)) return false;
      map.set(key, value);
      return true;
    },
    delete: (key) => { map.delete(key); },
  };
}

function kosis(answer: (tblId: string, from: string, to: string) => unknown) {
  const asked: URLSearchParams[] = [];
  const fetchImpl = (async (input: string) => {
    const query = new URL(input).searchParams;
    asked.push(query);
    const body = answer(query.get('tblId')!, query.get('startPrdDe')!, query.get('endPrdDe')!);
    if (body instanceof Error) throw body;
    return Response.json(body);
  }) as typeof fetch;
  return { fetchImpl, asked };
}

const month = (prd: string) => `${prd.slice(0, 4)}-${prd.slice(4)}`;
/** Answers migration and unsold; the rest have nothing in the periods. */
const some = (tblId: string, from: string, to: string) => {
  if (tblId === 'DT_1B26001_A01') return monthRange(month(from), month(to)).flatMap((m) => adminRows(m, 1));
  if (tblId === 'DT_MLTM_2082') return monthRange(month(from), month(to)).flatMap((m) => unsoldRows(m));
  return { err: '30', errMsg: '데이터가 존재하지 않습니다.' };
};

const leaks = (text: string) => text.includes(KEY) || text.includes(encodeURIComponent(KEY)) || text.includes('apiKey');

describe('filling from KOSIS', () => {
  it('asks one at a time, unsold in pieces of 9 months, and keeps the key out of everything it writes', async () => {
    const store = memoryStore();
    const raw = rawDir();
    const logs: string[] = [];
    const waits: number[] = [];
    let clock = DECEMBER;
    const { fetchImpl, asked } = kosis(some);
    const result = await collectKosisStats({
      store, rawDir: raw, key: KEY, now: () => clock, fetchImpl, log: (line) => logs.push(line),
      sleep: async (ms) => { waits.push(ms); clock += ms; },
    });
    assert.equal(result.requests, asked.length);
    assert.equal(waits.length, asked.length - 1);
    assert.ok(waits.every((ms) => ms === KOSIS_GAP_MS));
    assert.ok(asked.every((query) => query.get('apiKey') === KEY));
    assert.deepEqual(asked.filter((query) => query.get('tblId') === 'DT_MLTM_2082').map((query) => `${query.get('startPrdDe')}-${query.get('endPrdDe')}`),
      ['202411-202507', '202508-202604', '202605-202610']);
    assert.deepEqual(result.failed, ['fertility', 'employment', 'apartment', 'vacant', 'doctors']);
    assert.ok(store.map.has(KOSIS_STATS_KEY));
    assert.equal(Object.keys((store.map.get(KOSIS_STATS_KEY) as any).tables).length, 2);
    const written = [...[...store.map.values()].map((value) => JSON.stringify(value)), ...logs, ...readdirSync(raw).map((name) => readFileSync(join(raw, name), 'utf8'))];
    assert.deepEqual(written.filter(leaks), []);
    assert.deepEqual(readdirSync(raw), ['kosis_migration.json', 'kosis_unsold.json']);
  });

  it('strips the key from a network error that quotes the URL, and from an answer that echoes it', async () => {
    const logs: string[] = [];
    const store = memoryStore();
    const { fetchImpl } = kosis((tblId) => (tblId === 'DT_1B26001_A01' ? new TypeError(`fetch failed https://kosis.kr/?apiKey=${KEY}`) : { err: `21 ${KEY}`, errMsg: KEY }));
    const refresher = createKosisRefresher({ store, rawDir: rawDir(), key: KEY, now: () => DECEMBER, sleep: async () => {}, fetchImpl, log: (line) => logs.push(line) });
    assert.equal(await refresher.maybeStart({ version: 1, tables: {}, checked: {} }), true);
    await refresher.idle();
    assert.ok(logs.some((line) => line.includes('request failed (TypeError)')), logs.join('\n'));
    assert.ok(logs.some((line) => /error 21\b/.test(line)), logs.join('\n'));
    assert.deepEqual([...logs, ...[...store.map.values()].map((value) => JSON.stringify(value))].filter(leaks), []);
  });

  it('stops at a refused key and tries again only after 6 hours', async () => {
    const store = memoryStore();
    let clock = DECEMBER;
    const { fetchImpl, asked } = kosis(() => ({ err: '11', errMsg: '유효하지않은 인증KEY입니다.' }));
    const refresher = createKosisRefresher({ store, rawDir: rawDir(), key: KEY, now: () => clock, sleep: async () => {}, fetchImpl });
    const nothing = { version: 1 as const, tables: {}, checked: {} };
    assert.deepEqual(await Promise.all([refresher.maybeStart(nothing), refresher.maybeStart(nothing)]), [true, true]);
    await refresher.idle();
    assert.equal(asked.length, 1);
    assert.equal((await readKosisState(store))!.refused, true);
    clock += RETRY_AFTER_FAILURE_MS - 60_000;
    assert.equal(await refresher.maybeStart(nothing), false);
    clock += 120_000;
    assert.equal(await refresher.maybeStart(nothing), true);
    await refresher.idle();
    assert.equal(asked.length, 2);
    assert.ok(store.map.has(KOSIS_STATE_KEY));
  });

  it('asks nothing without a key', async () => {
    const fetchImpl = (() => { throw new Error('asked'); }) as typeof fetch;
    const store = memoryStore();
    const refresher = createKosisRefresher({ store, rawDir: rawDir(), key: '', fetchImpl });
    assert.equal(await refresher.maybeStart({ version: 1, tables: {}, checked: {} }), false);
    const result = await collectKosisStats({ store, rawDir: rawDir(), key: '', fetchImpl });
    assert.equal(result.requests, 0);
    assert.equal(store.map.size, 0);
  });

  it('fills from the saved rows without asking, and asks a table whose new period is late once a day', async () => {
    const raw = rawDir();
    let clock = DECEMBER;
    const first = kosis(some);
    await collectKosisStats({ store: memoryStore(), rawDir: raw, key: KEY, now: () => clock, sleep: async () => {}, fetchImpl: first.fetchImpl });

    const store = memoryStore();
    const offline = await collectKosisStats({ store, rawDir: raw, key: '', offline: true, now: () => clock });
    assert.equal(offline.requests, 0);
    assert.deepEqual(Object.keys(offline.data.tables).sort(), ['migration', 'unsold']);

    // November's unsold homes are due on 12-28; until they come the table is asked once a day.
    clock = Date.parse('2026-12-30T12:00:00+09:00');
    const late = kosis((tblId, from, to) => (tblId === 'DT_MLTM_2082' ? some(tblId, from, to > '202610' ? '202610' : to) : some(tblId, from, to)));
    const unsoldAsked = () => late.asked.filter((query) => query.get('tblId') === 'DT_MLTM_2082').length;
    const run = () => collectKosisStats({ store, rawDir: raw, key: KEY, now: () => clock, sleep: async () => {}, fetchImpl: late.fetchImpl });
    await run();
    const once = unsoldAsked();
    assert.ok(once > 0);
    clock += 60 * 60 * 1000;
    await run();
    assert.equal(unsoldAsked(), once);
    clock += KOSIS_RECHECK_MS;
    await run();
    assert.equal(unsoldAsked(), once * 2);
  });

  it('keeps what it has when a later answer is broken', async () => {
    const raw = rawDir();
    const store = memoryStore();
    let clock = DECEMBER;
    await collectKosisStats({ store, rawDir: raw, key: KEY, now: () => clock, sleep: async () => {}, fetchImpl: kosis(some).fetchImpl });
    const before = (store.map.get(KOSIS_STATS_KEY) as any).tables.migration.periods;
    clock = Date.parse('2027-02-01T12:00:00+09:00');
    const result = await collectKosisStats({ store, rawDir: raw, key: KEY, now: () => clock, sleep: async () => {}, fetchImpl: kosis(() => []).fetchImpl });
    assert.ok(result.failed.includes('migration'));
    assert.deepEqual((store.map.get(KOSIS_STATS_KEY) as any).tables.migration.periods, before);
  });
});

// --- National figures of the real answers, where they have been downloaded ------------------------------------------------

const REAL = new URL('../.personal/region-stats/raw/', import.meta.url);

describe('check figures', () => {
  const skip = !KOSIS_TABLES.every((spec) => existsSync(new URL(`kosis_${spec.id}.json`, REAL))) && 'no raw downloads here';
  it('reads every real table without an unknown region', { skip }, () => {
    const read = (id: KosisTable) => parseKosisTable(id, JSON.parse(readFileSync(new URL(`kosis_${id}.json`, REAL), 'utf8')));
    for (const spec of KOSIS_TABLES) assert.ok(Object.keys(read(spec.id)).length > 0, spec.id);
    assert.deepEqual(read('fertility')['2025']!['00'], [0.799]);
    assert.equal(read('vacant')['2025']!['00']![0], 1_721_505);
    assert.equal(read('doctors')['2026-Q2']!['00']![0], 117_608);
    assert.equal(read('employment')['2026-H1']!['00']![0], 63);
  });
});
