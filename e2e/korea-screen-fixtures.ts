/**
 * Mocked answers for the KoreaMonitor screen. Values are shaped like the real ones (2026-12-24 samples); the times are
 * relative to the test's clock, so "5 minutes ago" stays 5 minutes ago.
 */
import type { Page, Route } from '@playwright/test';
import type {
  KoreaIncident,
  KoreaSourceStatus,
  ListKoreaIncidentsResponse,
  ListNearbyRoadCamerasResponse,
  NearbyRoadCamera,
} from '../src/generated/client/worldmonitor/infrastructure/v1/service_client';

const MINUTE = 60_000;

export function incident(over: Partial<KoreaIncident> & Pick<KoreaIncident, 'id' | 'kind' | 'title' | 'text'>): KoreaIncident {
  return {
    subtype: '', startedAt: 0, expectedEndAt: 0, updatedAt: 0, hasCoordinates: true, lat: 37.4827, lon: 127.1355, provinces: [], areaNames: [],
    unmappedAreas: [], roadName: '', direction: '', magnitude: 0, level: '', construction: false, locationUnknown: false,
    sources: [{ source: 'its', reportId: over.id, reportedAt: 0, text: over.text }], roadNo: '', roadClass: '', dateOnly: false, summary: '', stretch: false,
    ...over,
  };
}

export function sources(over: Partial<Record<string, Partial<KoreaSourceStatus>>> = {}, now = Date.now()): KoreaSourceStatus[] {
  const base = (id: string, label: string, optional = false): KoreaSourceStatus => ({
    id, label, status: 'ok', lastSuccessAt: now - MINUTE, fetchedAt: now, incidentCount: 1, droppedCount: 0, detail: '', optional,
    ...over[id],
  });
  return [
    base('its', '국토교통부 ITS 돌발상황'),
    base('utic', '경찰청 UTIC 돌발정보'),
    base('kma-earthquake', '기상청 지진정보'),
    base('kma-warning', '기상청 기상특보'),
    base('airkorea', '에어코리아 미세먼지 경보'),
    { ...base('safetydata', '행정안전부 긴급재난문자', true), status: 'key_missing', lastSuccessAt: 0, incidentCount: 0, detail: 'SAFETYDATA_API_KEY is not set', ...over.safetydata },
  ];
}

