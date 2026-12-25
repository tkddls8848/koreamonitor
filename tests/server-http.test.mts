import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { mkdir, mkdtemp, rm, symlink, writeFile } from 'node:fs/promises';
import http from 'node:http';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { describe, it, type TestContext } from 'node:test';
import { gunzipSync } from 'node:zlib';

import { createRoutes, type KoreaServices } from '../api/routes.ts';
import { bindHost, createHttpServer } from '../server/http.ts';
import { KoreaServiceClient } from '../src/generated/client/koreamonitor/korea/v1/service_client.ts';

const camera = { id: 'its-ex-1', name: '가상 카메라', agency: '가상센터', type: 'expressway' as const, lat: 37.4, lon: 127.1 };

function services(over: Partial<KoreaServices> = {}): KoreaServices {
  return {
    incidents: async () => ({ incidents: [], sources: [], generatedAt: 7, mergedCount: 0 }),
    cameras: { read: () => ({ cameras: [camera], fetchedAt: 5 }), stream: async (id) => (id === camera.id ? { streamUrl: 'https://cam.example.test/a.m3u8', reason: '' } : null) },
    weather: async () => ({ available: true, temperatureC: 1, weatherCode: 2, observedAt: 3, sunriseAt: 4, sunsetAt: 5 }),
    regionStats: async () => { throw new Error('secret detail'); },
    ...over,
  };
}

async function start(t: TestContext, { allowedHosts = '', over = {}, answerTimeoutMs }: { allowedHosts?: string; over?: Partial<KoreaServices>; answerTimeoutMs?: number } = {}) {
  const outer = await mkdtemp(path.join(tmpdir(), 'wm-http-'));
  const dir = path.join(outer, 'dist');
  await mkdir(path.join(dir, 'assets'), { recursive: true });
  await mkdir(path.join(outer, 'private'));
  await writeFile(path.join(outer, 'private', 'secret.js'), 'secret');
  await writeFile(path.join(dir, 'korea.html'), '<html>KoreaMonitor</html>');
  await writeFile(path.join(dir, 'dashboard.html'), '<html>another page</html>');
  await writeFile(path.join(dir, 'assets', 'app.js'), 'app()');
  // A junction needs no privilege on Windows; elsewhere the type is ignored.
  await symlink(path.join(outer, 'private'), path.join(dir, 'link'), 'junction');
  const logs: string[] = [];
  const server = await createHttpServer({
    distDir: dir, routes: createRoutes(services(over), (line) => logs.push(line)), allowedHosts, log: (line) => logs.push(line),
    ...(answerTimeoutMs ? { answerTimeoutMs } : {}),
  });
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
  t.after(async () => {
    server.closeAllConnections();
    await new Promise((resolve) => server.close(resolve));
    await rm(outer, { recursive: true, force: true });
  });
  const { port } = server.address() as { port: number };
  return { port, base: `http://127.0.0.1:${port}`, logs, server };
}

interface Answer { status: number; headers: http.IncomingHttpHeaders; body: Buffer }

// fetch rewrites Host and Sec-Fetch headers and normalises paths. Send the actual wire values here.
function request(port: number, target: string, { method = 'GET', headers = {} as http.OutgoingHttpHeaders | string[] } = {}): Promise<Answer> {
  return new Promise((resolve, reject) => {
    const req = http.request({ host: '127.0.0.1', port, path: target, method, headers }, (res) => {
      const chunks: Buffer[] = [];
      res.on('data', (chunk) => chunks.push(chunk));
      res.once('end', () => resolve({ status: res.statusCode ?? 0, headers: res.headers, body: Buffer.concat(chunks) }));
      res.once('error', reject);
    });
    req.once('error', reject);
    req.end();
  });
}
const status = async (port: number, target: string, options?: Parameters<typeof request>[2]) => (await request(port, target, options)).status;
const LIST = '/api/korea/v1/list-road-cameras';

