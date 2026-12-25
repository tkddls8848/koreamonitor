/**
 * Regional statistics: reading, joining, checking, computing and filling. Every figure here is invented; the real
 * tables are not in the repository. The check figures of the design run only where the raw downloads exist.
 */
import assert from 'node:assert/strict';
import { existsSync, mkdtempSync, readdirSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { after, describe, it } from 'node:test';

import {
  chunkMonths,
  collectRegionStats,
  createRefresher,
  REGION_STATS_KEY,
  REGION_STATS_META_KEY,
  RETRY_AFTER_FAILURE_MS,
  type RegionStatsStore,
} from '../server/koreamonitor/infrastructure/v1/region-stats-collect.ts';
import { KOREA_PROVINCES } from '../shared/korea-provinces.ts';
import {
  addAnnualCounts,
  addMonthlyRows,
  annualRegionCode,
  breakReason,
  dueMonth,
  emptyRegionStats,
  indicatorById,
  joinMonth,
  monthRange,
  MONTHLY_TABLES,
  parseAccidentCsv,
  parseAdminDongCsv,
  parseCrimeCsv,
  parseJuminCsv,
  regionPoint,
  regionRank,
  shownMonths,
  type MonthlyTable,
  type RegionStatsData,
} from '../shared/korea-region-stats.ts';
import { cityOf, KOREA_CITIES, KOREA_SGG, KOREA_SIDO } from '../shared/korea-regions.ts';

const read = (path: string) => readFileSync(new URL(`../${path}`, import.meta.url));

// --- Invented agency files -------------------------------------------------------------------------------------------

const CITY_ONLY: ReadonlySet<MonthlyTable> = new Set(['single', 'birth', 'death']);
const AGE_LABELS = ['0~4세', '5~9세', '10~14세', '15~19세', '20~24세', '25~29세', '30~34세', '35~39세', '40~44세', '45~49세', '50~54세',
  '55~59세', '60~64세', '65~69세', '70~74세', '75~79세', '80~84세', '85~89세', '90~94세', '95~99세', '100세 이상'];
const LABELS: Record<MonthlyTable, string[]> = {
  age: ['계_총인구수', '계_연령구간인구수', ...AGE_LABELS.map((label) => `계_${label}`)],
  house: ['총인구수', '세대수'],
  single: ['전체세대', '1인세대'],
  birth: ['계'],
  death: ['계'],
};
/** What one invented leaf region holds. Bands of 40: 0~9 is 80, 0~14 120, 20~39 160, 65+ 320 of 1000. */
const LEAF: Record<MonthlyTable, number[]> = {
  age: [1000, 1000, ...AGE_LABELS.map(() => 40)],
  house: [1000, 500],
  single: [500, 200],
  birth: [5],
  death: [10],
};

interface Line { code: string; name: string; byMonth: (month: string) => number[] | null }

/** Lines of one invented table: every current region, the old ones it replaced, cities and 시도. */
function lines(table: MonthlyTable, months: readonly string[]): Line[] {
  const leaves: { code: string; name: string; sido: string; city: string; exists: (month: string) => boolean }[] = [];
  const sidoName = (code: string) => KOREA_SIDO.find((sido) => sido.code === code)?.name ?? '';
  for (const [code, name] of KOREA_SGG) {
    const sido = code.slice(0, 2);
    const city = cityOf(code);
    if (CITY_ONLY.has(table) && city) continue;
    if (sido === '12') {
      // Until 2026-07 the lines carry 광주 and 전남 codes.
      const old = `29${code.slice(2)}`;
      leaves.push({ code: old, name: `광주광역시 ${name}`, sido: '29', city: '', exists: (month) => month < '2026-07' });
      leaves.push({ code, name: `전남광주통합특별시 ${name}`, sido, city: '', exists: (month) => month >= '2026-07' });
      continue;
    }
    leaves.push({ code, name: `${sidoName(sido)} ${name}`, sido, city, exists: (month) => !breakReason(code, month) });
  }
  // The old 인천 중구, gone in 2026-07: it keeps 인천 adding up and belongs to no current district.
  leaves.push({ code: '28110', name: '인천광역시 중구', sido: '28', city: '', exists: (month) => month < '2026-07' });

  const scale = (values: number[], times: number) => values.map((value) => value * times);
  const result: Line[] = leaves.map((leaf) => ({
    code: `${leaf.code}00000`, name: leaf.name, byMonth: (month) => (leaf.exists(month) ? LEAF[table] : null),
  }));
  for (const [code, name] of KOREA_CITIES) {
    result.push({
      code: `${code}00000`,
      name: `${sidoName(code.slice(0, 2))} ${name}`,
      byMonth: (month) => scale(LEAF[table], Math.max(1, leaves.filter((leaf) => leaf.city === code && leaf.exists(month)).length)),
    });
  }
  const sidoCodes = [...new Set(leaves.map((leaf) => leaf.sido))];
  for (const sido of sidoCodes) {
    result.push({
      code: `${sido}00000000`,
      name: sidoName(sido) || '광주광역시',
      byMonth: (month) => {
        const own = leaves.filter((leaf) => leaf.sido === sido && !leaf.city && leaf.exists(month)).length;
        const cities = [...KOREA_CITIES.keys()].filter((city) => city.startsWith(sido));
        const inCities = cities.reduce((total, city) => total + Math.max(1, leaves.filter((leaf) => leaf.city === city && leaf.exists(month)).length), 0);
        return own + inCities > 0 && months.length > 0 ? scale(LEAF[table], own + inCities) : null;
      },
    });
  }
  return result;
}

function juminCsv(table: MonthlyTable, months: readonly string[], change: (rows: Line[]) => Line[] = (rows) => rows): string {
  const quote = (cells: (string | number)[]) => cells.map((cell) => `"${typeof cell === 'number' ? cell.toLocaleString('en-US') : cell}"`).join(',');
  const header = ['행정구역', ...months.flatMap((month) => LABELS[table].map((label) => `${month.slice(0, 4)}년${month.slice(5)}월_${label}`))];
  const body = change(lines(table, months))
    .filter((line) => months.some((month) => line.byMonth(month)))
    .map((line) => quote([`${line.name}  (${line.code})`, ...months.flatMap((month) => line.byMonth(month) ?? LABELS[table].map(() => ''))]));
  return `${[quote(header), ...body].join('\n')}\n`;
}

const add = (data: RegionStatsData, table: MonthlyTable, months: string[]) =>
  addMonthlyRows(data, table, parseJuminCsv(table, juminCsv(table, months)), 1);

/** 시도 and 시군구 names as the annual files write them. */
function annualPlaces(): [string, string][] {
  const short = new Map(KOREA_SIDO.map((sido) => [sido.code, sido.short]));
  const places: [string, string][] = [];
  for (const [code, name] of KOREA_SGG) {
    const sido = code.slice(0, 2);
    if (cityOf(code) || ['28125', '28155', '28275', '28290'].includes(code)) continue;
    places.push([sido === '12' ? '전남' : short.get(sido) as string, code === '36110' ? '세종시' : name]);
  }
  for (const [code, name] of KOREA_CITIES) places.push([short.get(code.slice(0, 2)) as string, name]);
  places.push(['인천', '서구']);
  return places;
}
const accidentCsv = () => ['"시도","시군구","사고건수","사망자수"', ...annualPlaces().map(([sido, name]) => `"${sido}","${name}",20,2`)].join('\n');
const crimeCsv = () => {
  const places = annualPlaces();
  const header = ['범죄대분류', '범죄중분류', ...places.map(([sido, name]) => `${sido} ${name}`), '외국 미국'];
  return [header.join(','), ...Array.from({ length: 10 }, (_, i) => ['범죄', `종류${i}`, ...places.map(() => 3), 99].join(','))].join('\n');
};

function fullData(): RegionStatsData {
  const data = emptyRegionStats();
  for (const table of MONTHLY_TABLES) add(data, table, monthRange('2025-01', '2026-09'));
  addAnnualCounts(data, 'accident', parseAccidentCsv(accidentCsv()), 1);
  addAnnualCounts(data, 'crime', parseCrimeCsv(crimeCsv()), 1);
  return data;
}

// --- Regions ---------------------------------------------------------------------------------------------------------

describe('regions', () => {
  it('matches the boundary files', () => {
    const sgg = JSON.parse(read('public/data/korea-sgg.json').toString('utf8'));
    const sido = JSON.parse(read('public/data/korea-sido.json').toString('utf8'));
    assert.equal(KOREA_SGG.size, 256);
    assert.deepEqual(
      new Map(sgg.features.map((f: { properties: { sgg: string; sggnm: string } }) => [f.properties.sgg, f.properties.sggnm])),
      KOREA_SGG,
    );
    assert.deepEqual(sido.features.map((f: { properties: { sido: string } }) => f.properties.sido).sort(), KOREA_SIDO.map((entry) => entry.code).sort());
    assert.match(sgg.attribution, /SGIS.*CC BY 4\.0/);
    assert.match(sido.attribution, /SGIS.*CC BY 4\.0/);
  });

  it('joins the administrative 시도 codes onto the ISO codes the rest of the app uses', () => {
    const table = Object.fromEntries(KOREA_SIDO.map((sido) => [sido.code, sido.provinceCode]));
    assert.deepEqual(table, {
      11: '11', 26: '26', 27: '27', 28: '28', 12: '46', 30: '30', 31: '31', 36: '50', 41: '41', 51: '42', 43: '43', 44: '44',
      47: '47', 48: '48', 50: '49', 52: '45',
    });
    assert.deepEqual(Object.values(table).sort(), KOREA_PROVINCES.map((province) => province.code).sort());
    for (const sido of KOREA_SIDO) {
      assert.equal(sido.name, KOREA_PROVINCES.find((province) => province.code === sido.provinceCode)?.name);
    }
  });

  it('knows the 13 cities with 구', () => {
    assert.equal(KOREA_CITIES.size, 13);
    assert.equal(cityOf('43113'), '43110');
    assert.equal(cityOf('41597'), '41590');
    assert.equal(cityOf('11110'), '');
    assert.equal(cityOf('43110'), '');
  });

  it('is due from the 1st at 12:00 KST', () => {
    assert.equal(dueMonth(Date.parse('2026-12-01T12:00:00+09:00')), '2026-11');
    assert.equal(dueMonth(Date.parse('2026-12-01T11:59:00+09:00')), '2026-10');
    assert.equal(dueMonth(Date.parse('2027-01-15T00:00:00+09:00')), '2026-12');
  });
});

// --- Joining and checking --------------------------------------------------------------------------------------------

describe('joining a month', () => {
  const rows = (table: MonthlyTable, month: string) => parseJuminCsv(table, juminCsv(table, [month])).get(month) ?? [];

  it('adds old 광주 and 전남 lines into the 27 current regions, one to one', () => {
    const counts = joinMonth('house', '2026-01', rows('house', '2026-01'));
    assert.equal(Object.keys(counts).filter((code) => code.startsWith('12') && code.length === 5).length, 27);
    assert.deepEqual(counts['12210'], [1000, 500]);
    assert.deepEqual(counts['12'], [27_000, 13_500]);
  });

  it('keeps a dissolved 인천 district in the 시도 total only', () => {
    const counts = joinMonth('house', '2026-01', rows('house', '2026-01'));
    assert.equal(counts['28110'], undefined);
    assert.equal(counts['28125'], undefined);
    // 11 current districts less the 4 new ones, plus the old one.
    assert.deepEqual(counts['28'], [8_000, 4_000]);
  });

  it('refuses a partial or inconsistent answer', () => {
    const month = '2026-09';
    const without = (code: string) => rows('house', month).filter((row) => !row.code.startsWith(code));
    assert.throws(() => joinMonth('house', month, without('11110')), /regions missing \(11110/);
    assert.throws(() => joinMonth('house', month, without('2600000000')), /시도 26 is missing/);
    const wrong = rows('house', month).map((row) => (row.code === '1111000000' ? { ...row, values: [999, 500] } : row));
    assert.throws(() => joinMonth('house', month, wrong), /do not add up to 시도 11/);
    assert.throws(() => joinMonth('house', month, []), /regions missing/);
  });

  it('stores all of a file or none of it, and requires the two population tables to agree', () => {
    const data = emptyRegionStats();
    const months = parseJuminCsv('house', juminCsv('house', ['2026-08', '2026-09']));
    months.set('2026-09', []);
    assert.throws(() => addMonthlyRows(data, 'house', months, 1));
    assert.deepEqual(data.months, {});

    add(data, 'house', ['2026-09']);
    data.months['2026-09']!.house!['11110'] = [1, 1];
    assert.throws(() => add(data, 'age', ['2026-09']), /differs between tables/);
  });

  it('reads the dong file into the same counts', () => {
    const header = ['행정기관코드', '기준연월', '시도명', '시군구명', '읍면동명', '계', '남자', '여자', '8세남자', '12세남자', '30세남자',
      ...Array.from({ length: 200 }, (_, i) => `${i % 100}세여자`), '110세이상 남자'];
    const row = (code: string, total: number) => [code, '2026-11-30', '충청북도', '청주시 흥덕구', '가동', total, 0, 0, 1, 2, 3,
      ...Array.from({ length: 200 }, (_, i) => (i === 70 ? 4 : 0)), 5].join(',');
    const table = parseAdminDongCsv([header.join(','), row('4311300100', 100), row('4311300200', 50)].join('\n'));
    assert.equal(table.month, '2026-11');
    const byCode = new Map(table.rows.map((entry) => [entry.code, entry.values]));
    // [인구, 0~9, 0~14, 20~39, 65+]
    assert.deepEqual(byCode.get('4311300000'), [150, 2, 6, 6, 18]);
    assert.deepEqual(byCode.get('4311000000'), [150, 2, 6, 6, 18]);
    assert.deepEqual(byCode.get('4300000000'), [150, 2, 6, 6, 18]);
  });

  it('reads the annual files by name', () => {
    assert.deepEqual(annualRegionCode('부산', '진구'), { sido: '26', region: '26230' });
    assert.deepEqual(annualRegionCode('전남', '목포시'), { sido: '12', region: '12110' });
    assert.deepEqual(annualRegionCode('인천', '서구'), { sido: '28', region: '' });
    assert.deepEqual(annualRegionCode('세종', '세종시'), { sido: '36', region: '36110' });
    assert.equal(annualRegionCode('서울', '없는구'), null);
    const crime = parseCrimeCsv(crimeCsv());
    assert.deepEqual(crime['11110'], [30]);
    assert.deepEqual(crime['43110'], [30]);
    assert.throws(() => parseAccidentCsv(accidentCsv().replace('"서울","종로구",20,2\n', '')), /regions missing/);
    assert.throws(() => parseAccidentCsv('<html>'), /unexpected columns/);
  });
});

// --- Indicators ------------------------------------------------------------------------------------------------------

describe('indicators', () => {
  const data = fullData();
  const point = (id: string, code: string, period: string) => regionPoint(data, indicatorById(id)!, code, period);

  it('computes ratios of sums, for 시도 and the nation too', () => {
    assert.equal(point('age_65_plus', '11', '2026-09').value, 32);
    assert.equal(point('age_0_14', '00', '2026-09').value, 12);
    assert.equal(point('age_20_39', '11110', '2026-09').value, 16);
    assert.equal(point('persons_per_household', '00', '2026-09').value, 2);
    assert.deepEqual(point('single_household_share', '11110', '2026-09'), { value: 40, count: 200, state: 'value', reason: '' });
    assert.deepEqual(point('population_change', '11110', '2026-09'), { value: 0, count: 0, state: 'value', reason: '' });
    assert.equal(point('births', '11110', '2026-09').value, 60);
    assert.equal(point('natural_change', '11110', '2026-09').count, -60);
    assert.equal(point('traffic_deaths', '11110', '2025').value, 200);
    assert.equal(point('crimes', '11110', '2025').value, 3000);
  });

  it('gives a 구 its city for the figures published by city', () => {
    for (const [id, period] of [['births', '2026-09'], ['single_household_share', '2026-09'], ['crimes', '2025']] as const) {
      const own = point(id, '43113', period);
      assert.equal(own.state, 'city', id);
      assert.equal(own.value, point(id, '43110', period).value, id);
      assert.match(own.reason, /청주시 전체/);
    }
    assert.equal(point('age_65_plus', '43113', '2026-09').state, 'value');
    // 화성's 구 began in 2026; the city's figure runs through.
    assert.equal(point('births', '41597', '2025-12').state, 'city');
    assert.equal(point('crimes', '41597', '2025').state, 'city');
  });

  it('breaks the series of new districts instead of joining them', () => {
    assert.equal(point('population', '28125', '2026-06').state, 'not_comparable');
    assert.equal(point('population', '28125', '2026-07').state, 'value');
    assert.match(point('population_change', '28125', '2026-09').reason, /인천/);
    assert.equal(point('births', '28125', '2026-09').state, 'not_comparable');
    assert.equal(point('crimes', '28125', '2025').state, 'not_comparable');
    assert.match(point('crimes', '28125', '2025').reason, /개편 전 구역/);
    assert.equal(point('population_change', '41597', '2026-09').state, 'not_comparable');
    assert.match(point('population', '41597', '2026-01').reason, /화성/);
    // 전남광주 is joined, so it has a change over the merger.
    assert.equal(point('population_change', '12210', '2026-09').state, 'value');
    assert.equal(point('births', '12210', '2026-09').state, 'value');
  });

  it('tells missing data from zero and from not comparable', () => {
    assert.equal(point('population_change', '11110', '2025-03').state, 'no_data');
    assert.equal(point('births', '11110', '2025-03').state, 'no_data');
    assert.deepEqual(shownMonths(data).slice(0, 2), ['2025-01', '2025-02']);
  });

  it('ranks a city once where the figure is the city’s', () => {
    assert.equal(regionRank(data, indicatorById('crimes')!, '43113', '2025').rankOf, 226);
    assert.equal(regionRank(data, indicatorById('population')!, '43113', '2026-09').rankOf, 256);
    assert.deepEqual(regionRank(data, indicatorById('population')!, '11', '2026-09').rankOf, 16);
    assert.equal(regionRank(data, indicatorById('crimes')!, '28125', '2025').rank, 0);
  });
});

// --- Filling ---------------------------------------------------------------------------------------------------------

const scratch = mkdtempSync(join(tmpdir(), 'region-stats-'));
after(() => rmSync(scratch, { recursive: true, force: true }));
let rawCount = 0;
const rawDir = () => join(scratch, String(++rawCount));

function memoryStore(): RegionStatsStore & { map: Map<string, string> } {
  const map = new Map<string, string>();
  return {
    map,
    get: async (key) => map.get(key) ?? null,
    set: async (key, value) => { map.set(key, value); },
    setIfAbsent: async (key, value) => {
      if (map.has(key)) return false;
      map.set(key, value);
      return true;
    },
    delete: async (key) => { map.delete(key); },
  };
}

const TABLE_BY_QUERY: Record<string, MonthlyTable> = { households: 'single', birth: 'birth', death: 'death' };

/** The agencies, invented. `broken` answers a request with a refusal page. */
function agencies(broken: (label: string) => boolean = () => false) {
  const asked: string[] = [];
  const fetchImpl = (async (input: string, init?: RequestInit) => {
    const url = String(input);
    if (url.startsWith('https://jumin.mois.go.kr/')) {
      const form = new URLSearchParams(String(init?.body));
      const table: MonthlyTable = url.includes('downloadCsvAge') ? 'age' : url.includes('downloadCsv.do') ? 'house' : TABLE_BY_QUERY[form.get('category')!]!;
      const from = `${form.get('searchYearStart')}-${form.get('searchMonthStart')}`;
      const to = `${form.get('searchYearEnd')}-${form.get('searchMonthEnd')}`;
      asked.push(`${table} ${from} ${to}`);
      if (broken(table)) return new Response('<html>차단</html>');
      return new Response(juminCsv(table, monthRange(from, to)));
    }
    asked.push(url);
    if (url.includes('fileData.do')) {
      const id = /data\/(\d+)\//.exec(url)![1];
      return new Response(`<a onclick="fn_fileDataDown('${id}', 'uddi:ab-${id}', '','1')">파일_20251231</a>`);
    }
    if (url.includes('selectFileDataDownload')) return Response.json({ atchFileId: `FILE_${/publicDataPk=(\d+)/.exec(url)![1]}` });
    if (url.includes('FILE_15070297')) return new Response(accidentCsv());
    if (url.includes('FILE_3074462')) return new Response(crimeCsv());
    return new Response('not this month', { status: 404 });
  }) as typeof fetch;
  return { fetchImpl, asked };
}

const DECEMBER = Date.parse('2026-12-25T00:00:00+09:00');

describe('filling the store', () => {
  const raw = rawDir();
  const store = memoryStore();
  let clock = DECEMBER;
  const waits: number[] = [];
  const sleep = async (ms: number) => { waits.push(ms); clock += ms; };

  it('asks for every table once, within the month limits, 5 s apart', async () => {
    const { fetchImpl, asked } = agencies();
    const { data, requests } = await collectRegionStats({ store, rawDir: raw, now: () => clock, sleep, fetchImpl });
    assert.equal(shownMonths(data).length, 25);
    assert.equal(requests, asked.length);
    assert.ok(requests <= 60, `${requests} requests`);
    const jumin = asked.filter((line) => !line.startsWith('https:'));
    for (const line of jumin) {
      const [table, from, to] = line.split(' ') as [string, string, string];
      assert.ok(monthRange(from, to).length <= (table === 'age' ? 3 : 6), line);
    }
    assert.equal(waits.length, jumin.length - 1);
    assert.ok(waits.every((ms) => ms === 5_000));
    assert.equal(JSON.parse(store.map.get(REGION_STATS_META_KEY)!).recordCount, 285);
    assert.ok(data.annual.accident && data.annual.crime);
  });

  it('fills an empty store from the downloads without asking anything', async () => {
    const offline = memoryStore();
    const { data, requests } = await collectRegionStats({
      store: offline, rawDir: raw, offline: true, now: () => clock, fetchImpl: () => { throw new Error('asked'); },
    });
    assert.equal(requests, 0);
    assert.equal(shownMonths(data).length, 25);
    assert.ok(data.annual.accident && data.annual.crime);
  });

  it('asks only for the month that is new', async () => {
    const { fetchImpl, asked } = agencies();
    clock = Date.parse('2027-01-02T00:00:00+09:00');
    const { data } = await collectRegionStats({ store, rawDir: raw, now: () => clock, sleep, fetchImpl });
    assert.equal(shownMonths(data).at(-1), '2026-12');
    // The dong file is tried first and is not that month, so jumin is asked.
    assert.deepEqual(asked.filter((line) => !line.startsWith('https:')), MONTHLY_TABLES.map((t) => `${t} 2026-12 2026-12`).sort((a, b) => Number(!a.startsWith('house')) - Number(!b.startsWith('house'))));
  });

  it('stops at the first refusal and keeps the last good data', async () => {
    const before = JSON.parse(store.map.get(REGION_STATS_KEY)!) as RegionStatsData;
    const { fetchImpl, asked } = agencies((table) => table === 'age');
    clock = Date.parse('2027-02-02T00:00:00+09:00');
    await assert.rejects(collectRegionStats({ store, rawDir: raw, now: () => clock, sleep, fetchImpl }), /age.*not a jumin table/);
    assert.ok(asked.at(-1)!.startsWith('age '));
    const kept = JSON.parse(store.map.get(REGION_STATS_KEY)!) as RegionStatsData;
    assert.deepEqual(shownMonths(kept), shownMonths(before));
    assert.ok(!readdirSync(raw).includes('age_202701_202701.csv'), 'a refused answer is not kept');
  });

  it('refreshes one at a time and waits 6 hours after a failure', async () => {
    let refuse = true;
    const { fetchImpl, asked } = agencies(() => refuse);
    const refresher = createRefresher({ store, rawDir: raw, now: () => clock, sleep, fetchImpl });
    const data = JSON.parse(store.map.get(REGION_STATS_KEY)!) as RegionStatsData;
    assert.deepEqual(await Promise.all([refresher.maybeStart(data), refresher.maybeStart(data)]), [true, true]);
    await refresher.idle();
    const first = asked.length;
    assert.equal(asked.filter((line) => !line.startsWith('https:')).length, 1, 'one jumin request, then it stops');

    clock += RETRY_AFTER_FAILURE_MS - 60_000;
    assert.equal(await refresher.maybeStart(data), false);
    // A restarted server waits too.
    assert.equal(await createRefresher({ store, rawDir: raw, now: () => clock, fetchImpl }).maybeStart(data), false);
    assert.equal(asked.length, first);

    refuse = false;
    clock += 120_000;
    assert.equal(await refresher.maybeStart(data), true);
    await refresher.idle();
    const fresh = JSON.parse(store.map.get(REGION_STATS_KEY)!) as RegionStatsData;
    assert.equal(shownMonths(fresh).at(-1), '2027-01');
    assert.equal(await refresher.maybeStart(fresh), false, 'nothing is due');
  });

  it('splits months into consecutive runs', () => {
    assert.deepEqual(chunkMonths(['2026-01', '2026-02', '2026-03', '2026-05'], 2), [['2026-01', '2026-02'], ['2026-03'], ['2026-05']]);
  });
});

// --- The design's check figures, from the real downloads -------------------------------------------------------------

const REAL = new URL('../.personal/region-stats/raw/', import.meta.url);

describe('check figures', () => {
  it('reproduces November 2026', { skip: !existsSync(new URL('age_202611_202611.csv', REAL)) && 'no raw downloads here' }, async () => {
    const { data } = await collectRegionStats({
      store: memoryStore(), rawDir: REAL.pathname.replace(/^\/([A-Za-z]:)/, '$1'), offline: true, now: () => DECEMBER,
    });
    const age = data.months['2026-11']!.age!;
    const nation = KOREA_SIDO.reduce(([people, young], sido) => [people! + age[sido.code]![0]!, young! + age[sido.code]![1]!], [0, 0]);
    const share = (part: number, whole: number) => Math.round((part / whole) * 10_000) / 100;
    assert.equal(nation[0], 51_064_455);
    assert.equal(share(nation[1]!, nation[0]!), 5.58);
    assert.equal(share(age['51']![1]!, age['51']![0]!), 5.17);
  });
});
