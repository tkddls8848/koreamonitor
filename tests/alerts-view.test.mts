// 경보 화면의 순수 헬퍼: 정렬·필터, 위치 정밀도 표기, 같은 자리 핀 배치.
import assert from 'node:assert/strict';
import { test } from 'node:test';
import {
  alertPinKey, alertPlaceLine, alertPrecisionRing, alertSignalSummary, countByStatus, filterAlerts, isMappable, layoutPins, PIN_CLUSTER_ABOVE,
} from '../src/services/alerts-view';

const alert = (id: string, status: string, kind: string, extra: Record<string, unknown> = {}) => ({
  id, kind, status, lastSeenAt: 1_000, firstSeenAt: 500, signalCount: 1,
  place: { name: '하르키우', iso2: 'UA', lat: 49.98, lon: 36.25, precision: 'city' }, ...extra,
}) as never;
const all = new Set(['confirmed', 'likely', 'single', 'party-only', 'contradicted', 'expired']);

test('alerts are filtered by state and kind, newest update first, never mutating the input', () => {
  const input = [alert('old', 'confirmed', 'strike', { lastSeenAt: 100 }), alert('new', 'single', 'outage', { lastSeenAt: 900 }),
    alert('mid', 'likely', 'clash', { lastSeenAt: 500 }), alert('tie-b', 'likely', 'clash', { lastSeenAt: 500 })];
  const snapshot = input.map((entry) => entry);
  assert.deepEqual(filterAlerts(input, { statuses: all, kindFilter: 'all' }).map((entry) => entry.id), ['new', 'mid', 'tie-b', 'old']);
  assert.deepEqual(filterAlerts(input, { statuses: new Set(['likely']), kindFilter: 'conflict' }).map((entry) => entry.id), ['mid', 'tie-b']);
  assert.deepEqual(filterAlerts(input, { statuses: all, kindFilter: 'outage' }).map((entry) => entry.id), ['new']);
  assert.deepEqual(input, snapshot);
});

test('a place filter keeps only the alerts pinned at that place', () => {
  const a = alert('a', 'single', 'strike');
  const b = alert('b', 'single', 'strike', { place: { name: '키이우', iso2: 'UA', lat: 50.45, lon: 30.52, precision: 'city' } });
  const nowhere = alert('c', 'single', 'strike', { place: { name: '', iso2: '', lat: 0, lon: 0, precision: 'none' } });
  assert.deepEqual(filterAlerts([a, b, nowhere], { statuses: all, kindFilter: 'all', placeKey: alertPinKey(a) }).map((entry) => entry.id), ['a']);
});

test('state chip counts follow the kind filter', () => {
  const list = [alert('a', 'confirmed', 'strike'), alert('b', 'confirmed', 'outage'), alert('c', 'single', 'clash')];
  assert.deepEqual(countByStatus(list, 'all'), { confirmed: 2, single: 1 });
  assert.deepEqual(countByStatus(list, 'conflict'), { confirmed: 1, single: 1 });
  assert.deepEqual(countByStatus(list, 'outage'), { confirmed: 1 });
});

test('only located alerts get a pin; precision none, 0,0 and out-of-range stay in the list', () => {
  const at = (lat: number, lon: number, precision: string) => ({ place: { name: 'x', iso2: 'UA', lat, lon, precision } }) as never;
  assert.equal(isMappable(at(49.98, 36.25, 'city')), true);
  assert.equal(isMappable(at(0, 0, 'point')), false);
  assert.equal(isMappable(at(10, 10, 'none')), false);
  assert.equal(isMappable(at(95, 10, 'point')), false);
  assert.equal(isMappable(at(10, 200, 'point')), false);
  assert.equal(isMappable(at(Number.NaN, 10, 'point')), false);
  assert.equal(isMappable({} as never), false);
});

test('precision is always spelled out: city, region, approximate country and no location', () => {
  const at = (precision: string, name = '독일') => ({ place: { name, iso2: 'DE', lat: 51, lon: 10, precision } }) as never;
  assert.equal(alertPlaceLine(at('city', '하르키우')), '하르키우 · 도시 단위');
  assert.equal(alertPlaceLine(at('region')), '독일 · 지역 단위');
  assert.equal(alertPlaceLine(at('country')), '독일 · 국가 단위 · 대략');
  assert.equal(alertPlaceLine(at('point', '홍해')), '홍해 · 정확한 위치');
  assert.equal(alertPlaceLine(at('none')), '위치 없음');
  assert.deepEqual(['point', 'city', 'region', 'country'].map(alertPrecisionRing), [0, 0, 15, 22]);
});

test('a merged alert shows its signal count with first and last seen, a single signal shows nothing', () => {
  assert.equal(alertSignalSummary({ signalCount: 1, firstSeenAt: 1, lastSeenAt: 2 }), '');
  const line = alertSignalSummary({ signalCount: 4, firstSeenAt: Date.parse('2026-12-19T01:00:00Z'), lastSeenAt: Date.parse('2026-12-19T09:00:00Z') });
  assert.match(line, /^신호 4회 · 처음 .*KST · 마지막 .*KST$/);
});

test('pins at one place fan out, and a crowd collapses into one count badge', () => {
  const lone = layoutPins([{ id: 'a', key: 'k1' }]);
  assert.deepEqual(lone, [{ id: 'a', dx: 0, dy: 0 }]);
  const few = layoutPins(['a', 'b', 'c'].map((id) => ({ id, key: 'k1' })));
  assert.equal(few.length, 3);
  assert.equal(new Set(few.map((p) => `${p.dx},${p.dy}`)).size, 3, 'every pin has its own spot');
  assert.ok(few.every((p) => !p.cluster));
  const crowd = layoutPins(Array.from({ length: PIN_CLUSTER_ABOVE + 1 }, (_, i) => ({ id: `p${i}`, key: 'k1' })).concat({ id: 'x', key: 'k2' }));
  assert.equal(crowd.length, 2);
  assert.deepEqual(crowd[0]!.cluster?.count, PIN_CLUSTER_ABOVE + 1);
  assert.equal(crowd[0]!.cluster?.ids.length, PIN_CLUSTER_ABOVE + 1);
  assert.equal(crowd[1]!.cluster, undefined);
});
