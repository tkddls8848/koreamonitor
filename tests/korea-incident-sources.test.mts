import assert from 'node:assert/strict';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { describe, it } from 'node:test';

import { createCache } from '../server/cache.ts';
import { openStore } from '../server/store.ts';

import {
  createKoreaIncidentService,
  createSourceStore,
  type KoreaSourceStore,
  type SourceHold,
  type SourceSnapshot,
} from '../server/sources/incidents.ts';

// No network: every agency answer is a small synthetic body in the agencies' shapes.

const kst = (y: number, mo: number, d: number, h = 0, mi = 0) => Date.UTC(y, mo - 1, d, h - 9, mi);
const T0 = kst(2026, 12, 24, 6, 0);

const KEYS = { ITS_API_KEY: 'its-secret-0123456789', UTIC_API_KEY: 'utic-secret-0123456789', DATA_GO_KR_SERVICE_KEY: 'dg+secret/0123456789==' };

const itsBody = (rows: object[] = [{ type: '고속도로', eventType: '교통사고', eventDetailType: '사고', startDate: '20261224055021', coordX: '127.135521', coordY: '37.482665', linkId: '1', roadName: '수도권제1순환선', roadDrcType: '종점', message: '(갓길)승용차 관련 사고 처리중', endDate: '' }]) =>
  JSON.stringify({ header: { resultCode: 0, resultMsg: 'SUCCESS' }, body: { totalCount: rows.length, items: rows } });
const uticXml = (records = 1) => `<?xml version="1.0"?><result>${Array.from({ length: records }, (_v, index) => `<record><incidentId>L${index}</incidentId><incidenteTypeCd>1</incidenteTypeCd><incidenteSubTypeCd>255</incidenteSubTypeCd><locationDataX>127.135521</locationDataX><locationDataY>37.482665</locationDataY><incidentTitle>[사고] 서울외곽순환고속도로 송파IC 종점방향 사고</incidentTitle><startDate>2026년 12월 24일  05시 50분</startDate><endDate>2026년 12월 24일  06시 20분</endDate><lane>종점방향</lane><roadName>서울외곽순환고속도로</roadName><updateDate></updateDate></record>`).join('')}</result>`;
const kmaOk = (item: object | null) => JSON.stringify({ response: { header: { resultCode: '00' }, body: { items: { item: item ? [item] : [] } } } });
const earthquake = { fcTp: 3, lat: 36.09, lon: 126.79, mt: 3.6, loc: '충남 서천군 동쪽 9km 지역', tmEqk: 20261224053000, tmFc: 202612240534, tmSeq: 1, dep: 12 };
const warning = { t6: 'o 풍랑주의보 : 남해동부바깥먼바다, 제주도앞바다(제주도동부앞바다)', tmFc: 202612240300, tmSeq: 3 };
const airBody = JSON.stringify({ response: { header: { resultCode: '00' }, body: { totalCount: 0, items: [] } } });

class Clock {
  now = T0;
  tick(ms: number) { this.now += ms; }
}

/** An in-memory stand-in for the shared cache that expires by the test clock. */
function memoryStore(clock: Clock): KoreaSourceStore & { readonly entries: Map<string, SourceSnapshot> } {
  const live = new Map<string, { value: SourceSnapshot; until: number }>();
  const last = new Map<string, SourceSnapshot>();
  const entries = new Map<string, SourceSnapshot>();
  const holds = new Map<string, SourceHold>();
  return {
    entries,
    async readHold(id) { return holds.get(id) ?? null; },
    async writeHold(id, hold) { holds.set(id, hold); },
    async cached(key, ttlSeconds, run) {
      const hit = live.get(key);
      if (hit && clock.now < hit.until) return hit.value;
      const value = await run();
      live.set(key, { value, until: clock.now + ttlSeconds * 1000 });
      entries.set(key, value);
      return value;
    },
    async readLast(id) { return last.get(id) ?? null; },
    async writeLast(id, snapshot) { last.set(id, snapshot); },
  };
}

type Answer = { status?: number; body?: string; throws?: unknown };
type Route = (call: number) => Answer;

