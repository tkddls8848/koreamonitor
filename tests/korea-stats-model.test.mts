import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { describe, it } from 'node:test';

import { parseRoute } from '../src/korea/tour-model.ts';
import {
  colorKey, compareText, formatNumber, fullName, isInside, labelPoint, legendSteps, makeScale, parseStatsHash, peerCodes,
  periodDetail, placeLabels, placeOf, pointText, PRIMARY_INDICATORS, rankRegions, readRegionShapes, searchRegions, sentenceText, shapesOf, statsHash, statusNotice,
  whyOf,
} from '../src/korea/stats-model.ts';
import { REGION_INDICATORS } from '../shared/korea-region-stats.ts';

const indicator = (id: string) => ({ ...REGION_INDICATORS.find((entry) => entry.id === id)!, periods: [], receivedAt: 0 });
const point = (value: number, state = 'value', count = 0) => ({ value, count, state, reason: '' });
const series = (code: string, ...points: ReturnType<typeof point>[]) => ({ code, name: code, level: '', parentCode: '', cityCode: '', points });

describe('the 지역 통계 address', () => {
  it('opens the tab and keeps only what it knows', () => {
    assert.equal(parseRoute('#stats').mode, 'stats');
    assert.equal(parseRoute('#stats=births/43').mode, 'stats');
    assert.deepEqual(parseStatsHash('#stats'), { indicator: null, code: null });
    assert.deepEqual(parseStatsHash('#stats=births/43111'), { indicator: 'births', code: '43111' });
    assert.deepEqual(parseStatsHash('#stats=births/99999'), { indicator: 'births', code: null });
    assert.equal(statsHash('births', '00'), '#stats=births');
    assert.equal(statsHash('births', '41'), '#stats=births/41');
  });
});

describe('numbers in words', () => {
  it('groups, signs a change and never signs a zero', () => {
    assert.equal(formatNumber(51064455), '51,064,455');
    assert.equal(formatNumber(0.4272, 2, true), '+0.43');
    assert.equal(formatNumber(-0.001, 2, true), '0.00');
    assert.equal(formatNumber(-1.5, 1), '−1.5');
  });
  it('keeps 0, no data and not comparable apart', () => {
    assert.equal(pointText(indicator('population_change'), point(0)), '0.00%');
    assert.equal(pointText(indicator('population_change'), point(0, 'no_data')), '자료 없음');
    assert.equal(pointText(indicator('population_change'), point(0, 'not_comparable')), '비교할 수 없음');
    assert.equal(pointText(indicator('crimes'), point(3125.34)), '10만 명당 3,125.3건');
  });
  it('says 증가 and 감소, the difference in %p and a count as a share', () => {
    assert.equal(compareText(indicator('population_change'), point(0.5), point(-0.25), '전국'), '전국(−0.25%)보다 +0.75%p');
    assert.equal(compareText(indicator('population'), point(250), point(1000), '전국'), '전국의 25.0%');
    assert.equal(compareText(indicator('age_65_plus'), point(0, 'no_data'), point(20), '전국'), '');
    assert.equal(periodDetail(indicator('births'), '2026-11'), '2026년 11월까지 12개월');
    assert.equal(periodDetail(indicator('crimes'), '2025'), '2025년 한 해');
  });
});

describe('the value as a sentence', () => {
  const say = (id: string, ...args: Parameters<typeof point>) => sentenceText(indicator(id), point(...args));
  it('reads each indicator of the row, and names the others', () => {
    for (const [id] of PRIMARY_INDICATORS) assert.ok(indicator(id));
    assert.equal(say('population_change', -0.83, 'value', -20848), '1년 사이 20,848명 감소 (−0.83%)');
    assert.equal(say('population_change', 0), '1년 사이 인구 증감 0명 (0.00%)');
    assert.equal(say('population_change', 0, 'not_comparable'), '1년 전과 비교할 수 없음');
    assert.equal(say('age_65_plus', 27.46), '65세 이상이 주민의 27.5%');
    assert.equal(say('employment_rate', 64.2), '15세 이상의 64.2%가 일함');
    assert.equal(say('apartment_price_change', -3.14), '아파트값이 1년 전보다 3.1% 하락');
    assert.equal(say('apartment_price_change', 0.01), '아파트값이 1년 전과 같음');
    assert.equal(say('doctors', 2.3, 'value', 1234), '1천 명당 2.30명 (의사 1,234명)');
    assert.equal(say('crimes', 0, 'no_data'), '범죄 발생 자료 없음');
  });
});

describe('why the population changed', () => {
  const change = point(-0.83, 'value', -20848);
  const natural = point(-5.4, 'value', -14122);
  const moved = point(-2.7, 'value', -6927);
  it('gives the two parts and names what is left', () => {
    assert.deepEqual(whyOf('47', change, natural, moved), { rows: [['출생 − 사망', '−14,122'], ['이사', '−6,927']], note: '그 밖 +201 (해외 이동, 등록 정리 등)' });
  });
  it('says the parts are the whole city\'s for a 구, with no rest', () => {
    const why = whyOf('43113', change, point(-1, 'city', -300), point(1, 'city', 500));
    assert.equal(why?.note, '두 줄은 청주시 전체 값입니다.');
  });
  it('says what cannot be compared, and nothing without a change', () => {
    assert.deepEqual(whyOf('28290', point(0, 'not_comparable'), undefined, undefined), { rows: [], note: '출생 − 사망과 이사도 1년 전과 비교할 수 없습니다.' });
    assert.equal(whyOf('26', point(0, 'no_data'), natural, moved), null);
    assert.equal(whyOf('26', undefined, natural, moved), null);
  });
  it('takes the nation\'s moves as 0, also when they were not received', () => {
    for (const held of [point(0, 'value', 0), undefined]) {
      assert.deepEqual(whyOf('00', change, natural, held), { rows: [['출생 − 사망', '−14,122'], ['이사', '나라 안 이사는 더하면 0']], note: '그 밖 −6,726 (해외 이동, 등록 정리 등)' });
    }
  });
  it('says when a part of that month is missing, with no rest', () => {
    assert.deepEqual(whyOf('47', change, natural, undefined), { rows: [['출생 − 사망', '−14,122'], ['이사', '이 달 값 없음']], note: '' });
  });
});