/** Nine incidents: two on roads, a breakdown, works (one with only a date), an earthquake, and warnings by province. */
export function incidents(now = Date.now()): KoreaIncident[] {
  const kst = (hours: number, minutes = 0) => {
    const day = Math.floor((now + 9 * 60 * MINUTE) / (24 * 60 * MINUTE)) * 24 * 60 * MINUTE - 9 * 60 * MINUTE;
    return day + (hours * 60 + minutes) * MINUTE;
  };
  return [
    incident({
      id: 'acc-1', kind: '교통사고', title: '수도권제1순환선 교통사고', text: '(갓길)승용차 관련 사고 처리중', roadName: '수도권제1순환선', direction: '종점방향',
      startedAt: now - 5 * MINUTE, updatedAt: now - 5 * MINUTE, expectedEndAt: now + 30 * MINUTE, roadNo: '100', roadClass: 'expressway',
      sources: [
        { source: 'utic', reportId: 'u1', reportedAt: now - 5 * MINUTE, text: '[사고] 서울외곽순환고속도로 송파IC 에서 송파구하남시 방향 종점방향 사고' },
        { source: 'its', reportId: 'i1', reportedAt: now - 5 * MINUTE, text: '(갓길)승용차 관련 사고 처리중' },
      ],
    }),
    incident({
      id: 'brk-1', kind: '고장', title: '청주영덕선 고장', text: '(갓길) 대형화물차 고장처리중', roadName: '청주영덕선', direction: '기점방향',
      startedAt: now - 12 * MINUTE, updatedAt: now - 12 * MINUTE, lat: 36.4, lon: 128.2, roadNo: '30', roadClass: 'expressway',
    }),
    incident({
      id: 'ctl-1', kind: '통제', title: '에스케이로 통제', text: '<통제>::에스케이로::외북동335::평동교차로::3,4차로::방류수 관로 설치, 주의운전', roadName: '에스케이로',
      summary: '외북동335에서 평동교차로 구간, 3,4차로. 방류수 관로 설치, 주의운전', startedAt: now - 3 * 60 * MINUTE, updatedAt: now - 3 * 60 * MINUTE, lat: 36.6, lon: 127.4,
    }),
    incident({
      id: 'wrk-1', kind: '공사', construction: true, title: '올림픽대로 공사', text: '[공사] 올림픽대로 노후포장 정비공사 부분통제', roadName: '올림픽대로', roadNo: '', roadClass: '',
      startedAt: kst(10), updatedAt: kst(10), lat: 37.52, lon: 127.0,
    }),
    incident({
      id: 'wrk-2', kind: '공사', construction: true, title: '국도4호선 시설물보수작업', text: '시설물 보수 작업중', roadName: '국도4호선', roadNo: '4', roadClass: 'national',
      startedAt: kst(0), dateOnly: true, updatedAt: kst(0), lat: 35.9, lon: 128.1,
    }),
    incident({
      id: 'eq-1', kind: '지진', title: '충남 서천군 동쪽 9km 지역 규모 3.6', text: '충남 서천군 동쪽 9km 지역 규모 3.6, 깊이 12km', magnitude: 3.6, level: '확정',
      startedAt: now - 2 * 24 * 60 * MINUTE, updatedAt: now - 2 * 24 * 60 * MINUTE, lat: 36.07, lon: 126.8, sources: [{ source: 'kma-earthquake', reportId: 'q1', reportedAt: 0, text: 'x' }],
    }),
    incident({
      id: 'air-1', kind: '대기', title: '초미세먼지(PM2.5) 주의보', text: '충남 북부권역 초미세먼지(PM2.5) 주의보 발령', level: '주의보', hasCoordinates: false, lat: 0, lon: 0,
      provinces: ['44'], areaNames: ['충남 북부권역'], startedAt: now - 2 * 60 * MINUTE, updatedAt: now - 2 * 60 * MINUTE,
      sources: [{ source: 'airkorea', reportId: 'a1', reportedAt: 0, text: 'x' }],
    }),
    incident({
      id: 'wrn-1', kind: '기상', title: '풍랑주의보', text: '풍랑주의보 : 서해중부먼바다', level: '주의보', hasCoordinates: false, lat: 0, lon: 0, locationUnknown: true,
      areaNames: ['서해중부먼바다'], unmappedAreas: ['서해중부먼바다'], updatedAt: now - 60 * MINUTE, sources: [{ source: 'kma-warning', reportId: 'w1', reportedAt: 0, text: 'x' }],
    }),
    incident({
      id: 'dst-1', kind: '재난', title: '청주영덕선 땅꺼짐', text: '땅꺼짐 발생', roadName: '청주영덕선', startedAt: now - 20 * MINUTE, updatedAt: now - 20 * MINUTE, lat: 36.1, lon: 128.3,
    }),
  ];
}

export function cameras(): NearbyRoadCamera[] {
  return [
    { id: 'its-1', name: '[수도권제1순환선] 송파IC', agency: '국가교통정보센터', type: 'expressway', lat: 37.483, lon: 127.136, distanceM: 410 },
    { id: 'its-2', name: '[수도권제1순환선] 서하남IC', agency: '국가교통정보센터', type: 'expressway', lat: 37.49, lon: 127.14, distanceM: 1200 },
    { id: 'its-3', name: '[수도권제1순환선] 장지교', agency: '국가교통정보센터', type: 'expressway', lat: 37.47, lon: 127.12, distanceM: 2100 },
    { id: 'its-4', name: '[수도권제1순환선] 복정교차로', agency: '국가교통정보센터', type: 'expressway', lat: 37.46, lon: 127.13, distanceM: 3400 },
    { id: 'its-5', name: '[수도권제1순환선] 하남JC', agency: '국가교통정보센터', type: 'expressway', lat: 37.45, lon: 127.15, distanceM: 4800 },
  ];
}