function setup(env: Record<string, string | undefined>, routes: Record<string, Route>) {
  const clock = new Clock();
  const store = memoryStore(clock);
  const calls: Record<string, number> = {};
  const urls: string[] = [];
  const logs: string[] = [];
  const fetchImpl = async (input: string) => {
    urls.push(input);
    const host = new URL(input).hostname + new URL(input).pathname;
    const name = Object.keys(routes).find((prefix) => host.includes(prefix));
    assert.ok(name, `unexpected request to ${host}`);
    calls[name] = (calls[name] ?? 0) + 1;
    const answer = routes[name](calls[name]);
    if (answer.throws) throw answer.throws;
    return new Response(answer.body ?? '', { status: answer.status ?? 200 });
  };
  const list = createKoreaIncidentService({ env, store, fetchImpl, now: () => clock.now, log: (line) => logs.push(line) });
  return { list, clock, calls, urls, logs, store };
}

const allRoutes = (): Record<string, Route> => ({
  'openapi.its.go.kr': () => ({ body: itsBody() }),
  'utic.go.kr': () => ({ body: uticXml() }),
  'EqkInfoService': () => ({ body: kmaOk(earthquake) }),
  'WthrWrnInfoService': () => ({ body: kmaOk(warning) }),
  'UlfptcaAlarmInqireSvc': () => ({ body: airBody }),
});

const statusOf = (result: Awaited<ReturnType<ReturnType<typeof setup>['list']>>, id: string) => result.sources.find((source) => source.id === id)!;

describe('the incident list', () => {
  it('combines all sources, merges the ITS and UTIC copy of one accident and reports every source', async () => {
    const { list } = setup(KEYS, allRoutes());
    const result = await list();
    assert.equal(result.generatedAt, T0);
    assert.equal(result.mergedCount, 1);
    assert.deepEqual(result.incidents.map((entry) => entry.kind).sort(), ['교통사고', '기상', '지진']);
    const accident = result.incidents.find((entry) => entry.kind === '교통사고')!;
    assert.deepEqual(accident.sources.map((source) => source.source), ['utic', 'its']);
    assert.deepEqual(result.sources.map((source) => [source.id, source.status]), [
      ['its', 'ok'], ['utic', 'ok'], ['kma-earthquake', 'ok'], ['kma-warning', 'ok'], ['airkorea', 'empty'], ['safetydata', 'key_missing'],
    ]);
    assert.equal(statusOf(result, 'safetydata').optional, true);
    assert.equal(statusOf(result, 'its').optional, false);
    assert.equal(statusOf(result, 'its').lastSuccessAt, T0);
    assert.equal(statusOf(result, 'kma-warning').incidentCount, 1);
  });

  it('sorts newest first and leaves an incident whose agency end time has passed out', async () => {
    const { list, clock } = setup(KEYS, allRoutes());
    clock.tick(40 * 60_000);
    const result = await list();
    assert.ok(!result.incidents.some((entry) => entry.sources.some((source) => source.source === 'utic')), 'UTIC ended at 06:20');
    assert.equal(result.incidents.length, 3, 'the ITS accident, the quake and the warning remain');
    assert.deepEqual(result.incidents.map((entry) => entry.kind), ['교통사고', '지진', '기상'], '05:50, 05:30, and the warning reported at 03:00');
  });

  it('reads from the cache inside a source interval and fetches again after it', async () => {
    const { list, clock, calls } = setup(KEYS, allRoutes());
    await list();
    clock.tick(30_000);
    await list();
    assert.deepEqual([calls['openapi.its.go.kr'], calls['EqkInfoService'], calls['WthrWrnInfoService'], calls['UlfptcaAlarmInqireSvc']], [1, 1, 1, 1]);
    clock.tick(40_000);
    await list();
    assert.deepEqual([calls['openapi.its.go.kr'], calls['EqkInfoService'], calls['WthrWrnInfoService'], calls['UlfptcaAlarmInqireSvc']], [1, 2, 1, 1], 'ITS and warnings every 5 min, air alerts every 10');
    clock.tick(300_000);
    await list();
    assert.equal(calls['openapi.its.go.kr'], 2);
    assert.equal(calls['WthrWrnInfoService'], 2);
    assert.equal(calls['UlfptcaAlarmInqireSvc'], 1);
    clock.tick(300_000);
    await list();
    assert.equal(calls['UlfptcaAlarmInqireSvc'], 2);
  });
});

