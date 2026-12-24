import assert from 'node:assert/strict';
import { describe, it } from 'node:test';

import {
  isExpired,
  isKstMidnight,
  itsRoadClass,
  kstToEpoch,
  mergeRoadIncidents,
  parseAirKoreaAlerts,
  parseDigitsKst,
  parseItsEvents,
  parseKmaEarthquakes,
  parseKmaWarnings,
  parseUticIncidents,
  parseUticTime,
  readItsMessage,
  readUticRecords,
  ROAD_MERGE_METERS,
  sortIncidents,
} from '../shared/korea-incidents.ts';

// Synthetic and trimmed samples: values are copied from the agencies' answers of 2026-12-24, never the files.

const kst = (y: number, mo: number, d: number, h = 0, mi = 0, s = 0) => Date.UTC(y, mo - 1, d, h - 9, mi, s);

const itsRow = (over: Record<string, string>) => ({
  type: '고속도로', eventType: '교통사고', eventDetailType: '사고', startDate: '20261224055021',
  coordX: '127.135521', coordY: '37.482665', linkId: '1230434100', roadName: '수도권제1순환선', roadNo: '100',
  roadDrcType: '종점', lanesBlockType: '', lanesBlocked: '', message: '(갓길)승용차 관련 사고 처리중', endDate: '',
  ...over,
});
const itsBody = (items: unknown[], resultCode: unknown = 0) => ({
  header: { resultCode, resultMsg: 'SUCCESS' }, body: { totalCount: items.length, items },
});

const uticRecord = (over: Record<string, string>) => {
  const fields: Record<string, string> = {
    incidentId: 'L91177826061', incidenteTypeCd: '1', incidenteSubTypeCd: '255', addressJibun: '서울 송파구 장지동 53',
    locationDataX: '127.135521', locationDataY: '37.482665', locationData: 'POINT(127.135521 37.482665)',
    incidentTitle: '[사고] 서울외곽순환고속도로 송파IC 에서 송파구하남시 방향 종점방향 사고  송파IC → 송파구하남시 수도권제1순환선 종점 ',
    startDate: '2026년 12월 24일  05시 50분', endDate: '2026년 12월 24일  06시 20분', lane: '종점방향',
    roadName: '서울외곽순환고속도로', sourceCode: 'H000', updateDate: '', ...over,
  };
  return `<record>\n${Object.entries(fields).map(([key, value]) => `<${key}>${value}</${key}>`).join('\n')}\n</record>`;
};
const uticXml = (...records: string[]) => `<?xml version="1.0" encoding="utf-8" ?>\n\n\n<result>\n${records.join('\n')}\n</result>`;

describe('agency clocks', () => {
  it('reads every agency format as KST', () => {
    assert.equal(parseDigitsKst('20261224055021'), kst(2026, 12, 24, 5, 50, 21));
    assert.equal(parseDigitsKst(202612230002), kst(2026, 12, 23, 0, 2));
    assert.equal(parseDigitsKst('20261224'), kst(2026, 12, 24));
    assert.equal(parseUticTime('2026년 12월 24일  05시 50분'), kst(2026, 12, 24, 5, 50));
    assert.equal(kstToEpoch(2026, 12, 24, 5, 50), Date.UTC(2026, 11, 23, 20, 50));
  });

  it('gives 0 for blanks and impossible dates', () => {
    for (const value of ['', '  ', 'null', '2026', '20261324055021', null, undefined]) assert.equal(parseDigitsKst(value), 0, String(value));
    assert.equal(parseUticTime(''), 0);
    assert.equal(parseUticTime('2026년 13월 24일  05시 50분'), 0);
  });
});

