import assert from 'node:assert/strict';
import { describe, it } from 'node:test';

import {
  bodyText,
  describeSource,
  distanceText,
  elapsedText,
  endText,
  formatKstDateTime,
  headline,
  incidentSignature,
  kindCounts,
  noCameraReason,
  problemSources,
  provinceAlerts,
  reconcileSelection,
  severityTag,
  shortCameraName,
  sourceChips,
  startedText,
  visibleIncidents,
  workingSourceLabels,
  type Kind,
  type ViewFilter,
} from '../src/korea/model.ts';

const kst = (y: number, mo: number, d: number, h = 0, mi = 0) => Date.UTC(y, mo - 1, d, h - 9, mi);
const NOW = kst(2026, 12, 24, 6, 0);

function make(over: Record<string, unknown> = {}) {
  return {
    id: 'a', kind: '교통사고', subtype: '', title: '수도권제1순환선 교통사고', text: '(갓길)승용차 관련 사고 처리중',
    startedAt: kst(2026, 12, 24, 5, 50), expectedEndAt: 0, updatedAt: kst(2026, 12, 24, 5, 50), hasCoordinates: true,
    lat: 37.48, lon: 127.13, provinces: [] as string[], areaNames: [] as string[], unmappedAreas: [] as string[],
    roadName: '수도권제1순환선', direction: '종점방향', magnitude: 0, level: '', construction: false, locationUnknown: false,
    sources: [{ source: 'its', reportId: '1', reportedAt: 0, text: 'x' }], roadNo: '100', roadClass: 'expressway',
    dateOnly: false, summary: '', stretch: false,
    ...over,
  } as never;
}
type Incident = ReturnType<typeof make>;

const filter = (kinds: Kind[] = [], showConstruction = false): ViewFilter => ({ kinds: new Set(kinds), showConstruction });

describe('what is shown', () => {
  const list: Incident[] = [
    make({ id: 'a' }),
    make({ id: 'b', kind: '공사', construction: true }),
    make({ id: 'c', kind: '기상' }),
    make({ id: 'd', kind: '고장' }),
  ];

  it('hides road works until they are switched on, and shows every kind with no filter', () => {
    assert.deepEqual(visibleIncidents(list, filter()).map((entry) => entry.id), ['a', 'c', 'd']);
    assert.deepEqual(visibleIncidents(list, filter([], true)).map((entry) => entry.id), ['a', 'b', 'c', 'd']);
  });

  it('shows only the chosen kinds, and works only when both the kind and the switch allow', () => {
    assert.deepEqual(visibleIncidents(list, filter(['기상', '고장'])).map((entry) => entry.id), ['c', 'd']);
    assert.deepEqual(visibleIncidents(list, filter(['공사'])).map((entry) => entry.id), [], 'switch off');
    assert.deepEqual(visibleIncidents(list, filter(['공사'], true)).map((entry) => entry.id), ['b']);
  });

  it('counts per kind and in total, and tells how many works the switch would add', () => {
    const off = kindCounts(list, false);
    assert.equal(off.total, 3);
    assert.equal(off.construction, 1);
    assert.equal(off.counts['공사'], 1);
    assert.equal(off.counts['교통사고'], 1);
    assert.equal(kindCounts(list, true).total, 4);
  });

  it('keeps a kind it does not know out of every count', () => {
    assert.equal(kindCounts([make({ kind: '새종류' })], true).total, 0);
    assert.equal(visibleIncidents([make({ kind: '새종류' })], filter(['교통사고'])).length, 0);
  });
});