describe('one source failing', () => {
  it('does not fail the list: the others answer and the failed one is reported', async () => {
    const routes = { ...allRoutes(), 'EqkInfoService': () => ({ status: 502 }) };
    const { list } = setup(KEYS, routes);
    const result = await list();
    assert.equal(statusOf(result, 'kma-earthquake').status, 'failed');
    assert.equal(statusOf(result, 'kma-earthquake').detail, 'HTTP 502');
    assert.equal(statusOf(result, 'kma-earthquake').lastSuccessAt, 0);
    assert.equal(statusOf(result, 'its').status, 'ok');
    assert.ok(result.incidents.length >= 2);
  });

  it('serves the last good copy as stale with the time of that success', async () => {
    let fail = false;
    const routes = { ...allRoutes(), 'EqkInfoService': () => (fail ? { throws: Object.assign(new Error('fetch failed'), { cause: { code: 'ECONNRESET' } }) } : { body: kmaOk(earthquake) }) };
    const { list, clock } = setup(KEYS, routes);
    await list();
    const firstSuccess = clock.now;
    fail = true;
    clock.tick(2 * 60_000);
    const result = await list();
    const eq = statusOf(result, 'kma-earthquake');
    assert.equal(eq.status, 'stale');
    assert.equal(eq.lastSuccessAt, firstSuccess);
    assert.equal(eq.detail, 'network ECONNRESET');
    assert.equal(result.incidents.filter((entry) => entry.kind === '지진').length, 1);
  });

  it('stops showing a stale copy once it is older than the source tolerates', async () => {
    let fail = false;
    const routes = { ...allRoutes(), 'openapi.its.go.kr': () => (fail ? { status: 500 } : { body: itsBody() }) };
    const { list, clock } = setup(KEYS, routes);
    await list();
    const firstSuccess = clock.now;
    fail = true;
    clock.tick(31 * 60_000);
    const result = await list();
    const its = statusOf(result, 'its');
    assert.equal(its.status, 'failed');
    assert.equal(its.lastSuccessAt, firstSuccess);
    assert.ok(!result.incidents.some((entry) => entry.sources.some((source) => source.source === 'its')));
  });

  it('tells an answer that is not the agency document from an empty one', async () => {
    const routes = { ...allRoutes(), 'utic.go.kr': () => ({ body: '<html>접근이 제한되었습니다</html>' }), 'openapi.its.go.kr': () => ({ body: itsBody([]) }) };
    const result = await setup(KEYS, routes).list();
    assert.equal(statusOf(result, 'utic').status, 'failed');
    assert.equal(statusOf(result, 'utic').detail, 'bad_response');
    assert.equal(statusOf(result, 'its').status, 'empty');
  });

  it('reports a rejected key and a timeout by fixed codes', async () => {
    const routes = {
      ...allRoutes(),
      'openapi.its.go.kr': () => ({ status: 401 }),
      'WthrWrnInfoService': () => ({ throws: Object.assign(new Error('The operation was aborted'), { name: 'TimeoutError' }) }),
    };
    const result = await setup(KEYS, routes).list();
    assert.equal(statusOf(result, 'its').detail, 'key_rejected');
    assert.equal(statusOf(result, 'kma-warning').detail, 'timeout');
  });

  it('survives a cache that cannot answer', async () => {
    const clock = new Clock();
    const broken: KoreaSourceStore = { readHold: async () => 0, writeHold: async () => undefined, cached: async () => { throw new Error('store down'); }, readLast: async () => null, writeLast: async () => undefined };
    const list = createKoreaIncidentService({ env: KEYS, store: broken, fetchImpl: async () => { throw new Error('must not be called'); }, now: () => clock.now, log: () => undefined });
    const result = await list();
    assert.equal(result.incidents.length, 0);
    assert.ok(result.sources.filter((source) => !source.optional).every((source) => source.status === 'failed' && source.detail === 'cache_error'));
  });
});