describe('ITS events', () => {
  it('reads an accident with its place, road, direction and times', () => {
    const { incidents, dropped } = parseItsEvents(itsBody([itsRow({})]));
    assert.equal(dropped, 0);
    assert.equal(incidents.length, 1);
    const [accident] = incidents;
    assert.equal(accident.kind, '교통사고');
    assert.equal(accident.text, '(갓길)승용차 관련 사고 처리중');
    assert.equal(accident.title, '수도권제1순환선 교통사고');
    assert.equal(accident.roadName, '수도권제1순환선');
    assert.equal(accident.direction, '종점방향');
    assert.equal(accident.startedAt, kst(2026, 12, 24, 5, 50, 21));
    assert.equal(accident.expectedEndAt, 0);
    assert.deepEqual([accident.lat, accident.lon], [37.482665, 127.135521]);
    assert.deepEqual(accident.sources.map((source) => source.source), ['its']);
    assert.equal(accident.construction, false);
    assert.match(accident.id, /^its-[0-9a-f]{16}$/);
  });

  it('keeps one report as one incident and gives it the same id on every read', () => {
    const first = parseItsEvents(itsBody([itsRow({})])).incidents[0].id;
    assert.equal(parseItsEvents(itsBody([itsRow({})])).incidents[0].id, first);
    assert.notEqual(parseItsEvents(itsBody([itsRow({ roadDrcType: '기점' })])).incidents[0].id, first);
  });

  it('classifies by the agency labels', () => {
    const kinds = (rows: Record<string, string>[]) => parseItsEvents(itsBody(rows)).incidents.map((entry) => [entry.kind, entry.subtype]);
    assert.deepEqual(kinds([
      itsRow({ eventType: '공사', eventDetailType: '작업' }),
      itsRow({ eventType: '기타돌발', eventDetailType: '고장', coordX: '127.2' }),
      itsRow({ eventType: '기상', eventDetailType: '안개', coordX: '127.3' }),
      itsRow({ eventType: '재난', eventDetailType: '땅꺼짐', coordX: '127.4' }),
    ]), [['공사', '작업'], ['고장', '고장'], ['기상', '안개'], ['재난', '땅꺼짐']]);
  });

  it('marks road works so the screen can hide them, but keeps them', () => {
    const [works] = parseItsEvents(itsBody([itsRow({ eventType: '공사', eventDetailType: '작업' })])).incidents;
    assert.equal(works.kind, '공사');
    assert.equal(works.construction, true);
  });

  it('reads the meaning of a city-road 기타 row from its message tag', () => {
    const { incidents } = parseItsEvents(itsBody([
      itsRow({ type: '시군도', eventType: '기타', eventDetailType: '', roadName: '', roadDrcType: '', message: '<통제>::에스케이로::외북동335::평동교차로::3,4차로::방류수 관로 설치' }),
    ]));
    assert.equal(incidents[0].kind, '통제');
    assert.equal(incidents[0].roadName, '에스케이로');
    assert.equal(incidents[0].direction, '');
  });

  it('drops promotions, congestion, citizen pothole notes and unknown types, and counts them', () => {
    const { incidents, dropped } = parseItsEvents(itsBody([
      itsRow({ eventType: '기타', eventDetailType: '이벤트/홍보', message: '** 화장실 이용불가 **' }),
      itsRow({ eventType: '기타돌발', eventDetailType: '차량증가/정체', message: ' ' }),
      itsRow({ type: '시군도', eventType: '교통사고', eventDetailType: '', message: '<사고>::[국토교통부 도로안심ㆍ서비스 국민참여단] 포트홀이 발생하였습니다. 도로파손제보(450207)' }),
      itsRow({ eventType: '기타', eventDetailType: '', message: '아무 말' }),
      itsRow({ eventType: '새종류' }),
      itsRow({}),
    ]));
    assert.equal(dropped, 5);
    assert.deepEqual(incidents.map((entry) => entry.kind), ['교통사고']);
  });

  it('drops rows without a usable place', () => {
    const { incidents, dropped } = parseItsEvents(itsBody([itsRow({ coordX: '', coordY: '' }), itsRow({ coordX: '0', coordY: '0' }), itsRow({ coordX: '300' })]));
    assert.equal(incidents.length, 0);
    assert.equal(dropped, 3);
  });

  it('turns a single row delivered as an object into one incident, and an empty answer into none', () => {
    assert.equal(parseItsEvents({ header: { resultCode: 0 }, body: { totalCount: 1, items: itsRow({}) } }).incidents.length, 1);
    assert.deepEqual(parseItsEvents({ header: { resultCode: 0 }, body: { totalCount: 0 } }), { incidents: [], dropped: 0 });
  });

  it('refuses an answer that is not an ITS event list rather than reading it as empty', () => {
    assert.throws(() => parseItsEvents(itsBody([], 4005)));
    assert.throws(() => parseItsEvents({ header: { resultCode: 0 } }));
    assert.throws(() => parseItsEvents({ header: { resultCode: 0 }, body: { totalCount: 3 } }));
    assert.throws(() => parseItsEvents('<html>'));
    assert.throws(() => parseItsEvents(null));
  });
});

