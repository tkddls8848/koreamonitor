/**
 * `npm run collect:personal -- road-cctv | region-stats [--offline]`
 *
 *  - road-cctv (also with no name): the camera list, three requests. The running server does this once a day itself.
 *  - region-stats: only months that are neither stored nor in `.personal/region-stats/raw/`; `--offline` asks for
 *    nothing. The server refreshes it too, when the tab is read; the two share a lock.
 *
 * No key is ever printed.
 */
import path from 'node:path';

import { KOSIS_TABLES } from '../shared/korea-region-kosis.ts';
import { shownMonths } from '../shared/korea-region-stats.ts';
import { loadEnv, ROOT } from '../server/env.ts';
import { refreshRoadCameras } from '../server/sources/camera-list.ts';
import { collectRegionStats, LOCK_SECONDS, REGION_STATS_LOCK_KEY } from '../server/sources/jumin.ts';
import { collectKosisStats, KOSIS_LOCK_KEY, latestPeriod } from '../server/sources/kosis.ts';
import { openStore, type Store } from '../server/store.ts';

async function roadCctv(store: Store): Promise<void> {
  const result = await refreshRoadCameras(store);
  console.log(result === 'busy' ? '[road-cctv] another run is collecting the list' : `[road-cctv] stored ${result.cameras.length} cameras`);
}

async function locked(store: Store, lock: string, name: string, run: () => Promise<void>): Promise<void> {
  if (!store.setIfAbsent(lock, '1', LOCK_SECONDS)) {
    console.log(`[region-stats] ${name}: another refresh is running`);
    return;
  }
  try {
    await run();
  } finally {
    store.delete(lock);
  }
}

async function regionStats(store: Store): Promise<void> {
  const options = {
    store,
    rawDir: process.env.WM_REGION_STATS_RAW_DIR || path.join(ROOT, '.personal', 'region-stats', 'raw'),
    offline: process.argv.includes('--offline') || process.env.WM_REGION_STATS_OFFLINE === '1',
    log: console.log,
  };
  // The two halves fail on their own.
  try {
    await locked(store, KOSIS_LOCK_KEY, 'kosis', async () => {
      const key = process.env.KOSIS_API_KEY?.trim() ?? '';
      const { data, requests, failed } = await collectKosisStats({ ...options, key });
      const stored = KOSIS_TABLES.map((spec) => `${spec.id} ${latestPeriod(data, spec.id) || '-'}`).join(', ');
      console.log(`[region-stats] kosis: ${stored}; ${requests} requests${key ? '' : ' (KOSIS_API_KEY is not set)'}`);
      if (failed.length > 0) process.exitCode = 1;
    });
  } catch (error) {
    console.error(`[region-stats] kosis: ${(error as Error).name}`);
    process.exitCode = 1;
  }
  await locked(store, REGION_STATS_LOCK_KEY, 'jumin', async () => {
    const { data, requests } = await collectRegionStats(options);
    const months = shownMonths(data);
    console.log(`[region-stats] ${months.length} months (${months[0] ?? '-'} to ${months.at(-1) ?? '-'}), annual ${Object.keys(data.annual).join('+') || 'none'}, ${requests} requests`);
    if (months.length === 0) process.exitCode = 1;
  });
}

const COLLECTORS: Readonly<Record<string, (store: Store) => Promise<void>>> = { 'road-cctv': roadCctv, 'region-stats': regionStats };

const name = process.argv.slice(2).find((argument) => !argument.startsWith('--')) ?? 'road-cctv';
const collect = Object.hasOwn(COLLECTORS, name) ? COLLECTORS[name] : undefined;
if (!collect) {
  console.error(`unknown collector; use one of: ${Object.keys(COLLECTORS).join(', ')}`);
  process.exitCode = 2;
} else {
  loadEnv();
  try {
    await collect(openStore(process.env.WM_PERSONAL_STORE_DIR || path.join(ROOT, '.personal', 'store')));
  } catch (error) {
    console.error(`[${name}] ${(error as Error).message}`);
    process.exitCode = 1;
  }
}