describe('a used-up ITS call allowance', () => {
  // The body eventInfo sent with HTTP 401 on 2026-12-25.
  const quota = { status: 401, body: JSON.stringify({ header: { resultCode: 4001, resultMsg: '월간 API 호출 한도를 초과하였습니다. 국가교통정보센터 로그인 후 인증키 상세정보에서 월 호출 한도를 증설한 후 이용해 주시기 바랍니다.' } }) };
  const HOUR = 60 * 60_000;

  it('is not called a rejected key, and the last success and the other sources are still shown', async () => {
    let spent = false;
    const { list, clock, logs } = setup(KEYS, { ...allRoutes(), 'openapi.its.go.kr': () => (spent ? quota : { body: itsBody() }) });
    await list();
    spent = true;
    clock.tick(HOUR);
    const result = await list();
    const its = statusOf(result, 'its');
    assert.deepEqual([its.status, its.detail, its.lastSuccessAt], ['failed', 'quota_exceeded', T0]);
    assert.equal(statusOf(result, 'utic').status, 'ok');
    assert.deepEqual(logs, ['[korea-incidents] its: quota_exceeded']);
  });

  it('is asked again only every six hours, also after a restart, and logged once per attempt', async () => {
    const clock = new Clock();
    const store = memoryStore(clock);
    let calls = 0;
    const logs: string[] = [];
    const start = () => createKoreaIncidentService({
      env: { ITS_API_KEY: KEYS.ITS_API_KEY }, store, now: () => clock.now, log: (line) => logs.push(line),
      fetchImpl: async () => { calls += 1; return new Response(quota.body, { status: quota.status }); },
    });
    let list = start();
    for (let minute = 0; minute < 13 * 60; minute += 5) {
      if (minute === 60) list = start();
      assert.equal(statusOf(await list(), 'its').detail, 'quota_exceeded');
      clock.tick(5 * 60_000);
    }
    assert.equal(calls, 3, 'at 0, 6 and 12 hours');
    assert.equal(logs.length, 3);
  });
});

describe('an ITS key waiting for approval', () => {
  // The body eventInfo and cctvInfo sent with HTTP 401 on 2026-12-26.
  const pending = { status: 401, body: JSON.stringify({ header: { resultCode: 4005, resultMsg: '인증키가 승인되지 않은 상태입니다. 승인 완료 후 다시 호출해 주시기 바랍니다.' }, body: '' }) };
  const HOUR = 60 * 60_000;

  it('is not called a rejected key, and keeps the time of the last success', async () => {
    let waiting = false;
    const { list, clock, logs } = setup(KEYS, { ...allRoutes(), 'openapi.its.go.kr': () => (waiting ? pending : { body: itsBody() }) });
    await list();
    waiting = true;
    clock.tick(HOUR);
    const result = await list();
    const its = statusOf(result, 'its');
    assert.deepEqual([its.status, its.detail, its.lastSuccessAt], ['failed', 'key_pending', T0]);
    assert.equal(statusOf(result, 'utic').status, 'ok');
    assert.deepEqual(logs, ['[korea-incidents] its: key_pending']);
  });

  it('is asked again every hour, also after a restart, with the reason kept', async () => {
    const clock = new Clock();
    const store = memoryStore(clock);
    let calls = 0;
    const start = () => createKoreaIncidentService({
      env: { ITS_API_KEY: KEYS.ITS_API_KEY }, store, now: () => clock.now, log: () => {},
      fetchImpl: async () => { calls += 1; return new Response(pending.body, { status: pending.status }); },
    });
    let list = start();
    for (let minute = 0; minute < 3 * 60; minute += 5) {
      if (minute === 30) list = start();
      assert.equal(statusOf(await list(), 'its').detail, 'key_pending', `at minute ${minute}`);
      clock.tick(5 * 60_000);
    }
    assert.equal(calls, 3, 'at 0, 1 and 2 hours');
  });
});

describe('the holds in the file store', () => {
  it('survive a restart with their reason, and one written without a reason is a used-up allowance', async () => {
    const directory = mkdtempSync(join(tmpdir(), 'wm-holds-'));
    let now = T0;
    const open = () => createSourceStore(openStore(directory, { now: () => now }), createCache(openStore(directory, { now: () => now }), () => now));
    await open().writeHold('its', { until: T0 + 3_600_000, reason: 'key_pending' });
    assert.deepEqual(await open().readHold('its'), { until: T0 + 3_600_000, reason: 'key_pending' });
    now += 3_600_000;
    assert.equal(await open().readHold('its'), null);
    openStore(directory, { now: () => now }).set('korea:hold:its:v1', { until: now + 1000 }, 1);
    assert.equal((await open().readHold('its'))?.reason, 'quota_exceeded');
    rmSync(directory, { recursive: true, force: true });
  });
});