describe('UTIC incidents', () => {
  it('reads an accident from the XML', () => {
    const { incidents, dropped } = parseUticIncidents(uticXml(uticRecord({})));
    assert.equal(dropped, 0);
    const [accident] = incidents;
    assert.equal(accident.id, 'utic-L91177826061');
    assert.equal(accident.kind, '교통사고');
    assert.equal(accident.roadName, '서울외곽순환고속도로');
    assert.equal(accident.direction, '종점방향');
    assert.equal(accident.startedAt, kst(2026, 12, 24, 5, 50));
    assert.equal(accident.expectedEndAt, kst(2026, 12, 24, 6, 20));
    assert.equal(accident.updatedAt, accident.startedAt);
    assert.match(accident.text, /^\[사고\] 서울외곽순환고속도로 송파IC 에서/);
    assert.deepEqual([accident.lat, accident.lon], [37.482665, 127.135521]);
    assert.deepEqual(accident.sources.map((source) => source.source), ['utic']);
  });

  it('takes the update time when there is one and keeps a lane that is not a direction out of direction', () => {
    const { incidents } = parseUticIncidents(uticXml(uticRecord({ updateDate: '2026년 12월 24일  05시 59분', lane: '3차로' })));
    assert.equal(incidents[0].updatedAt, kst(2026, 12, 24, 5, 59));
    assert.equal(incidents[0].direction, '');
  });

  it('classifies by the headline tag, and a [사고] about a stopped car is a breakdown', () => {
    const kinds = (records: string[]) => parseUticIncidents(uticXml(...records)).incidents.map((entry) => entry.kind);
    assert.deepEqual(kinds([
      uticRecord({ incidentId: 'a', incidentTitle: '[공사] 제2자유로 킨텍스3교지하차도', incidenteTypeCd: '2' }),
      uticRecord({ incidentId: 'b', incidentTitle: '[통제] 신천대로 중동교지하차도 1차로 주의운전', incidenteTypeCd: '5' }),
      uticRecord({ incidentId: 'c', incidentTitle: '[기상] 영동고속도로 여주JC동측 안개', incidenteTypeCd: '4' }),
      uticRecord({ incidentId: 'd', incidentTitle: '[사고] 판교역로226번길 3차로 고장 차량 판교테크노3사거리 부근, 정지차량', incidenteSubTypeCd: '8' }),
      uticRecord({ incidentId: 'e', incidentTitle: '[재난] 가상 지반 침하', incidenteTypeCd: '9' }),
    ]), ['공사', '통제', '기상', '고장', '재난']);
  });

  it('marks UTIC road works as construction', () => {
    const [works] = parseUticIncidents(uticXml(uticRecord({ incidentTitle: '[공사] 올림픽대로 가상구간', incidenteTypeCd: '2' }))).incidents;
    assert.equal(works.construction, true);
  });

  it('falls back to the numeric code only when the headline has no tag, and drops what neither explains', () => {
    const { incidents, dropped } = parseUticIncidents(uticXml(
      uticRecord({ incidentId: 'x1', incidentTitle: '태그 없는 공사', incidenteTypeCd: '2' }),
      uticRecord({ incidentId: 'x2', incidentTitle: '[행사] 마라톤', incidenteTypeCd: '5' }),
      uticRecord({ incidentId: 'x3', incidentTitle: '태그 없음', incidenteTypeCd: '77' }),
    ));
    assert.deepEqual(incidents.map((entry) => entry.id), ['utic-x1']);
    assert.equal(dropped, 2);
  });

  it('uses the first point of a line or polygon and drops a record with no valid point', () => {
    const { incidents, dropped } = parseUticIncidents(uticXml(
      uticRecord({ incidentId: 'l1', locationDataX: '127.4759', locationDataY: '36.6947', locationData: 'LINE((127.4759 36.6947,127.4753 36.6956))' }),
      uticRecord({ incidentId: 'l2', locationDataX: '0', locationDataY: '0' }),
      uticRecord({ incidentId: 'l3', locationDataX: '', locationDataY: '' }),
    ));
    assert.deepEqual(incidents.map((entry) => entry.id), ['utic-l1']);
    assert.equal(dropped, 2);
  });

  it('decodes XML entities and ignores a repeated id', () => {
    const { incidents, dropped } = parseUticIncidents(uticXml(
      uticRecord({ incidentTitle: '[통제] A&amp;B &lt;터널&gt; 1차로', incidenteTypeCd: '5' }),
      uticRecord({}),
    ));
    assert.equal(incidents.length, 1);
    assert.equal(dropped, 1);
    assert.match(incidents[0].text, /A&B <터널>/);
  });

  it('reads an answer with no records as empty, and refuses one that is not the incident document', () => {
    assert.deepEqual(parseUticIncidents('<result>\n</result>'), { incidents: [], dropped: 0 });
    assert.throws(() => parseUticIncidents('<html><body>접근이 제한되었습니다</body></html>'));
    assert.throws(() => parseUticIncidents(''));
    assert.equal(readUticRecords('<result><record><a>1</a></record></result>')[0].a, '1');
  });
});

describe('merging ITS and UTIC', () => {
  const its = (over: Record<string, string> = {}) => parseItsEvents(itsBody([itsRow(over)])).incidents[0];
  const utic = (over: Record<string, string> = {}) => parseUticIncidents(uticXml(uticRecord(over))).incidents[0];

  it('folds the ITS copy of an incident into the UTIC one and keeps both sources and both wordings', () => {
    const { incidents, merged } = mergeRoadIncidents([its()], [utic()]);
    assert.equal(merged, 1);
    assert.equal(incidents.length, 1);
    const [one] = incidents;
    assert.equal(one.id, 'utic-L91177826061');
    assert.deepEqual(one.sources.map((source) => source.source), ['utic', 'its']);
    assert.deepEqual(one.sources.map((source) => source.text), [utic().text, '(갓길)승용차 관련 사고 처리중']);
    assert.equal(one.startedAt, kst(2026, 12, 24, 5, 50));
  });

  it('merges a copy that is a few metres and a minute away, and not one that is not', () => {
    assert.equal(mergeRoadIncidents([its({ coordX: '127.13575', startDate: '20261224055121' })], [utic()]).merged, 1);
    assert.equal(mergeRoadIncidents([its({ coordX: '127.1370' })], [utic()]).merged, 0, 'about 130 m away');
    assert.equal(mergeRoadIncidents([its({ startDate: '20261224060521' })], [utic()]).merged, 0, 'fifteen minutes later');
    assert.equal(mergeRoadIncidents([its({ startDate: '20261223205021' })], [utic()]).merged, 0, 'nine hours earlier');
  });

  it('never merges across kinds', () => {
    assert.equal(mergeRoadIncidents([its({ eventType: '기타돌발', eventDetailType: '고장' })], [utic()]).merged, 0);
  });

  it('pins the thresholds the 2026-12-24 samples gave', () => {
    assert.equal(ROAD_MERGE_METERS, 50);
  });

  it('matches a breakdown to its [사고]-tagged UTIC twin, and a fog report to its twin', () => {
    const breakdown = mergeRoadIncidents(
      [its({ eventType: '기타돌발', eventDetailType: '고장', message: '(갓길)승용차 고장 처리중' })],
      [utic({ incidentTitle: '[사고] 갓길 고장 차량 정지', incidenteSubTypeCd: '8' })],
    );
    assert.equal(breakdown.merged, 1);
    assert.equal(breakdown.incidents[0].kind, '고장');
    const fog = mergeRoadIncidents(
      [its({ eventType: '기상', eventDetailType: '안개', startDate: '20261224055100', message: '"안개"주의' })],
      [utic({ incidentTitle: '[기상] 영동고속도로 여주JC동측 안개', incidenteTypeCd: '4' })],
    );
    assert.equal(fog.merged, 1);
    assert.equal(fog.incidents[0].subtype, '안개');
  });

  it('pairs one ITS report with one UTIC incident only, the closest first', () => {
    const near = its({ coordX: '127.135521', linkId: '1' });
    const far = its({ coordX: '127.13590', linkId: '2', roadDrcType: '기점' });
    const { incidents, merged } = mergeRoadIncidents([far, near], [utic()]);
    assert.equal(merged, 1);
    assert.equal(incidents.length, 2);
    assert.equal(incidents.find((entry) => entry.id.startsWith('utic-'))?.sources[1].reportId, '1');
  });

  it('keeps unmatched reports of both agencies', () => {
    const { incidents, merged } = mergeRoadIncidents([its({ coordX: '128.5' })], [utic()]);
    assert.equal(merged, 0);
    assert.deepEqual(incidents.map((entry) => entry.id.split('-')[0]).sort(), ['its', 'utic']);
  });

  it('needs a start time on both sides', () => {
    assert.equal(mergeRoadIncidents([its({ startDate: '' })], [utic()]).merged, 0);
  });
});