describe('time words', () => {
  it('writes minutes, hours and days since the start', () => {
    assert.equal(elapsedText(make({ startedAt: NOW - 20_000 }), NOW), '방금');
    assert.equal(elapsedText(make({ startedAt: kst(2026, 12, 24, 5, 55) }), NOW), '5분 전');
    assert.equal(elapsedText(make({ startedAt: kst(2026, 12, 24, 3, 0) }), NOW), '3시간 전');
    assert.equal(elapsedText(make({ startedAt: kst(2026, 12, 22, 5, 0) }), NOW), '2일 전');
    assert.equal(elapsedText(make({ startedAt: NOW + 600_000 }), NOW), '방금', 'a clock a little ahead is not negative');
  });

  it('shows the date, never "hours ago", when the agency gave only a date', () => {
    const works = make({ startedAt: kst(2026, 12, 21), dateOnly: true });
    assert.equal(elapsedText(works, NOW), '12.21 시작');
    assert.equal(startedText(works, NOW), '12.21 (시각 미상)');
    assert.equal(elapsedText(make({ startedAt: kst(2025, 12, 21), dateOnly: true }), NOW), '2025.12.21 시작');
  });

  it('says when a warning without a start was reported', () => {
    const warning = make({ startedAt: 0, updatedAt: kst(2026, 12, 24, 5, 0), hasCoordinates: false });
    assert.equal(elapsedText(warning, NOW), '발표 1시간 전');
    assert.equal(startedText(warning, NOW), '12.24 05:00 발표 (1시간 전)');
    assert.equal(elapsedText(make({ startedAt: 0, updatedAt: 0 }), NOW), '');
  });

  it('reads times as KST whatever the browser zone', () => {
    assert.equal(formatKstDateTime(Date.UTC(2026, 11, 23, 20, 50), NOW), '12.24 05:50');
    assert.equal(startedText(make(), NOW), '12.24 05:50 (10분 전)');
  });

  it('writes the expected end as a clock on the same day', () => {
    assert.equal(endText(make({ expectedEndAt: kst(2026, 12, 24, 6, 20) }), NOW), '06:20 예정');
    assert.equal(endText(make({ expectedEndAt: kst(2026, 12, 26, 18, 0) }), NOW), '12.26 18:00 예정');
    assert.equal(endText(make(), NOW), '');
  });

  it('shortens a camera name for its button by the road in brackets, and keeps a name that is only that', () => {
    assert.equal(shortCameraName('[광주대구선] 동례교'), '동례교');
    assert.equal(shortCameraName('[중부내륙선] 낙동분기점1'), '낙동분기점1');
    assert.equal(shortCameraName('송파IC'), '송파IC');
    assert.equal(shortCameraName('[광주대구선]'), '[광주대구선]');
  });

  it('writes a distance in metres under a kilometre', () => {
    assert.equal(distanceText(412), '410 m');
    assert.equal(distanceText(4), '10 m');
    assert.equal(distanceText(1234), '1.2 km');
    assert.equal(distanceText(4980), '5.0 km');
  });
});

describe('words for one incident', () => {
  it('takes the magnitude off an earthquake title and gives it its own tag', () => {
    const quake = make({ kind: '지진', title: '충남 서천군 동쪽 9km 지역 규모 3.6', magnitude: 3.6 });
    assert.equal(headline(quake), '충남 서천군 동쪽 9km 지역');
    assert.equal(severityTag(quake), '규모 3.6');
  });

  it('tags a warning with its level and gives a road incident none', () => {
    assert.equal(severityTag(make({ kind: '기상', level: '경보' })), '경보');
    assert.equal(severityTag(make()), '');
  });

  it('shows the plain reading when there is one, and the agency text when not', () => {
    assert.equal(bodyText(make({ summary: '외북동335에서 평동교차로 구간' })), '외북동335에서 평동교차로 구간');
    assert.equal(bodyText(make()), '(갓길)승용차 관련 사고 처리중');
  });

  it('chips each agency once, and the two KMA services under one name', () => {
    assert.deepEqual(sourceChips(make({ sources: [{ source: 'utic', text: '' }, { source: 'its', text: '' }, { source: 'its', text: '' }] })), ['경찰청 UTIC', '국토부 ITS']);
    assert.deepEqual(sourceChips(make({ sources: [{ source: 'kma-earthquake', text: '' }, { source: 'kma-warning', text: '' }] })), ['기상청']);
  });

  it('gives the right reason when no camera can be offered', () => {
    assert.equal(noCameraReason(make()), '');
    assert.equal(noCameraReason(make({ hasCoordinates: false, provinces: ['44'] })), '시도 단위 특보라 가까운 카메라를 고를 수 없습니다.');
    assert.equal(noCameraReason(make({ hasCoordinates: false, provinces: [], locationUnknown: true })), '위치를 알 수 없어 가까운 카메라를 고를 수 없습니다.');
  });
});

