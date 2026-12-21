import assert from 'node:assert/strict';
import { describe, it } from 'node:test';

import {
  extractStreamUrl,
  itsCameraId,
  itsListUrl,
  mergeCameraFeeds,
  parseItsCameras,
  parseUticRows,
  uticStreamPageUrl,
} from '../shared/road-cctv.ts';

// Synthetic samples only: the agency files and camera lists are never committed.
const itsBody = (data: unknown[]) => ({ response: { coordtype: 1, datacount: data.length, data } });
const itsRow = (name: string, lon: unknown, lat: unknown) => ({
  cctvname: name, coordx: lon, coordy: lat, cctvformat: 'HLS', cctvurl: 'https://stream.example.test/1/signed',
});
const uticRow = (id: string, x: string, y: string, name = `${id} 교차로`, center = '가상교통정보센터') => ({
  RN: '1', CCTVID: id, CCTVNAME: name, CENTERNAME: center, XCOORD: x, YCOORD: y,
});

describe('road cctv list parsing', () => {
  it('turns ITS rows into cameras without any stream address', () => {
    const { cameras, dropped } = parseItsCameras(itsBody([itsRow('[가상선] 가상터널', 127.1, 37.4)]), 'expressway');
    assert.equal(dropped, 0);
    assert.deepEqual(cameras, [{
      id: itsCameraId('expressway', '[가상선] 가상터널', 127.1, 37.4),
      name: '[가상선] 가상터널', agency: '국가교통정보센터', type: 'expressway', lat: 37.4, lon: 127.1,
    }]);
    assert.ok(!JSON.stringify(cameras).includes('example.test'));
  });

  it('gives an ITS camera the same id on every collection and a different one per road type and place', () => {
    const id = itsCameraId('expressway', '가상', 127.123456, 37.5);
    assert.equal(itsCameraId('expressway', '가상', 127.123456, 37.5), id);
    assert.match(id, /^its-ex-[0-9a-f]{16}$/);
    assert.match(itsCameraId('national', '가상', 127.123456, 37.5), /^its-its-/);
    assert.notEqual(itsCameraId('expressway', '가상', 127.2, 37.5), id);
    assert.notEqual(itsCameraId('expressway', '가상2', 127.123456, 37.5), id);
  });

  it('drops ITS rows with no name or coordinates outside Korea, and repeated rows', () => {
    const { cameras, dropped } = parseItsCameras(itsBody([
      itsRow('가', 127, 37), itsRow('가', 127, 37), itsRow('', 127, 37), itsRow('영점', 0, 0), itsRow('밖', 139.7, 35.6), itsRow('문자', 'x', 'y'),
    ]), 'national');
    assert.equal(cameras.length, 1);
    assert.equal(dropped, 5);
  });

  it('reads the single camera ITS sends as an object instead of a list', () => {
    const body = { response: { coordtype: 1, datacount: 1, data: itsRow('하나', 127.1, 37.4) } };
    assert.deepEqual(parseItsCameras(body, 'expressway').cameras.map((camera) => camera.name), ['하나']);
  });

  it('refuses an ITS body that is not a camera list, so a refused key is never stored as zero cameras', () => {
    assert.throws(() => parseItsCameras({ header: { resultMsg: 'bad key' } }, 'expressway'), /ITS/);
    assert.throws(() => parseItsCameras('<html></html>', 'expressway'), /ITS/);
  });

  it('keeps city and river UTIC cameras and leaves the ministry roads to ITS', () => {
    const { cameras, dropped, excluded } = parseUticRows([
      uticRow('L010001', '127.0', '37.5'),
      uticRow('E600038', '127.1', '37.5'),
      uticRow('E610082', '128.1', '36.5'),
      uticRow('E620018', '127.5', '36.4'),
      uticRow('E630077', '126.9', '35.1'),
      uticRow('E100094', '128.6', '35.8'),
      uticRow('E900001', '127.0', '37.0'),
      uticRow('E910001', '127.0', '37.0'),
      uticRow('L250121', '0', '0'),
      uticRow('L250122', '131.9', '45'),
    ]);
    assert.deepEqual(cameras.map((camera) => [camera.id, camera.type]), [
      ['utic-L010001', 'urban'], ['utic-E600038', 'river'], ['utic-E610082', 'river'], ['utic-E620018', 'river'],
      ['utic-E630077', 'river'], ['utic-E100094', 'urban'],
    ]);
    assert.equal(excluded, 2);
    assert.equal(dropped, 2);
    assert.deepEqual(cameras[0], { id: 'utic-L010001', name: 'L010001 교차로', agency: '가상교통정보센터', type: 'urban', lat: 37.5, lon: 127 });
  });

  it('refuses a UTIC sheet without the expected columns', () => {
    assert.throws(() => parseUticRows([{ 결과: '유효하지 않은 키' }]), /UTIC/);
    assert.throws(() => parseUticRows([]), /UTIC/);
  });
});

