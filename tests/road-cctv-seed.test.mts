import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import * as XLSX from '@e965/xlsx';

import { collectRoadCameras, declareRecords, isValidRoadCctv } from '../scripts/seed-road-cctv.mjs';

const ITS_KEY = 'its-secret-000';
const UTIC_KEY = 'utic+secret/111';
const env = { ITS_API_KEY: ITS_KEY, UTIC_API_KEY: UTIC_KEY };

const itsBody = (name: string) => JSON.stringify({ response: { datacount: 1, data: [
  { cctvname: name, coordx: 127.1, coordy: 37.4, cctvurl: 'https://stream.example.test/signed', cctvformat: 'HLS' },
] } });

function sheet(rows: Array<Record<string, string>>): Buffer {
  const book = XLSX.utils.book_new();
  XLSX.utils.book_append_sheet(book, XLSX.utils.json_to_sheet(rows), 'sheet2');
  return XLSX.write(book, { type: 'buffer', bookType: 'xlsx' });
}
const UTIC_SHEET = sheet([
  { RN: '1', CCTVID: 'L010001', CCTVNAME: '가상 교차로', CENTERNAME: '가상센터', XCOORD: '127.0', YCOORD: '37.5' },
  { RN: '2', CCTVID: 'E900001', CCTVNAME: '국토부', CENTERNAME: '국토부', XCOORD: '127.0', YCOORD: '37.5' },
]);

interface Upstream { ex?: () => Response; its?: () => Response; utic?: () => Response }

function harness(upstream: Upstream = {}) {
  const requests: URL[] = [];
  const logs: string[] = [];
  const fetchImpl = async (input: string | URL | Request) => {
    const url = new URL(String(input));
    requests.push(url);
    if (url.hostname === 'www.utic.go.kr') return (upstream.utic ?? (() => new Response(UTIC_SHEET)))();
    const type = url.searchParams.get('type') as 'ex' | 'its';
    return (upstream[type] ?? (() => new Response(itsBody(`카메라-${type}`))))();
  };
  return { requests, logs, deps: { env, fetchImpl, log: (line: string) => logs.push(line), now: () => 2_000 } };
}

const previous = {
  fetchedAt: 1_000,
  cameras: [
    { id: 'its-ex-old', name: 'x', agency: '국가교통정보센터', type: 'expressway', lat: 37, lon: 127 },
    { id: 'utic-L999999', name: 'u', agency: '가상센터', type: 'urban', lat: 37, lon: 127 },
  ],
  feeds: { 'its-ex': { fetchedAt: 1_000, count: 1, dropped: 0 }, utic: { fetchedAt: 900, count: 1, dropped: 0 } },
};

describe('road cctv collector', () => {
  it('asks each list once and stores cameras without keys or stream addresses', async () => {
    const { requests, logs, deps } = harness();
    const data = await collectRoadCameras({ ...deps, previous: null });

    assert.deepEqual(requests.map((url) => `${url.hostname}${url.pathname}:${url.searchParams.get('type') ?? ''}`), [
      'openapi.its.go.kr/cctvInfo:ex', 'openapi.its.go.kr/cctvInfo:its', 'www.utic.go.kr/excel/download/OpenDataCCTV:',
    ]);
    assert.deepEqual(data.cameras.map((camera: { type: string }) => camera.type), ['expressway', 'national', 'urban']);
    assert.equal(data.fetchedAt, 2_000);
    assert.deepEqual(data.feeds.utic, { fetchedAt: 2_000, count: 1, dropped: 0, excluded: 1 });
    const stored = JSON.stringify(data) + logs.join('\n');
    for (const secret of [ITS_KEY, UTIC_KEY, encodeURIComponent(UTIC_KEY), 'example.test']) assert.ok(!stored.includes(secret), secret);
    assert.equal(declareRecords(data), 3);
    assert.equal(isValidRoadCctv(data), true);
  });

  it('keeps one agency’s previous list and its date when only that agency fails', async () => {
    const { logs, deps } = harness({ utic: () => new Response('<html>no</html>', { status: 500 }) });
    const data = await collectRoadCameras({ ...deps, previous });

    assert.deepEqual(data.cameras.map((camera: { id: string }) => camera.id).filter((id: string) => id.startsWith('utic-')), ['utic-L999999']);
    assert.ok(!data.cameras.some((camera: { id: string }) => camera.id === 'its-ex-old'));
    assert.equal(data.feeds.utic.fetchedAt, 900);
    assert.equal(data.feeds['its-ex'].fetchedAt, 2_000);
    assert.match(logs.join('\n'), /utic.*HTTP 500/);
  });

  it('names a used-up ITS call allowance', async () => {
    const quota = () => Response.json({ header: { resultCode: 4001, resultMsg: '월간 API 호출 한도를 초과하였습니다.' } }, { status: 401 });
    const { logs, deps } = harness({ ex: quota });
    await collectRoadCameras({ ...deps, previous });

    assert.match(logs.join('\n'), /its-ex failed: monthly call limit used up/);
  });

  it('treats an answer that is not a list, or an empty one, as a failure of that list', async () => {
    const { logs, deps } = harness({
      ex: () => new Response('{"header":{"resultMsg":"bad key"}}'),
      utic: () => new Response(sheet([{ 결과: '유효하지 않은 키' }])),
    });
    const data = await collectRoadCameras({ ...deps, previous });

    assert.ok(data.cameras.some((camera: { id: string }) => camera.id === 'its-ex-old'));
    assert.ok(data.cameras.some((camera: { id: string }) => camera.id === 'utic-L999999'));
    assert.match(logs.join('\n'), /its-ex/);
    assert.match(logs.join('\n'), /utic/);
  });

  it('does not ask an agency whose key is missing', async () => {
    const { requests, logs, deps } = harness();
    const data = await collectRoadCameras({ ...deps, env: { UTIC_API_KEY: UTIC_KEY }, previous });

    assert.deepEqual(requests.map((url) => url.hostname), ['www.utic.go.kr']);
    assert.ok(data.cameras.some((camera: { id: string }) => camera.id === 'its-ex-old'));
    assert.match(logs.join('\n'), /ITS_API_KEY/);
  });

  it('fails without repeating the downloads when nothing could be collected, naming no key', async () => {
    const boom = () => { throw new TypeError('fetch failed', { cause: new Error(`connect to https://x.test/?key=${UTIC_KEY}&apiKey=${ITS_KEY}`) }); };
    const { logs, deps } = harness({ ex: boom, its: boom, utic: boom });
    await assert.rejects(collectRoadCameras({ ...deps, previous }), (error: Error & { nonRetryable?: boolean }) => {
      assert.equal(error.nonRetryable, true);
      assert.ok(!`${error.message} ${error.cause ?? ''}`.includes('secret'));
      return true;
    });
    assert.ok(!logs.join('\n').includes('secret'));
  });
});
