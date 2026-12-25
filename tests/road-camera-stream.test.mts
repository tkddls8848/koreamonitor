import assert from 'node:assert/strict';
import { describe, it } from 'node:test';

import { createRoadStreamLookup } from '../server/sources/camera-stream.ts';
import { itsCameraId, type RoadCamera } from '../shared/road-cctv.ts';

const ITS_KEY = 'its-secret-000';
const UTIC_KEY = 'utic+secret/111';

const itsCamera: RoadCamera = { id: itsCameraId('national', '[국도] 가상', 127.1, 37.4), name: '[국도] 가상', agency: '국가교통정보센터', type: 'national', lat: 37.4, lon: 127.1 };
const uticCamera: RoadCamera = { id: 'utic-L010174', name: '가상 교차로', agency: '서울교통정보센터', type: 'urban', lat: 37.5, lon: 127 };
const otherUtic: RoadCamera = { ...uticCamera, id: 'utic-L010175' };
const CAMERAS = [itsCamera, uticCamera, otherUtic, { ...uticCamera, id: 'utic-L010176' }];

const PLACEHOLDER = "<!-- 'http://211.236.72.94:1935/live/videoundefined.stream/playlist.m3u8-->";
const playerPage = (body: string) => `<script>var key='${UTIC_KEY}'; streamCctv = new StreamCctv('L010174');</script>${body}${PLACEHOLDER}`;
const HLS_PAGE = playerPage('<video src="https://city.example.test/live/1.stream/playlist.m3u8"></video>');
const INFO = { CCTVID: 'L010174', CCTVNAME: '가상 교차로', KIND: 'Z', CCTVIP: '10.0.0.1', CH: '1', ID: '177', PASSWD: 'camera-password', PORT: '80' };

type Route = (url: URL, init?: RequestInit) => Response | Promise<Response>;

interface Setup { env?: Record<string, string>; its?: Route; redirect?: Route; info?: Route; page?: Route }

function setup(options: Setup = {}) {
  let now = 1_000_000;
  const requests: Array<{ url: URL; at: number }> = [];
  const logs: string[] = [];
  const lookup = createRoadStreamLookup({
    env: options.env ?? { ITS_API_KEY: ITS_KEY, UTIC_API_KEY: UTIC_KEY },
    readCameras: async () => CAMERAS,
    now: () => now,
    sleep: async (ms) => { now += ms; },
    log: (line) => logs.push(line),
    fetchImpl: async (input, init) => {
      const url = new URL(String(input));
      requests.push({ url, at: now });
      if (url.hostname === 'openapi.its.go.kr') {
        return (options.its ?? (() => Response.json({ response: { datacount: 1, data: [
          { cctvname: itsCamera.name, coordx: 127.1, coordy: 37.4, cctvurl: 'https://its.example.test/1/token==' },
        ] } })))(url, init);
      }
      if (url.hostname === 'its.example.test') {
        return (options.redirect ?? (() => new Response(null, { status: 302, headers: { Location: 'https://its.example.test:8082/a/playlist.m3u8?wmsAuthSign=abc' } })))(url, init);
      }
      if (url.pathname === '/map/getCctvInfoById.do') return (options.info ?? (() => Response.json(INFO)))(url, init);
      return (options.page ?? (() => new Response(HLS_PAGE)))(url, init);
    },
  });
  return { lookup, requests, logs, advance: (ms: number) => { now += ms; } };
}

const assertNoSecrets = (value: unknown) => {
  const text = JSON.stringify(value);
  for (const secret of [ITS_KEY, UTIC_KEY, encodeURIComponent(UTIC_KEY), 'camera-password', '10.0.0.1']) assert.ok(!text.includes(secret), secret);
};