describe('road cctv feed merge', () => {
  const camera = (id: string) => ({ id, name: id, agency: 'a', type: 'urban' as const, lat: 37, lon: 127 });

  it('keeps the previous list of only the feed that failed', () => {
    const previous = [camera('its-ex-1'), camera('its-its-1'), camera('utic-L1')];
    const merged = mergeCameraFeeds(previous, {
      'its-ex': [camera('its-ex-2')], 'its-its': null, utic: [camera('utic-L2')],
    });
    assert.deepEqual(merged.map((entry) => entry.id), ['its-ex-2', 'its-its-1', 'utic-L2']);
  });

  it('has nothing to carry over on the first collection', () => {
    assert.deepEqual(mergeCameraFeeds([], { 'its-ex': null, 'its-its': null, utic: [camera('utic-L2')] }).map((entry) => entry.id), ['utic-L2']);
  });
});

describe('road cctv stream address', () => {
  const placeholder = "<!-- 2018_10_26수정 'http://211.236.72.94:1935/live/videoundefined.stream/playlist.m3u8-->";

  it('reads the https manifest from each of the three player markups', () => {
    const forms = [
      '<video src="https://a.example.test/live/177.stream/playlist.m3u8"></video>',
      '<source src="https://a.example.test/live/177.stream/playlist.m3u8" type="application/x-mpegURL">',
      "var videoSrc = 'https://a.example.test/live/177.stream/playlist.m3u8';",
    ];
    for (const form of forms) {
      assert.equal(extractStreamUrl(`${placeholder}\n${form}`), 'https://a.example.test/live/177.stream/playlist.m3u8', form);
    }
  });

  it('ignores the commented placeholder and plain http, so an agency without HLS has no address', () => {
    assert.equal(extractStreamUrl(`<p>player</p>\n${placeholder}`), null);
    assert.equal(extractStreamUrl('<video src="http://a.example.test/playlist.m3u8"></video>'), null);
    // The same page script mentions .m3u8 in code without naming any address.
    assert.equal(extractStreamUrl("if (data.indexOf('.m3u8') !== -1) video.src = data;"), null);
  });

  it('builds the second UTIC request with the kind override, a twice-encoded name and an encoded id', () => {
    const info = { CCTVNAME: '종로 2가', KIND: 'Z', CCTVIP: '10', CH: '52', ID: 'a/b', PASSWD: 'p&w', PORT: null };
    const seoul = new URL(uticStreamPageUrl('k+y', 'L010174', info));
    assert.equal(seoul.pathname, '/jsp/map/openDataCctvStream.jsp');
    assert.equal(seoul.searchParams.get('key'), 'k+y');
    assert.equal(seoul.searchParams.get('kind'), 'Seoul');
    assert.equal(seoul.searchParams.get('cctvName'), encodeURIComponent('종로 2가'));
    assert.equal(seoul.searchParams.get('id'), 'a/b');
    assert.equal(seoul.searchParams.get('cctvpasswd'), 'p&w');
    assert.equal(seoul.searchParams.get('cctvport'), 'null');
    for (const [id, kind] of [['L020001', 'N'], ['L030001', 'O'], ['L040001', 'P'], ['L080001', 'd'], ['L260005', 'Z'], ['E070001', 'Z']]) {
      assert.equal(new URL(uticStreamPageUrl('k', id, info)).searchParams.get('kind'), kind, id);
    }
  });

  it('asks ITS only for the small box around one camera', () => {
    const url = new URL(itsListUrl('k', 'national', { minX: 127.09, maxX: 127.11, minY: 37.39, maxY: 37.41 }));
    assert.equal(url.origin, 'https://openapi.its.go.kr:9443');
    assert.equal(url.pathname, '/cctvInfo');
    assert.deepEqual(Object.fromEntries(url.searchParams), {
      apiKey: 'k', type: 'its', cctvType: '4', minX: '127.09', maxX: '127.11', minY: '37.39', maxY: '37.41', getType: 'json',
    });
    assert.equal(new URL(itsListUrl('k', 'expressway', { minX: 1, maxX: 2, minY: 3, maxY: 4 })).searchParams.get('type'), 'ex');
  });
});