export interface MockState {
  incidents: KoreaIncident[];
  sources: KoreaSourceStatus[];
  /** Answer the incident list with this HTTP status instead of the list. */
  failList: number | null;
  nearby: NearbyRoadCamera[];
  listSize: number;
  /** What the stream lookup says for every camera: no address, with this reason. */
  streamReason: string;
  incidentRequests: number;
  streamRequests: string[];
  /** False answers the weather request the way the server does when Open-Meteo does not answer. */
  weather: boolean;
  weatherRequests: number;
}

export function createState(now = Date.now()): MockState {
  return { incidents: incidents(now), sources: sources({}, now), failList: null, nearby: cameras(), listSize: 14786, streamReason: 'upstream_error', incidentRequests: 0, streamRequests: [], weather: true, weatherRequests: 0 };
}

/** Routes every call the screen makes to the mock, and keeps the basemap tiles off the network. */
export async function mockScreen(page: Page, state: MockState): Promise<void> {
  const json = (route: Route, body: unknown, status = 200) => route.fulfill({ status, contentType: 'application/json', body: JSON.stringify(body) });
  await page.route('**/api/infrastructure/v1/list-korea-incidents*', (route) => {
    state.incidentRequests += 1;
    if (state.failList) return json(route, { message: 'down' }, state.failList);
    const body: ListKoreaIncidentsResponse = { incidents: state.incidents, sources: state.sources, generatedAt: Date.now(), mergedCount: 1 };
    return json(route, body);
  });
  await page.route('**/api/infrastructure/v1/list-nearby-road-cameras*', (route) => {
    const body: ListNearbyRoadCamerasResponse = { cameras: state.nearby, radiusM: 5000, listSize: state.listSize, listFetchedAt: Date.now() };
    return json(route, body);
  });
  await page.route('**/api/infrastructure/v1/get-road-camera-stream*', (route) => {
    state.streamRequests.push(new URL(route.request().url()).searchParams.get('camera_id') ?? '');
    return json(route, { streamUrl: '', reason: state.streamReason });
  });
  await page.route('**/api/infrastructure/v1/get-place-weather*', (route) => {
    state.weatherRequests += 1;
    const at = Date.UTC(2026, 11, 24, 22, 44);
    return json(route, state.weather
      ? { available: true, temperatureC: 1.7, weatherCode: 0, observedAt: at, sunriseAt: at, sunsetAt: at + 9.6 * 60 * MINUTE }
      : { available: false, temperatureC: 0, weatherCode: 0, observedAt: 0, sunriseAt: 0, sunsetAt: 0 });
  });
  // YouTube is somebody else's server too: the frame stays empty and the player API never arrives.
  await page.route('https://www.youtube.com/**', (route) => (route.request().resourceType() === 'document'
    ? route.fulfill({ status: 200, contentType: 'text/html', body: '<!doctype html><title>player</title>' })
    : route.abort()));
  await page.route('**/api/infrastructure/v1/list-road-cameras*', (route) => json(route, {
    cameras: [{ id: 'its-1', name: '송파IC', agency: '', type: 'expressway', lat: 37.483, lon: 127.136 }, { id: 'its-2', name: '서하남IC', agency: '', type: 'expressway', lat: 37.49, lon: 127.14 }], fetchedAt: Date.now(),
  }));
  // The basemap tiles are somebody else's server; the screen has to work without them.
  await page.route('https://tiles.openfreemap.org/**', (route) => route.abort());
}