describe('colour steps', () => {
  it('cuts a change the same way on both sides of 0', () => {
    const scale = makeScale([-3, -2, -1, -0.5, -0.2, 0, 0.1, 0.4, 1, 2, 90], true);
    assert.deepEqual(scale.breaks.map((value) => -value), [...scale.breaks].reverse());
    assert.equal(colorKey(scale, 0), 'mid');
    assert.equal(colorKey(scale, 90), 'i3');
    assert.equal(colorKey(scale, -90), 'd3');
    assert.equal(legendSteps(scale, indicator('population_change')).length, scale.breaks.length + 1);
  });
  it('holds about the same number of values in each step, however large the largest is', () => {
    const values = [...Array.from({ length: 59 }, (_, i) => i + 1), 1_000_000];
    const scale = makeScale(values, false);
    const keys = new Set(values.map((value) => colorKey(scale, value)));
    assert.equal(keys.size, 6);
  });
});

describe('ranking', () => {
  const map = new Map([series('43111', point(5)), series('43112', point(9)), series('43130', point(7)), series('43150', point(7)), series('43720', point(0, 'no_data')), series('43110', point(8))].map((entry) => [entry.code, entry]));
  it('puts the largest first, shares a place and leaves the valueless last', () => {
    const rows = rankRegions(['43111', '43130', '43720', '43150', '43112'], map, 0);
    assert.deepEqual(rows.map((row) => [row.code, row.rank]), [['43112', 1], ['43130', 2], ['43150', 2], ['43111', 4], ['43720', 0]]);
  });
  it('counts a city once for a city-level figure', () => {
    assert.ok(!peerCodes('43', true).includes('43111'));
    assert.ok(peerCodes('43', true).includes('43110'));
    assert.ok(!peerCodes('43', false).includes('43110'));
    assert.deepEqual(placeOf('43111', true, map, 0), { code: '43110', rank: 1, of: 3 });
    assert.equal(peerCodes('sido', false).length, 16);
    assert.equal(peerCodes('all', false).length, 256);
  });
});

describe('regions and names', () => {
  it('finds a region by the words of its name', () => {
    assert.equal(searchRegions('청주')[0]?.code, '43110');
    assert.ok(searchRegions('서울 중구').some((match) => match.code === '11140'));
    assert.deepEqual(searchRegions('없는곳'), []);
    assert.equal(fullName('43111'), '충청북도 청주시 상당구');
  });
  const sido = readRegionShapes(JSON.parse(readFileSync('public/data/korea-sido.json', 'utf8')), 'sido');
  const sgg = readRegionShapes(JSON.parse(readFileSync('public/data/korea-sgg.json', 'utf8')), 'sgg');
  it('puts a point in its region, and a city is its 구 together', () => {
    const seoulCityHall = [126.978, 37.5665] as const;
    assert.equal(sido.find((shape) => isInside(shape, ...seoulCityHall))?.code, '11');
    assert.equal(sgg.find((shape) => isInside(shape, ...seoulCityHall))?.code, '11140');
    assert.equal(shapesOf('43110', sido, sgg).length, 4);
    assert.equal(shapesOf('43', sido, sgg).length, 1);
  });
  it('names 경기 outside 서울', () => {
    const [lon, lat] = labelPoint(sido.find((shape) => shape.code === '41')!);
    assert.ok(isInside(sido.find((shape) => shape.code === '41')!, lon, lat));
    assert.ok(!isInside(sido.find((shape) => shape.code === '11')!, lon, lat));
  });
});

describe('names on the map', () => {
  const wish = (id: string, x: number, reach: number) => ({ id, x, y: 100, width: 40, height: 20, reach });
  it('moves a name off another, or leaves it out', () => {
    const placed = placeLabels([wish('a', 100, 0), wish('b', 105, 80), wish('c', 108, 0)], 300, 200);
    assert.deepEqual(placed.map((one) => one.id), ['a', 'b']);
    assert.ok(Math.hypot(placed[1]!.x - 100, placed[1]!.y - 100) >= 20);
  });
});

describe('freshness in words', () => {
  const status = { latestMonth: '2026-11', dueMonth: '2026-11', refreshing: false, failedAt: 0 };
  it('says what is happening', () => {
    assert.equal(statusNotice(status, true), null);
    assert.equal(statusNotice({ ...status, latestMonth: '', refreshing: true }, false)?.title, '통계 자료를 처음 받는 중입니다');
    assert.match(statusNotice({ ...status, latestMonth: '', failedAt: 1 }, false)!.title, /받지 못했습니다/);
    assert.match(statusNotice({ ...status, refreshing: true }, true)!.text, /2026년 11월까지/);
    assert.equal(statusNotice({ ...status, failedAt: 1 }, true)?.tone, 'problem');
    assert.match(statusNotice({ ...status, dueMonth: '2026-12' }, true)!.title, /2026년 12월 자료가 아직 없습니다/);
  });
});