describe('ITS stretches reported once for each end', () => {
  const weather = (over: Record<string, string>) => itsRow({
    eventType: '기상', eventDetailType: '강우', startDate: '20261223171346', roadName: '순천완주선', roadNo: '27',
    message: '"빗길"주의', ...over,
  });
  // The two ends of the same stretch, as the 2026-12-24 sample gave them (about 25 km apart).
  const startEnd = [
    weather({ roadDrcType: '기점', coordX: '127.315416', coordY: '35.631036', linkId: '3160033200' }),
    weather({ roadDrcType: '종점', coordX: '127.306495', coordY: '35.408172', linkId: '3100048600' }),
  ];

  it('shows one incident for a stretch given as a 기점 row and a 종점 row of the same report', () => {
    const { incidents, dropped } = parseItsEvents(itsBody(startEnd));
    assert.equal(dropped, 0);
    assert.equal(incidents.length, 1);
    assert.equal(incidents[0].stretch, true);
    assert.equal(incidents[0].direction, '');
    assert.deepEqual([incidents[0].lat, incidents[0].lon], [35.631036, 127.315416], 'placed at the 기점 end');
    assert.match(incidents[0].id, /^its-[0-9a-f]{16}$/);
    assert.equal(parseItsEvents(itsBody([...startEnd].reverse())).incidents[0].id, incidents[0].id, 'same id whatever the order');
  });

  it('does not fold when the road, the text, the kind or the start differs', () => {
    for (const change of [{ roadName: '호남선' }, { message: '"안개"주의' }, { eventDetailType: '안개' }, { startDate: '20261223171446' }]) {
      const rows = [startEnd[0], { ...startEnd[1], ...change }];
      assert.equal(parseItsEvents(itsBody(rows)).incidents.length, 2, JSON.stringify(change));
    }
  });

  it('does not fold when the pairing is not exactly one 기점 and one 종점', () => {
    const third = weather({ roadDrcType: '종점', coordX: '127.4', coordY: '35.2', linkId: '9' });
    assert.equal(parseItsEvents(itsBody([...startEnd, third])).incidents.length, 3, 'three rows are not known to be one stretch');
    assert.equal(parseItsEvents(itsBody([startEnd[0], { ...startEnd[0], linkId: '5', coordX: '127.6' }])).incidents.length, 2, 'two 기점 rows far apart');
    assert.equal(parseItsEvents(itsBody([startEnd[1], { ...startEnd[1], linkId: '5', coordX: '127.9' }])).incidents.length, 2, 'two 종점 rows far apart');
  });

  it('folds a city-road report said twice at the same spot, and only within 150 m', () => {
    const city = (over: Record<string, string>) => itsRow({
      type: '시군도', eventType: '공사', eventDetailType: '', roadName: '', roadNo: '', roadDrcType: '', startDate: '20261103000000',
      message: '<공사>::강변북로::아차산대교::양방향::1차로::[공사] 보수공사/ 부분통제::유지보수  서울청', ...over,
    });
    const twice = parseItsEvents(itsBody([
      city({ coordX: '127.11257', coordY: '37.552888', linkId: '1' }),
      city({ coordX: '127.112927', coordY: '37.553699', linkId: '2' }),
    ]));
    assert.equal(twice.incidents.length, 1);
    assert.equal(twice.incidents[0].stretch, false);
    const far = parseItsEvents(itsBody([
      city({ coordX: '127.11257', coordY: '37.552888', linkId: '1' }),
      city({ coordX: '127.1140', coordY: '37.553699', linkId: '2' }),
    ]));
    assert.equal(far.incidents.length, 2, 'about 180 m apart');
  });

  it('keeps a stretch merged into a UTIC incident as one incident with the ITS road number', () => {
    const one = parseItsEvents(itsBody([itsRow({ roadDrcType: '기점' }), itsRow({ roadDrcType: '종점', coordX: '127.2', coordY: '37.4', linkId: '77' })])).incidents;
    assert.equal(one.length, 1);
    assert.equal(one[0].roadClass, 'expressway');
    assert.equal(one[0].roadNo, '100');
  });
});