describe('UTIC pacing', () => {
  it('asks at most once a minute while it works', async () => {
    const { list, clock, calls } = setup(KEYS, allRoutes());
    for (let second = 0; second < 180; second += 5) {
      await list();
      clock.tick(5_000);
    }
    assert.ok(calls['utic.go.kr'] <= 3, `${calls['utic.go.kr']} calls in 3 minutes`);
    assert.ok(calls['utic.go.kr'] >= 2);
  });

  it('asks no sooner after a failure than after a success', async () => {
    const { list, clock, calls } = setup(KEYS, { ...allRoutes(), 'utic.go.kr': () => ({ status: 503 }) });
    for (let second = 0; second < 300; second += 2) {
      await list();
      clock.tick(2_000);
    }
    assert.ok(calls['utic.go.kr'] <= 5, `${calls['utic.go.kr']} calls in 5 minutes`);
    assert.ok(calls['utic.go.kr'] >= 4);
  });

  it('is held to a minute by its own gate even when the cache forgets everything', async () => {
    const clock = new Clock();
    const forgetful: KoreaSourceStore = { readHold: async () => 0, writeHold: async () => undefined, cached: async (_key, _ttl, run) => run(), readLast: async () => null, writeLast: async () => undefined };
    let utic = 0;
    const list = createKoreaIncidentService({
      env: { UTIC_API_KEY: 'u-0123456789' }, store: forgetful, now: () => clock.now, log: () => undefined,
      fetchImpl: async (input: string) => { if (input.includes('utic.go.kr')) utic += 1; return new Response(uticXml()); },
    });
    for (let second = 0; second < 150; second += 1) {
      await list();
      clock.tick(1_000);
    }
    assert.equal(utic, 3, 'at 0 s, 60 s and 120 s');
    const result = await list();
    assert.equal(statusOf(result, 'utic').detail, 'rate_gated');
  });
});

describe('keys', () => {
  it('calls nothing for a source with no key and says so, and the other sources still answer', async () => {
    const { list, calls } = setup({ ITS_API_KEY: KEYS.ITS_API_KEY }, { 'openapi.its.go.kr': () => ({ body: itsBody() }) });
    const result = await list();
    assert.deepEqual(Object.keys(calls), ['openapi.its.go.kr']);
    assert.deepEqual(result.sources.map((source) => source.status), ['ok', 'key_missing', 'key_missing', 'key_missing', 'key_missing', 'key_missing']);
    assert.equal(result.incidents.length, 1);
  });

  it('keeps the 긴급재난문자 slot separate: no key is key_missing, a key is not_implemented and still no call', async () => {
    const without = await setup(KEYS, allRoutes()).list();
    assert.equal(statusOf(without, 'safetydata').status, 'key_missing');
    const withKey = setup({ ...KEYS, SAFETYDATA_API_KEY: 'safety-secret-0123456789' }, allRoutes());
    const result = await withKey.list();
    assert.equal(statusOf(result, 'safetydata').status, 'failed');
    assert.equal(statusOf(result, 'safetydata').detail, 'not_implemented');
    assert.ok(!withKey.urls.some((address) => address.includes('safetydata')));
  });

  it('sends each key to its own agency, encoded, and never returns or logs one', async () => {
    const routes = {
      ...allRoutes(),
      'openapi.its.go.kr': () => ({ status: 500 }),
      'EqkInfoService': () => ({ throws: Object.assign(new Error(`failed ${KEYS.DATA_GO_KR_SERVICE_KEY}`), { cause: { code: 'ECONNRESET' } }) }),
    };
    const { list, urls, logs, store } = setup({ ...KEYS, SAFETYDATA_API_KEY: 'safety-secret-0123456789' }, routes);
    const result = await list();
    const itsUrl = urls.find((address) => address.includes('openapi.its.go.kr'))!;
    assert.equal(new URL(itsUrl).searchParams.get('apiKey'), KEYS.ITS_API_KEY);
    assert.equal(new URL(urls.find((address) => address.includes('utic.go.kr'))!).searchParams.get('key'), KEYS.UTIC_API_KEY);
    const kma = new URL(urls.find((address) => address.includes('WthrWrnInfoService'))!);
    assert.equal(kma.searchParams.get('serviceKey'), KEYS.DATA_GO_KR_SERVICE_KEY);
    assert.ok(!kma.href.includes(KEYS.DATA_GO_KR_SERVICE_KEY), 'encoded in the query string');
    const everything = JSON.stringify([result, logs, [...store.entries.values()]]);
    for (const secret of [...Object.values(KEYS), 'safety-secret-0123456789', encodeURIComponent(KEYS.DATA_GO_KR_SERVICE_KEY)]) {
      assert.ok(!everything.includes(secret), `${secret.slice(0, 6)}… leaked`);
    }
    assert.ok(logs.length > 0);
  });

  it('asks KMA for the last three days and AirKorea for this year, in KST', async () => {
    const { list, urls } = setup(KEYS, allRoutes());
    await list();
    const eq = new URL(urls.find((address) => address.includes('EqkInfoService'))!);
    assert.deepEqual([eq.searchParams.get('fromTmFc'), eq.searchParams.get('toTmFc')], ['20261222', '20261224']);
    const air = urls.filter((address) => address.includes('UlfptcaAlarmInqireSvc')).map((address) => new URL(address).searchParams.get('year'));
    assert.deepEqual(air, ['2026']);
  });

  it('also asks AirKorea for the old year in the first days of January', async () => {
    const { list, urls, clock } = setup(KEYS, allRoutes());
    clock.now = kst(2027, 1, 1, 0, 30);
    await list();
    const years = urls.filter((address) => address.includes('UlfptcaAlarmInqireSvc')).map((address) => new URL(address).searchParams.get('year'));
    assert.deepEqual(years, ['2027', '2026']);
  });
});