describe('the screen files', () => {
  it('serves the screen at / and /dashboard, and no other page', async (t) => {
    const { port } = await start(t);
    for (const route of ['/', '/dashboard', '/dashboard/', '/korea.html']) {
      const answer = await request(port, route);
      assert.equal(answer.status, 200, route);
      assert.equal(answer.body.toString(), '<html>KoreaMonitor</html>', route);
      assert.equal(answer.headers['content-type'], 'text/html; charset=utf-8');
      assert.equal(answer.headers['cache-control'], 'private, no-store');
      assert.equal(answer.headers['x-content-type-options'], 'nosniff');
    }
    for (const route of ['/dashboard.html', '/index.html', '/DASHBOARD.HTML', '/missing.js', '/assets']) assert.equal(await status(port, route), 404, route);
    assert.equal((await request(port, '/assets/app.js')).headers['content-type'], 'text/javascript');
  });

  it('answers only GET and HEAD', async (t) => {
    const { port } = await start(t);
    assert.equal((await request(port, '/', { method: 'HEAD' })).body.length, 0);
    for (const method of ['POST', 'PUT', 'DELETE', 'OPTIONS']) {
      assert.equal(await status(port, '/', { method }), 405, method);
      assert.equal(await status(port, LIST, { method }), 405, method);
    }
  });

  it('checks the path before anything normalises it, and stays inside dist', async (t) => {
    const { port } = await start(t);
    for (const route of ['/%2e%2e%2fsecret', '/../x', '/a/%2e%2e/b', '/a%5cb', '/a\\b', '/%00', '/.env', '/%2eenv', '/assets/.hidden', '/%zz', '/api/%2e%2e/x']) {
      assert.equal(await status(port, route), 400, route);
    }
    assert.equal(await status(port, '/link/secret.js'), 404);
    assert.equal(await status(port, `/${'a'.repeat(5000)}`), 414);
  });
});

describe('who may ask', () => {
  it('refuses a Host that is not loopback or listed, before anything is read or asked', async (t) => {
    let asked = 0;
    const { port } = await start(t, { over: { incidents: async () => { asked += 1; return { incidents: [], sources: [], generatedAt: 1, mergedCount: 0 }; } } });
    for (const host of [`foreign.example:${port}`, `localhost.foreign.example:${port}`, 'localhost', '127.0.0.1:1']) {
      assert.equal(await status(port, '/dashboard', { headers: { host } }), 403, host);
      for (const method of ['GET', 'HEAD', 'POST', 'OPTIONS']) {
        assert.equal(await status(port, '/api/korea/v1/list-korea-incidents', { method, headers: { host } }), 403, method);
      }
    }
    assert.equal(asked, 0);
    for (const host of ['127.0.0.1', 'localhost', '[::1]']) assert.equal(await status(port, '/', { headers: { host: `${host}:${port}` } }), 200, host);
  });

  it('refuses two Host headers', async (t) => {
    const { port } = await start(t);
    const answer = await status(port, '/', { headers: ['Host', `127.0.0.1:${port}`, 'Host', `127.0.0.1:${port}`] });
    assert.ok(answer === 403 || answer === 400, String(answer));
  });

  it('honors exactly the configured proxy hosts', async (t) => {
    const { port } = await start(t, { allowedHosts: ' proxy.example, custom.example:8443 ,' });
    assert.equal(await status(port, '/dashboard', { headers: { host: 'proxy.example' } }), 200);
    assert.equal(await status(port, LIST, { headers: { host: 'custom.example:8443', origin: 'https://custom.example:8443', 'sec-fetch-site': 'same-origin' } }), 200);
    for (const host of ['sub.proxy.example', 'proxy.example:1234', 'custom.example']) assert.equal(await status(port, '/dashboard', { headers: { host } }), 403, host);
  });

  it('refuses another origin and a cross-site request for the API', async (t) => {
    const { port, base } = await start(t);
    for (const headers of [{ origin: 'https://foreign.example' }, { origin: 'http://127.0.0.1:1' }, { origin: base.replace('http:', 'https:') }, { origin: 'null' }, { 'sec-fetch-site': 'cross-site' }]) {
      assert.equal(await status(port, LIST, { headers }), 403, JSON.stringify(headers));
    }
    assert.equal(await status(port, LIST, { headers: { origin: base, 'sec-fetch-site': 'same-origin' } }), 200);
  });

  it('binds only loopback addresses', () => {
    assert.deepEqual([undefined, '', '127.0.0.1', 'localhost', '::1', '[::1]'].map(bindHost), ['127.0.0.1', '127.0.0.1', '127.0.0.1', '127.0.0.1', '::1', '::1']);
    for (const host of ['0.0.0.0', '::', '192.168.0.1', 'example.test']) {
      assert.throws(() => bindHost(host), /WM_PERSONAL_HOST must be/);
      const result = spawnSync(process.execPath, ['server/main.ts'], { env: { ...process.env, WM_PERSONAL_HOST: host }, encoding: 'utf8', timeout: 20_000 });
      assert.equal(result.status, 1, host);
      assert.match(result.stderr, /WM_PERSONAL_HOST must be/);
    }
  });
});