describe('a start the agency gave only the day of', () => {
  const its = (over: Record<string, string> = {}) => parseItsEvents(itsBody([itsRow({ eventType: '공사', eventDetailType: '작업', ...over })])).incidents[0];
  const utic = (over: Record<string, string> = {}) => parseUticIncidents(uticXml(uticRecord({
    incidenteTypeCd: '2', incidenteSubTypeCd: '', incidentTitle: '[공사] 올림픽대로 작업', startDate: '2026년 12월 21일  10시 00분', ...over,
  }))).incidents[0];

  it('marks a KST midnight start as a date', () => {
    assert.equal(isKstMidnight(kst(2026, 12, 21)), true);
    assert.equal(isKstMidnight(kst(2026, 12, 21, 0, 1)), false);
    assert.equal(isKstMidnight(0), false);
    assert.equal(its({ startDate: '20261221000000' }).dateOnly, true);
    assert.equal(its({ startDate: '20261221090000' }).dateOnly, false);
    assert.equal(utic({ startDate: '2026년 12월 21일  00시 00분' }).dateOnly, true, 'UTIC works at 00:00');
    assert.equal(utic({ incidentTitle: '[사고] 올림픽대로 사고', incidenteTypeCd: '1', startDate: '2026년 12월 21일  00시 00분' }).dateOnly, false, 'an accident at midnight is a real time');
  });

  it('merges the ITS date with the UTIC time of the same works, keeping the time', () => {
    const { incidents, merged } = mergeRoadIncidents([its({ startDate: '20261221000000' })], [utic()]);
    assert.equal(merged, 1);
    assert.equal(incidents[0].startedAt, kst(2026, 12, 21, 10));
    assert.equal(incidents[0].dateOnly, false);
  });

  it('merges the other way round too, and two dates stay a date', () => {
    const early = mergeRoadIncidents([its({ startDate: '20261221100000' })], [utic({ startDate: '2026년 12월 21일  00시 00분' })]);
    assert.equal(early.merged, 1);
    assert.equal(early.incidents[0].startedAt, kst(2026, 12, 21, 10));
    assert.equal(early.incidents[0].dateOnly, false);
    const dates = mergeRoadIncidents([its({ startDate: '20261221000000' })], [utic({ startDate: '2026년 12월 21일  00시 00분' })]);
    assert.equal(dates.merged, 1);
    assert.equal(dates.incidents[0].dateOnly, true);
    assert.equal(dates.incidents[0].startedAt, kst(2026, 12, 21));
  });

  it('does not merge a date with a time on another day, another kind, or farther than 50 m', () => {
    assert.equal(mergeRoadIncidents([its({ startDate: '20261220000000' })], [utic()]).merged, 0, 'the day before');
    assert.equal(mergeRoadIncidents([its({ startDate: '20261221000000', eventType: '기상', eventDetailType: '강우' })], [utic()]).merged, 0, 'other kind');
    assert.equal(mergeRoadIncidents([its({ startDate: '20261221000000', coordX: '127.1370' })], [utic()]).merged, 0, 'about 130 m');
  });

  it('still needs a few minutes of agreement when both sides give a time', () => {
    assert.equal(mergeRoadIncidents([its({ startDate: '20261221090000' })], [utic()]).merged, 0, 'an hour apart, both timed');
  });
});

describe('ITS texts of city roads', () => {
  it('reads the road, from and to, lanes and what into plain order', () => {
    assert.equal(
      readItsMessage('<통제>::에스케이로::외북동335::평동교차로::3,4차로::방류수 관로 설치, 주의운전::공사 출퇴근시간대 교통량에 지장없도록 07~09시, 17~21시 공사금지'),
      '외북동335에서 평동교차로 구간, 3,4차로. 방류수 관로 설치, 주의운전. 공사 출퇴근시간대 교통량에 지장없도록 07~09시, 17~21시 공사금지',
    );
    assert.equal(readItsMessage('<공사>::강변북로::아차산대교::양방향::1차로::[공사] 보수공사/ 부분통제::유지보수  서울청'), '아차산대교 양방향, 1차로. [공사] 보수공사/ 부분통제. 유지보수 서울청');
    assert.equal(readItsMessage('<공사>::독산로::장혁빌딩::장혁빌딩::1차로::[공사] 하수관로 정비사업'), '장혁빌딩 부근, 1차로. [공사] 하수관로 정비사업');
  });

  it('leaves a text in another shape alone and keeps the original in text', () => {
    assert.equal(readItsMessage('(갓길)승용차 관련 사고 처리중'), '');
    assert.equal(readItsMessage('<사고>::[국토교통부 도로안심ㆍ서비스 국민참여단] 포트홀'), '');
    const message = '<통제>::에스케이로::외북동335::평동교차로::3,4차로::방류수 관로 설치, 주의운전';
    const [entry] = parseItsEvents(itsBody([itsRow({ type: '시군도', eventType: '기타', eventDetailType: '', roadName: '', roadDrcType: '', message })])).incidents;
    assert.equal(entry.text, message);
    assert.equal(entry.summary, '외북동335에서 평동교차로 구간, 3,4차로. 방류수 관로 설치, 주의운전');
  });
});

