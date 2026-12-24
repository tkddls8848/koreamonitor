import assert from 'node:assert/strict';
import { describe, it } from 'node:test';

import { KOREA_PROVINCES, provinceCodeOf, resolveAreas, splitAreaList } from '../shared/korea-provinces.ts';

describe('province names', () => {
  it('has one code per province and no 광주 of its own after the 2026 merger', () => {
    const codes = KOREA_PROVINCES.map((province) => province.code);
    assert.equal(new Set(codes).size, codes.length);
    assert.equal(codes.length, 16);
    assert.ok(!codes.includes('29'));
  });

  it('maps the short, official and old spellings of every province', () => {
    const cases: [string, string][] = [
      ['서울', '11'], ['서울특별시', '11'], ['부산광역시', '26'], ['대구', '27'], ['인천', '28'], ['대전', '30'], ['울산', '31'],
      ['세종', '50'], ['세종특별자치시', '50'], ['경기', '41'], ['경기도', '41'], ['강원', '42'], ['강원도', '42'], ['강원특별자치도', '42'],
      ['충북', '43'], ['충청북도', '43'], ['충남', '44'], ['충청남도', '44'], ['전북', '45'], ['전라북도', '45'], ['전북특별자치도', '45'],
      ['경북', '47'], ['경상북도', '47'], ['경남', '48'], ['경상남도', '48'], ['제주', '49'], ['제주도', '49'], ['제주특별자치도', '49'],
    ];
    for (const [name, code] of cases) assert.equal(provinceCodeOf(name), code, name);
  });

  it('sends 전남광주통합특별시 and both of its old halves to one province', () => {
    for (const name of ['전남광주통합특별시', '전남광주', '광주', '광주광역시', '전남', '전라남도']) {
      assert.equal(provinceCodeOf(name), '46', name);
    }
  });

  it('ignores blanks inside a name', () => {
    assert.equal(provinceCodeOf(' 충청 남도 '), '44');
  });

  it('maps land zones that start with a province name', () => {
    for (const [name, code] of [['경기북부', '41'], ['경기남부', '41'], ['강원북부산지', '42'], ['강원영동', '42'], ['경북남동산지', '47'], ['제주도산지', '49'], ['충남북부', '44']] as const) {
      assert.equal(provinceCodeOf(name), code, name);
    }
  });

  it('maps the islands that belong wholly to one province', () => {
    assert.equal(provinceCodeOf('울릉도.독도'), '47');
    assert.equal(provinceCodeOf('서해5도'), '28');
  });

  it('never guesses: seas, bare towns and unknown names stay unmapped', () => {
    for (const name of ['남해동부바깥먼바다', '제주도앞바다', '서해중부앞바다', '경기북부앞바다', '속초', '고성', '', '   ', '동해', '독일']) {
      assert.equal(provinceCodeOf(name), null, name);
    }
  });
});

describe('area lists', () => {
  it('splits at commas outside brackets', () => {
    assert.deepEqual(
      splitAreaList('남해동부중간먼바다, 제주도앞바다(제주도동부앞바다, 제주도서부앞바다), 서해5도'),
      ['남해동부중간먼바다', '제주도앞바다(제주도동부앞바다, 제주도서부앞바다)', '서해5도'],
    );
    assert.deepEqual(splitAreaList(''), []);
  });

  it('lets a province with its places listed count once and ignores the places', () => {
    assert.deepEqual(resolveAreas(['강원도(속초, 고성)', '경기도(포천, 연천)', '서울']), { provinces: ['11', '41', '42'], unmapped: [] });
  });

  it('keeps what it cannot place as unmapped and does not drop it', () => {
    assert.deepEqual(
      resolveAreas(['남해동부바깥먼바다', '제주도앞바다(제주도동부앞바다, 제주도서부앞바다)', '전남', '광주']),
      { provinces: ['46'], unmapped: ['남해동부바깥먼바다', '제주도앞바다'] },
    );
  });

  it('places a group by its places when the group name is not a province', () => {
    assert.deepEqual(resolveAreas(['영남(경북, 경남)']), { provinces: ['47', '48'], unmapped: [] });
    assert.deepEqual(resolveAreas(['영남(경북, 속초)']), { provinces: ['47'], unmapped: ['영남'] });
  });
});