describe('road camera stream lookup', () => {
  it('refuses an id that is not in the stored list, without asking anyone', async () => {
    const { lookup, requests } = setup();
    for (const id of ['utic-L999999', 'https://evil.example.test/a.m3u8', '', 'L010174']) assert.equal(await lookup(id), null, id);
    assert.equal(requests.length, 0);
  });

  it('asks ITS for the small box around the camera and follows its one redirect to the manifest', async () => {
    const { lookup, requests, logs } = setup();
    const result = await lookup(itsCamera.id);
    assert.deepEqual(result, { streamUrl: 'https://its.example.test:8082/a/playlist.m3u8?wmsAuthSign=abc', reason: '' });
    const box = requests[0]!.url.searchParams;
    assert.equal(box.get('type'), 'its');
    assert.ok(Number(box.get('maxX')) - Number(box.get('minX')) <= 0.05);
    assert.ok(Number(box.get('minX')) < 127.1 && Number(box.get('maxX')) > 127.1);
    assert.equal(requests.length, 2);
    assertNoSecrets([result, logs]);
  });

  it('reports a rejected ITS key, and a camera that left the ITS answer', async () => {
    const rejected = setup({ its: () => Response.json({ header: { resultCode: 4005 } }, { status: 401 }) });
    assert.deepEqual(await rejected.lookup(itsCamera.id), { streamUrl: '', reason: 'key_rejected' });

    const gone = setup({ its: () => Response.json({ response: { datacount: 0 } }) });
    assert.deepEqual(await gone.lookup(itsCamera.id), { streamUrl: '', reason: 'upstream_error' });
  });

  it('says an ITS key waiting for approval is pending, and reuses that answer for 10 minutes', async () => {
    const body = { header: { resultCode: 4005, resultMsg: '인증키가 승인되지 않은 상태입니다. 승인 완료 후 다시 호출해 주시기 바랍니다.' }, body: '' };
    const waiting = setup({ its: () => Response.json(body, { status: 401 }) });
    assert.deepEqual(await waiting.lookup(itsCamera.id), { streamUrl: '', reason: 'key_pending' });
    waiting.advance(599_000);
    assert.equal((await waiting.lookup(itsCamera.id))!.reason, 'key_pending');
    assert.equal(waiting.requests.length, 1);
    waiting.advance(2_000);
    await waiting.lookup(itsCamera.id);
    assert.equal(waiting.requests.length, 2);
    assertNoSecrets(waiting.logs);
  });

  it('says a used-up ITS call allowance instead of a rejected key', async () => {
    const body = { header: { resultCode: 4001, resultMsg: '월간 API 호출 한도를 초과하였습니다. 국가교통정보센터 로그인 후 인증키 상세정보에서 월 호출 한도를 증설한 후 이용해 주시기 바랍니다.' } };
    const spent = setup({ its: () => Response.json(body, { status: 401 }) });
    assert.deepEqual(await spent.lookup(itsCamera.id), { streamUrl: '', reason: 'quota_exceeded' });
    assertNoSecrets([spent.logs]);
  });

  it('takes the two UTIC steps and returns only the manifest address', async () => {
    const { lookup, requests, logs } = setup();
    const result = await lookup(uticCamera.id);
    assert.deepEqual(result, { streamUrl: 'https://city.example.test/live/1.stream/playlist.m3u8', reason: '' });
    assert.deepEqual(requests.map((request) => request.url.pathname), ['/map/getCctvInfoById.do', '/jsp/map/openDataCctvStream.jsp']);
    assert.equal(requests[0]!.url.searchParams.get('cctvId'), 'L010174');
    assertNoSecrets([result, logs]);
  });

  it('says not supported when the player page names no https manifest', async () => {
    const { lookup } = setup({ page: () => new Response(playerPage('<object classid="activex"></object>')) });
    assert.deepEqual(await lookup(uticCamera.id), { streamUrl: '', reason: 'not_supported' });
  });

  it('does not call a page that is no player page an agency without HLS', async () => {
    const { lookup } = setup({ page: () => new Response('<html>점검 중</html>') });
    assert.deepEqual(await lookup(uticCamera.id), { streamUrl: '', reason: 'upstream_error' });
  });

  it('reports a missing key and a rejected UTIC key', async () => {
    const missing = setup({ env: {} });
    assert.deepEqual(await missing.lookup(uticCamera.id), { streamUrl: '', reason: 'key_missing' });
    assert.deepEqual(await missing.lookup(itsCamera.id), { streamUrl: '', reason: 'key_missing' });
    assert.equal(missing.requests.length, 0);

    const rejected = setup({ page: () => new Response('[{"resultCode":"02"}]', { status: 400 }) });
    assert.deepEqual(await rejected.lookup(uticCamera.id), { streamUrl: '', reason: 'key_rejected' });
  });

  it('merges simultaneous requests for one camera and reuses the address briefly', async () => {
    const { lookup, requests, advance } = setup();
    const [first, second] = await Promise.all([lookup(uticCamera.id), lookup(uticCamera.id)]);
    assert.deepEqual(first, second);
    assert.equal(requests.length, 2);
    await lookup(uticCamera.id);
    assert.equal(requests.length, 2);
    advance(60_000);
    await lookup(uticCamera.id);
    assert.equal(requests.length, 4);
  });

  it('never sends UTIC more than two requests in any second, across cameras', async () => {
    const { lookup, requests } = setup();
    await Promise.all(['utic-L010174', 'utic-L010175', 'utic-L010176'].map((id) => lookup(id)));
    const times = requests.map((request) => request.at);
    assert.equal(times.length, 6);
    times.slice(2).forEach((at, index) => assert.ok(at - times[index]! >= 1_000, `${times}`));
  });

  it('does not repeat a failure, and stops asking UTIC after repeated server errors', async () => {
    const { lookup, requests, advance } = setup({ info: () => new Response('', { status: 503 }) });
    assert.deepEqual(await lookup('utic-L010174'), { streamUrl: '', reason: 'upstream_error' });
    assert.equal(requests.length, 1);
    await lookup('utic-L010174');
    assert.equal(requests.length, 1);
    await lookup('utic-L010175');
    assert.equal(requests.length, 2);
    assert.deepEqual(await lookup('utic-L010176'), { streamUrl: '', reason: 'upstream_error' });
    assert.equal(requests.length, 2, 'two server errors within ten seconds pause UTIC');
    advance(60_000);
    await lookup('utic-L010176');
    assert.equal(requests.length, 3);
  });

  it('keeps keys out of results and logs when a request throws with the address in its cause', async () => {
    const boom = () => { throw new TypeError('fetch failed', { cause: new Error(`https://x.test/?key=${UTIC_KEY}&apiKey=${ITS_KEY}`) }); };
    const { lookup, logs } = setup({ its: boom, page: boom });
    assertNoSecrets([await lookup(itsCamera.id), await lookup(uticCamera.id), logs]);
    assert.equal(logs.length, 2);
  });

  it('refuses an address that is not https or that carries the key', async () => {
    const plain = setup({ redirect: () => new Response(null, { status: 302, headers: { Location: 'http://its.example.test/a/playlist.m3u8' } }) });
    assert.deepEqual(await plain.lookup(itsCamera.id), { streamUrl: '', reason: 'upstream_error' });

    const leaking = setup({ page: () => new Response(playerPage(`<video src="https://city.example.test/a.m3u8?k=${encodeURIComponent(UTIC_KEY)}"></video>`)) });
    assert.deepEqual(await leaking.lookup(uticCamera.id), { streamUrl: '', reason: 'upstream_error' });
  });
});