describe('route shield class', () => {
  const road = (over: Record<string, unknown>) => itsRoadClass({ type: '고속도로', roadNo: '1', roadName: '경부선', ...over }, String(over.message ?? ''));

  it('gives an expressway shield only to a numbered 노선 of the expressway class', () => {
    assert.deepEqual(road({}), { roadNo: '1', roadClass: 'expressway' });
    assert.deepEqual(road({ roadNo: '100', roadName: '수도권제1순환선' }), { roadNo: '100', roadClass: 'expressway' });
    assert.deepEqual(road({ roadNo: '10', roadName: '남해선(순천-부산)' }), { roadNo: '10', roadClass: 'expressway' });
  });

  it('gives urban expressways and unnumbered roads none', () => {
    for (const [roadNo, roadName] of [['88', '올림픽대로'], ['70', '강변북로'], ['30', '내부순환도로'], ['55', '서부간선도로'],
      ['94', '강남순환도시고속도로'], ['61', '동부간선도로'], ['44', '북부간선도로'], ['130', '인천국제공항고속도로']]) {
      assert.equal(road({ roadNo, roadName }).roadClass, '', roadName);
    }
    assert.equal(road({ roadNo: '-', roadName: '동해선(포항-영덕)' }).roadClass, '');
    assert.equal(road({ roadNo: '', roadName: '경부선' }).roadClass, '');
    assert.equal(road({ roadNo: '0', roadName: '경부선' }).roadClass, '');
  });

  it('gives a national or provincial shield when the name and the message agree', () => {
    assert.deepEqual(road({ type: '국도', roadNo: '4', roadName: '국도4호선' }), { roadNo: '4', roadClass: 'national' });
    assert.deepEqual(road({ type: '국도', roadNo: '47', roadName: '양재대로', message: '<공사>::양재대로::구룡지하차도::수서IC::1차로::x' }), { roadNo: '47', roadClass: 'national' });
    assert.deepEqual(road({ type: '지방도', roadNo: '508', roadName: '오송생명4로', message: '<통제>::오송생명4로::옥산교::옥산교차로::1차로::x' }), { roadNo: '508', roadClass: 'provincial' });
  });

  it('gives none when the message names another road than the row does, or the class is a city road', () => {
    assert.equal(road({ type: '국도', roadNo: '46', roadName: '마포대로', message: '<공사>::강변북로::마포역::강변북로::1차로::x' }).roadClass, '');
    assert.equal(road({ type: '시군도', roadNo: '0', roadName: '국회대로' }).roadClass, '');
    assert.equal(road({ type: '기타', roadNo: '', roadName: '' }).roadClass, '');
    assert.equal(road({ type: '국도', roadNo: '4', roadName: '' }).roadClass, '');
  });

  it('is on the incident, and the UTIC copy takes it from the ITS one when they merge', () => {
    const [its] = parseItsEvents(itsBody([itsRow({})])).incidents;
    assert.deepEqual([its.roadNo, its.roadClass], ['100', 'expressway']);
    const [one] = mergeRoadIncidents([its], parseUticIncidents(uticXml(uticRecord({}))).incidents).incidents;
    assert.deepEqual([one.roadNo, one.roadClass], ['100', 'expressway']);
    const [alone] = parseUticIncidents(uticXml(uticRecord({}))).incidents;
    assert.equal(alone.roadClass, '', 'UTIC gives no class');
  });
});

describe('expiry and order', () => {
  it('expires an incident only by an end time the agency gave', () => {
    const [open] = parseItsEvents(itsBody([itsRow({})])).incidents;
    const [ended] = parseUticIncidents(uticXml(uticRecord({}))).incidents;
    const now = kst(2026, 12, 24, 6, 30);
    assert.equal(isExpired(open, now), false);
    assert.equal(isExpired(ended, now), true);
    assert.equal(isExpired(ended, kst(2026, 12, 24, 6, 10)), false);
  });

  it('sorts newest first, a warning by the time it was reported', () => {
    const list = [
      ...parseItsEvents(itsBody([itsRow({ startDate: '20261201000000', coordX: '127.2' }), itsRow({ startDate: '20261224050000', coordX: '127.3' })])).incidents,
      ...parseKmaWarnings(pwn('o 강풍주의보 : 서울', 202612240300)).incidents,
    ];
    assert.deepEqual(sortIncidents(list).map((entry) => entry.startedAt || entry.updatedAt), [
      kst(2026, 12, 24, 5), kst(2026, 12, 24, 3), kst(2026, 12, 1),
    ]);
  });
});

const eqItem = (over: Record<string, unknown>) => ({
  cnt: 1, fcTp: 3, inT: '최대진도 Ⅴ(충남),Ⅳ(전북)', lat: 36.09, loc: '충남 서천군 동쪽 9km 지역', lon: 126.79, mt: 3.6,
  rem: '지진 발생 인근 지역은 일부 피해가 발생할 수 있으니 안전에 주의하기 바람.', stnId: 108, tmEqk: 20261222235824, tmFc: 202612230002, tmSeq: 1482, dep: 12, ...over,
});
const eqBody = (...items: unknown[]) => ({
  response: { header: { resultCode: '00', resultMsg: 'NORMAL_SERVICE' }, body: { dataType: 'JSON', items: { item: items }, totalCount: items.length } },
});