describe('the API', () => {
  const inNode = (base: string) => new KoreaServiceClient(base, { fetch: (...args) => globalThis.fetch(...args) });

  it('answers the generated client', async (t) => {
    const { base, port } = await start(t);
    const client = inNode(base);
    assert.equal((await client.listKoreaIncidents({})).generatedAt, 7);
    assert.deepEqual(await client.listRoadCameras({}), { cameras: [camera], fetchedAt: 5 });
    assert.equal((await client.listNearbyRoadCameras({ lat: 37.4, lon: 127.1 })).cameras[0]?.distanceM, 0);
    assert.equal((await client.getRoadCameraStream({ cameraId: camera.id })).streamUrl, 'https://cam.example.test/a.m3u8');
    assert.equal((await client.getPlaceWeather({ lat: 37.4, lon: 127.1 })).temperatureC, 1);
    assert.equal(await status(port, '/api/korea/v1/nothing'), 404);
    assert.equal(await status(port, '/api/local-providers'), 404);
    assert.equal(await status(port, '/api/health'), 404);
  });

  it('answers 400 with field violations for a request that is not acceptable', async (t) => {
    const { port } = await start(t);
    for (const [target, field] of [
      ['get-road-camera-stream', 'camera_id'], ['get-road-camera-stream?camera_id=unknown', 'camera_id'], [`get-road-camera-stream?camera_id=${'x'.repeat(65)}`, 'camera_id'],
      ['list-nearby-road-cameras?lat=abc&lon=127', 'lat'], ['list-nearby-road-cameras?lat=95&lon=127', 'lat'], ['get-place-weather?lat=10&lon=127', 'lat'],
    ] as const) {
      const answer = await request(port, `/api/korea/v1/${target}`);
      assert.equal(answer.status, 400, target);
      assert.equal(JSON.parse(answer.body.toString()).violations[0].field, field, target);
    }
  });

  it('answers 500 without details for an unexpected error', async (t) => {
    const { port, logs } = await start(t);
    const answer = await request(port, '/api/korea/v1/list-region-indicators');
    assert.equal(answer.status, 500);
    assert.deepEqual(JSON.parse(answer.body.toString()), { message: 'Internal server error' });
    assert.ok(logs.some((line) => line.includes('secret detail')));
  });

  it('compresses a large answer for a client that accepts it', async (t) => {
    const cameras = Array.from({ length: 100 }, () => camera);
    const { port } = await start(t, { over: { cameras: { read: () => ({ cameras, fetchedAt: 1 }), stream: async () => null } } });
    const answer = await request(port, LIST, { headers: { 'accept-encoding': 'gzip' } });
    assert.equal(answer.headers['content-encoding'], 'gzip');
    assert.equal(answer.headers.vary, 'Accept-Encoding');
    assert.equal(JSON.parse(gunzipSync(answer.body).toString()).cameras.length, 100);
    assert.equal((await request(port, LIST)).headers['content-encoding'], undefined);
  });

  it('gives up on an answer that takes too long, and limits how long a request may arrive', async (t) => {
    const { port, server } = await start(t, { answerTimeoutMs: 20, over: { incidents: () => new Promise(() => {}) } });
    assert.equal(await status(port, '/api/korea/v1/list-korea-incidents'), 502);
    assert.deepEqual([server.headersTimeout, server.requestTimeout], [15_000, 30_000]);
  });
});