describe('sources', () => {
  const source = (over: Record<string, unknown>) => ({
    id: 'its', label: '국토교통부 ITS 돌발상황', status: 'ok', lastSuccessAt: kst(2026, 12, 24, 5, 59), fetchedAt: NOW,
    incidentCount: 12, droppedCount: 0, detail: '', optional: false, ...over,
  }) as never;

  it('says working, nothing now, not received and no key, apart', () => {
    assert.deepEqual([describeSource(source({}), NOW).state, describeSource(source({}), NOW).tone], ['정상', 'ok']);
    assert.deepEqual([describeSource(source({ status: 'empty', incidentCount: 0 }), NOW).state, describeSource(source({ status: 'empty' }), NOW).tone], ['지금 없음', 'ok']);
    assert.deepEqual([describeSource(source({ status: 'failed' }), NOW).state, describeSource(source({ status: 'failed' }), NOW).tone], ['못 받음', 'problem']);
    assert.deepEqual([describeSource(source({ status: 'key_missing', lastSuccessAt: 0 }), NOW).state, describeSource(source({ status: 'key_missing' }), NOW).tone], ['키 설정 전', 'quiet']);
  });

  it('gives the last success time of a source that did not arrive, and says so when it never did', () => {
    assert.equal(describeSource(source({ status: 'failed' }), NOW).note, '마지막 성공 05:59');
    assert.equal(describeSource(source({ status: 'stale' }), NOW).note, '마지막 성공 05:59, 그때 값을 보여 줌');
    assert.equal(describeSource(source({ status: 'failed', lastSuccessAt: 0 }), NOW).note, '아직 받은 적 없음');
    assert.equal(describeSource(source({ status: 'failed', lastSuccessAt: kst(2026, 12, 22, 9, 5) }), NOW).note, '마지막 성공 12.22 09:05');
  });

  it('says in words that the monthly call allowance is used up, with the last success', () => {
    const spent = { status: 'failed', detail: 'quota_exceeded' };
    assert.equal(describeSource(source(spent), NOW).note, '이번 달 호출 한도를 다 써서 받지 못하고 있습니다. 마지막 성공 05:59');
    const waiting = { status: 'failed', detail: 'key_pending' };
    assert.equal(describeSource(source(waiting), NOW).note, '인증키 승인을 기다리고 있어 받지 못하고 있습니다. 마지막 성공 05:59');
  });

  it('puts only data that did not arrive in the problem list, never a missing key or the message slot', () => {
    const list = [
      source({ id: 'its', status: 'failed' }),
      source({ id: 'utic', status: 'stale' }),
      source({ id: 'kma-warning', status: 'ok' }),
      source({ id: 'airkorea', status: 'key_missing' }),
      source({ id: 'safetydata', status: 'key_missing', optional: true }),
      source({ id: 'x', status: 'failed', optional: true }),
    ];
    assert.deepEqual(problemSources(list).map((entry) => entry.id), ['its', 'utic']);
    assert.deepEqual(workingSourceLabels(list).length, 1);
  });
});

describe('province alerts', () => {
  const warning = (id: string, level: string, provinces: string[]) => make({ id, kind: '기상', level, provinces, hasCoordinates: false, startedAt: 0 });

  it('paints a province by its highest level and counts the alerts there', () => {
    const alerts = provinceAlerts([warning('1', '주의보', ['44', '41']), warning('2', '경보', ['44']), warning('3', '주의보', ['44'])]);
    assert.deepEqual(alerts.get('44'), { code: '44', level: '경보', count: 3 });
    assert.deepEqual(alerts.get('41'), { code: '41', level: '주의보', count: 1 });
    assert.equal(alerts.has('11'), false);
  });

  it('leaves out alerts with a point, with no level, and with no province', () => {
    assert.equal(provinceAlerts([make({ level: '경보', provinces: ['11'] }), warning('1', '', ['11']), warning('2', '경보', [])]).size, 0);
  });
});

describe('a selection across refreshes', () => {
  const picked = make({ id: 'x', text: 'first wording' });

  it('has nothing to keep when nothing was picked', () => {
    assert.equal(reconcileSelection(null, [make({ id: 'x' })]), null);
  });

  it('takes the fresh copy while the incident is still listed', () => {
    const next = reconcileSelection({ incident: picked, ended: false }, [make({ id: 'y' }), make({ id: 'x', text: 'new wording' })]);
    assert.equal(next?.ended, false);
    assert.equal(next?.incident.text, 'new wording');
  });

  it('marks it ended and keeps its text when it is gone, and revives it if it comes back', () => {
    const gone = reconcileSelection({ incident: picked, ended: false }, [make({ id: 'y' })]);
    assert.equal(gone?.ended, true);
    assert.equal(gone?.incident.text, 'first wording');
    const again = reconcileSelection(gone, [make({ id: 'x', text: 'back' })]);
    assert.equal(again?.ended, false);
    assert.equal(again?.incident.text, 'back');
  });

  it('signs an incident by everything it shows', () => {
    assert.equal(incidentSignature(make()), incidentSignature(make()));
    assert.notEqual(incidentSignature(make()), incidentSignature(make({ text: 'changed' })));
  });
});