describe('KMA earthquakes', () => {
  it('turns the early estimate and the confirmed report of one earthquake into one, taking the confirmed values', () => {
    const early = eqItem({ fcTp: 14, mt: 4.2, dep: 0, tmFc: 202612222358, tmSeq: 1481, inT: '최대진도 Ⅴ(전북,충남)', rem: '위 정보는 P파만을 이용하여 자동 추정한 정보임.' });
    const { incidents, dropped } = parseKmaEarthquakes(eqBody(eqItem({}), early));
    assert.equal(dropped, 0);
    assert.equal(incidents.length, 1);
    const [quake] = incidents;
    assert.equal(quake.kind, '지진');
    assert.equal(quake.magnitude, 3.6);
    assert.equal(quake.level, '확정');
    assert.equal(quake.startedAt, kst(2026, 12, 22, 23, 58, 24));
    assert.equal(quake.updatedAt, kst(2026, 12, 23, 0, 2));
    assert.deepEqual([quake.lat, quake.lon], [36.09, 126.79]);
    assert.equal(quake.title, '충남 서천군 동쪽 9km 지역 규모 3.6');
    assert.match(quake.text, /깊이 12km/);
    assert.deepEqual(quake.sources.map((source) => source.reportId), ['1481', '1482']);
    assert.equal(quake.id, 'kma-eq-20261222235824');
    assert.ok(!/4\.2/.test(quake.text));
  });

  it('keeps an early estimate that has no confirmed report, marked as such', () => {
    const { incidents } = parseKmaEarthquakes(eqBody(eqItem({ fcTp: 14, mt: 4.2 })));
    assert.equal(incidents.length, 1);
    assert.equal(incidents[0].level, '조기 추정');
    assert.equal(incidents[0].magnitude, 4.2);
  });

  it('keeps the id the early estimate had when the confirmed report arrives with a slightly different origin time', () => {
    const early = eqItem({ fcTp: 14, tmEqk: 20261222235820 });
    assert.equal(parseKmaEarthquakes(eqBody(eqItem({}), early)).incidents[0].id, 'kma-eq-20261222235820');
    assert.equal(parseKmaEarthquakes(eqBody(early)).incidents[0].id, 'kma-eq-20261222235820');
  });

  it('does not merge reports that are far apart in time or place, and does not merge two into one confirmed report', () => {
    assert.equal(parseKmaEarthquakes(eqBody(eqItem({}), eqItem({ fcTp: 14, tmEqk: 20261223000200 }))).incidents.length, 2, '4 minutes apart');
    assert.equal(parseKmaEarthquakes(eqBody(eqItem({}), eqItem({ fcTp: 14, lat: 37.5 }))).incidents.length, 2, 'about 160 km apart');
    const second = eqItem({ fcTp: 14, tmEqk: 20261222235830, tmSeq: 9 });
    assert.equal(parseKmaEarthquakes(eqBody(eqItem({}), eqItem({ fcTp: 14 }), second)).incidents.length, 2, 'one early report is left over');
  });

  it('leaves out foreign and unknown report types and counts them', () => {
    const { incidents, dropped } = parseKmaEarthquakes(eqBody(eqItem({ fcTp: 5, loc: '일본 규슈', lat: 33.2, lon: 130.5 }), eqItem({ fcTp: 99 }), eqItem({ lat: 0 })));
    assert.equal(incidents.length, 0);
    assert.equal(dropped, 3);
  });

  it('reads NO_DATA as an empty period, a single item given as an object, and refuses an error answer', () => {
    assert.deepEqual(parseKmaEarthquakes({ response: { header: { resultCode: '03', resultMsg: 'NO_DATA' } } }), { incidents: [], dropped: 0 });
    const single = { response: { header: { resultCode: '00' }, body: { items: { item: eqItem({}) } } } };
    assert.equal(parseKmaEarthquakes(single).incidents.length, 1);
    assert.throws(() => parseKmaEarthquakes({ response: { header: { resultCode: '99', resultMsg: '최대 조회 기간은 오늘 기준으로 3일 전까지입니다.' } } }));
    assert.throws(() => parseKmaEarthquakes({ OpenAPI_ServiceResponse: { cmmMsgHeader: { returnReasonCode: '30' } } }));
    assert.throws(() => parseKmaEarthquakes(null));
  });
});

const pwn = (t6: string, tmFc: number | string = 202612212200, extra: Record<string, unknown> = {}) => ({
  response: {
    header: { resultCode: '00', resultMsg: 'NORMAL_SERVICE' },
    body: { dataType: 'JSON', items: { item: [{ other: 'o 없음\r\n\r\n', t6, t7: 'o 없음', tmEf: 202612220000, tmFc, tmSeq: 221, ...extra }] } },
  },
});

describe('KMA warnings in force', () => {
  it('reads "none in force" as no incidents', () => {
    for (const none of ['o 없 음', 'o 없음\r\n\r\n', '']) assert.deepEqual(parseKmaWarnings(pwn(none)), { incidents: [], dropped: 0 }, JSON.stringify(none));
  });

  it('makes one incident per kind of warning, with its level and the zones as the agency wrote them', () => {
    const { incidents } = parseKmaWarnings(pwn('o 풍랑주의보 : 남해동부바깥먼바다, 제주도남동쪽바깥먼바다\r\no 강풍경보 : 울릉도.독도\r\n', 202612212200));
    assert.equal(incidents.length, 2);
    const [wind, wave] = [incidents.find((entry) => entry.subtype === '풍랑주의보')!, incidents.find((entry) => entry.subtype === '강풍경보')!];
    assert.equal(wind.kind, '기상');
    assert.equal(wind.level, '주의보');
    assert.equal(wave.level, '경보');
    assert.deepEqual(wind.areaNames, ['남해동부바깥먼바다', '제주도남동쪽바깥먼바다']);
    assert.equal(wind.text, '풍랑주의보 : 남해동부바깥먼바다, 제주도남동쪽바깥먼바다');
    assert.equal(wind.updatedAt, kst(2026, 12, 21, 22));
    assert.equal(wind.startedAt, 0);
    assert.deepEqual(wind.sources.map((source) => [source.source, source.reportId]), [['kma-warning', '221']]);
  });

  it('places land zones by province and leaves sea zones as location unknown instead of dropping them', () => {
    const { incidents } = parseKmaWarnings(pwn('o 풍랑주의보 : 남해동부바깥먼바다, 제주도앞바다(제주도동부앞바다, 제주도서부앞바다)\r\no 건조주의보 : 강원도(속초, 고성), 경기북부, 전남, 광주광역시'));
    const sea = incidents.find((entry) => entry.subtype === '풍랑주의보')!;
    assert.deepEqual(sea.provinces, []);
    assert.deepEqual(sea.unmappedAreas, ['남해동부바깥먼바다', '제주도앞바다']);
    const dry = incidents.find((entry) => entry.subtype === '건조주의보')!;
    assert.deepEqual(dry.provinces, ['41', '42', '46']);
    assert.deepEqual(dry.unmappedAreas, []);
  });

  it('joins a list that wraps onto indented lines to its entry', () => {
    const { incidents } = parseKmaWarnings(pwn('o 한파주의보 : 서울, 인천,\r\n      경기북부, 경기남부\r\no 대설주의보 : 강원북부산지'));
    assert.deepEqual(incidents.find((entry) => entry.subtype === '한파주의보')!.provinces, ['11', '28', '41']);
    assert.deepEqual(incidents.find((entry) => entry.subtype === '대설주의보')!.provinces, ['42']);
  });

  it('gives a warning the same id on every read and a different one per kind', () => {
    const one = parseKmaWarnings(pwn('o 강풍주의보 : 서울\r\no 호우주의보 : 서울')).incidents;
    const again = parseKmaWarnings(pwn('o 강풍주의보 : 서울, 인천')).incidents;
    assert.equal(one[0].id, again[0].id);
    assert.notEqual(one[0].id, one[1].id);
  });

  it('refuses an answer that is not a KMA answer and treats an empty body as nothing in force', () => {
    assert.throws(() => parseKmaWarnings({ OpenAPI_ServiceResponse: { cmmMsgHeader: { returnReasonCode: '30' } } }));
    assert.throws(() => parseKmaWarnings('<html>'));
    assert.deepEqual(parseKmaWarnings({ response: { header: { resultCode: '03' } } }), { incidents: [], dropped: 0 });
  });
});

