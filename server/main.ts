/** `npm run start:personal`: one process, one port. */
import path from 'node:path';

import { createRoutes } from '../api/routes.ts';
import { createCache } from './cache.ts';
import { loadEnv, ROOT } from './env.ts';
import { bindHost, createHttpServer } from './http.ts';
import { startRoadCameraRefresher } from './sources/camera-refresh.ts';
import { readRoadCameras, refreshRoadCameras } from './sources/camera-list.ts';
import { createRoadStreamLookup } from './sources/camera-stream.ts';
import { createKoreaIncidentService, createSourceStore } from './sources/incidents.ts';
import { createRegionStats } from './sources/region-stats.ts';
import { createWeather } from './sources/weather.ts';
import { openStore } from './store.ts';

const SWEEP_EVERY_MS = 60 * 60_000;

async function start(): Promise<void> {
  loadEnv();
  const env = process.env;
  // Checked before anything starts.
  const host = bindHost(env.WM_PERSONAL_HOST);
  const store = openStore(env.WM_PERSONAL_STORE_DIR || path.join(ROOT, '.personal', 'store'));
  store.sweep();
  const cached = createCache(store);
  const read = () => readRoadCameras(store);
  const routes = createRoutes({
    incidents: createKoreaIncidentService({ env, store: createSourceStore(store, cached) }),
    cameras: { read, stream: createRoadStreamLookup({ env, readCameras: async () => read().cameras }) },
    weather: createWeather(cached),
    regionStats: createRegionStats({
      store,
      env,
      rawDir: env.WM_REGION_STATS_RAW_DIR || path.join(ROOT, '.personal', 'region-stats', 'raw'),
      offline: env.WM_REGION_STATS_OFFLINE === '1',
    }),
  });
  const server = await createHttpServer({
    distDir: env.WM_PERSONAL_DIST_DIR || path.join(ROOT, 'dist'),
    routes,
    allowedHosts: env.WM_PERSONAL_ALLOWED_HOSTS,
  });
  await new Promise<void>((resolve, reject) => {
    server.once('error', reject);
    server.listen(Number(env.WM_PERSONAL_PORT || 3000), host, resolve);
  });
  // The road camera list stays under a day old without anyone running the collect command.
  const cameras = startRoadCameraRefresher({
    env,
    run: (signal) => refreshRoadCameras(store, { env, signal }),
    readFetchedAt: () => read().fetchedAt,
  });
  const sweep = setInterval(() => store.sweep(), SWEEP_EVERY_MS);
  const close = async () => {
    clearInterval(sweep);
    server.closeAllConnections();
    await new Promise((resolve) => server.close(resolve));
    await cameras.close();
    process.exit(0);
  };
  process.once('SIGINT', () => void close());
  process.once('SIGTERM', () => void close());
  const address = server.address();
  const port = typeof address === 'object' && address ? address.port : 0;
  console.log(`KoreaMonitor: http://${host === '::1' ? '[::1]' : host}:${port} (외부 접속에는 HTTPS 프록시를 사용하세요)`);
}

start().catch((error: unknown) => {
  console.error((error as Error).message);
  process.exitCode = 1;
});