describe('a slow source', () => {
  it('does not hold the list up, and its answer is there for the next request', async () => {
    const clock = new Clock();
    const store = memoryStore(clock);
    const airWithAlert = JSON.stringify({ response: { header: { resultCode: '00' }, body: { items: [{ sn: '295', districtName: '충남', moveName: '북부권역', issueDate: '2026-12-24', issueTime: '22:00', clearDate: '--', clearTime: ':00', issueGbn: '주의보', itemCode: 'PM25', issueVal: '81' }] } } });
    const routes = allRoutes();
    const fetchImpl = async (input: string) => {
      const host = new URL(input).hostname + new URL(input).pathname;
      if (host.includes('UlfptcaAlarmInqireSvc')) {
        await new Promise((resolve) => setTimeout(resolve, 150));
        return new Response(airWithAlert);
      }
      const name = Object.keys(routes).find((prefix) => host.includes(prefix))!;
      return new Response(routes[name](1).body ?? '');
    };
    const list = createKoreaIncidentService({ env: KEYS, store, fetchImpl, now: () => clock.now, deadlineMs: 30, log: () => undefined });
    const started = Date.now();
    const first = await list();
    assert.ok(Date.now() - started < 140, 'answered before the slow source did');
    assert.equal(statusOf(first, 'airkorea').status, 'failed');
    assert.equal(statusOf(first, 'airkorea').detail, 'slow');
    assert.equal(statusOf(first, 'its').status, 'ok');
    await new Promise((resolve) => setTimeout(resolve, 200));
    const second = await list();
    assert.equal(statusOf(second, 'airkorea').status, 'ok');
    assert.equal(second.incidents.filter((entry) => entry.kind === '대기').length, 1);
    assert.equal(second.incidents.find((entry) => entry.kind === '대기')?.level, '주의보');
  });

  it('shows the last good copy as stale while the source is slow', async () => {
    const clock = new Clock();
    const store = memoryStore(clock);
    let slow = false;
    const fetchImpl = async (input: string) => {
      if (input.includes('EqkInfoService') && slow) await new Promise((resolve) => setTimeout(resolve, 150));
      const routes = allRoutes();
      const name = Object.keys(routes).find((prefix) => input.includes(prefix))!;
      return new Response(routes[name](1).body ?? '');
    };
    const list = createKoreaIncidentService({ env: KEYS, store, fetchImpl, now: () => clock.now, deadlineMs: 30, log: () => undefined });
    await list();
    slow = true;
    clock.tick(2 * 60_000);
    const result = await list();
    assert.equal(statusOf(result, 'kma-earthquake').status, 'stale');
    assert.equal(statusOf(result, 'kma-earthquake').detail, 'slow');
    assert.equal(result.incidents.filter((entry) => entry.kind === '지진').length, 1);
    await new Promise((resolve) => setTimeout(resolve, 200));
  });
});