const airItem = (over: Record<string, string | null>) => ({
  clearVal: null, sn: '292', districtName: '충북', dataDate: '2026-11-28', issueVal: '75', issueTime: '02:00',
  clearDate: '--', issueDate: '2026-11-28', moveName: '북부권역', clearTime: ':00', issueGbn: '주의보', itemCode: 'PM25', ...over,
});
const airBody = (...items: unknown[]) => ({ response: { header: { resultCode: '00', resultMsg: 'NORMAL_CODE' }, body: { totalCount: items.length, items, pageNo: 1, numOfRows: 100 } } });

describe('AirKorea alerts', () => {
  it('keeps an alert that has not been cleared, with its province and the agency fields as text', () => {
    const { incidents } = parseAirKoreaAlerts(airBody(airItem({})));
    assert.equal(incidents.length, 1);
    const [alert] = incidents;
    assert.equal(alert.kind, '대기');
    assert.equal(alert.level, '주의보');
    assert.equal(alert.subtype, '초미세먼지(PM2.5)');
    assert.equal(alert.title, '초미세먼지(PM2.5) 주의보');
    assert.deepEqual(alert.provinces, ['43']);
    assert.deepEqual(alert.areaNames, ['충북 북부권역']);
    assert.equal(alert.text, '충북 북부권역 초미세먼지(PM2.5) 주의보 발령 (발령 시 75㎍/㎥)');
    assert.equal(alert.startedAt, kst(2026, 11, 28, 2));
    assert.equal(alert.id, 'air-2026-11-28-292');
  });

  it('reads the markers of an alert still in force as not cleared (clearDate "--", clearTime ":00", as seen 2026-12-24)', () => {
    assert.equal(parseAirKoreaAlerts(airBody(airItem({}))).incidents.length, 1);
    assert.equal(parseAirKoreaAlerts(airBody(airItem({ clearDate: '' }))).incidents.length, 1);
    assert.equal(parseAirKoreaAlerts(airBody(airItem({ clearDate: null }))).incidents.length, 1);
  });

  it('leaves out an alert that was cleared', () => {
    assert.deepEqual(parseAirKoreaAlerts(airBody(airItem({ clearDate: '2026-11-28', clearTime: '08:00' }))), { incidents: [], dropped: 0 });
  });

  it('keeps an alert for a region it cannot place, as location unknown', () => {
    const [alert] = parseAirKoreaAlerts(airBody(airItem({ districtName: '가상도' }))).incidents;
    assert.deepEqual(alert.provinces, []);
    assert.deepEqual(alert.unmappedAreas, ['가상도 북부권역']);
  });

  it('maps the old 광주 and 전남 districts to the merged province', () => {
    const codes = parseAirKoreaAlerts(airBody(airItem({ districtName: '광주', sn: '1' }), airItem({ districtName: '전남', sn: '2' }), airItem({ districtName: '전남광주', sn: '3' }))).incidents.map((entry) => entry.provinces);
    assert.deepEqual(codes, [['46'], ['46'], ['46']]);
  });

  it('labels the coarse dust items and tells 경보 from 주의보', () => {
    const [alert] = parseAirKoreaAlerts(airBody(airItem({ itemCode: 'PM10', issueGbn: '경보' }))).incidents;
    assert.equal(alert.subtype, '미세먼지(PM10)');
    assert.equal(alert.level, '경보');
  });

  it('reads an answer with no items as empty and refuses an error answer', () => {
    assert.deepEqual(parseAirKoreaAlerts({ response: { header: { resultCode: '00' }, body: { totalCount: 0, items: '' } } }), { incidents: [], dropped: 0 });
    assert.throws(() => parseAirKoreaAlerts({ response: { header: { resultCode: '30', resultMsg: 'SERVICE KEY IS NOT REGISTERED ERROR' } } }));
    assert.throws(() => parseAirKoreaAlerts(null));
  });
});
