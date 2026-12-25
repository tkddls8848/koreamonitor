#!/usr/bin/env node
/**
 * Fills the regional statistics stores `korea:stats:v1` and `korea:stats:kosis:v1` (KOSIS, with KOSIS_API_KEY) of the
 * 지역 통계 tab:
 *
 *   npm run collect:personal -- region-stats      (or node scripts/seed-region-stats.mjs [--offline])
 *
 * The server refreshes it by itself when the tab is read, so this is not one of the default collectors. It only asks
 * for months that are neither stored nor in `.personal/region-stats/raw/`; `--offline` asks for nothing. The key is never
 * printed.
 */
import { fileURLToPath } from 'node:url';

import { collectRegionStats } from '../server/worldmonitor/infrastructure/v1/region-stats-collect.ts';
import { collectKosisStats, latestPeriod } from '../server/worldmonitor/infrastructure/v1/region-stats-kosis-collect.ts';
import { KOSIS_TABLES } from '../shared/korea-region-kosis.ts';
import { shownMonths } from '../shared/korea-region-stats.ts';
import { getRedisCredentials, loadEnvFile, redisCommand } from './_seed-utils.mjs';
import { isMainModule } from './lib/main-module.mjs';

const DEFAULT_RAW_DIR = fileURLToPath(new URL('../.personal/region-stats/raw', import.meta.url));

export function restStore(url, token) {
  const run = async (command) => (await redisCommand(url, token, command, { timeoutMs: 30_000 }))?.result ?? null;
  return {
    get: (key) => run(['GET', key]),
    set: async (key, value) => { await run(['SET', key, value]); },
    setIfAbsent: async (key, value, ttlSeconds) => (await run(['SET', key, value, 'NX', 'EX', String(ttlSeconds)])) === 'OK',
    delete: async (key) => { await run(['DEL', key]); },
  };
}

if (isMainModule(import.meta.url, process.argv[1])) {
  const startedAt = Date.now();
  loadEnvFile(import.meta.url);
  const { url, token } = getRedisCredentials();
  const options = {
    store: restStore(url, token),
    rawDir: process.env.WM_REGION_STATS_RAW_DIR || DEFAULT_RAW_DIR,
    offline: process.argv.includes('--offline') || process.env.WM_REGION_STATS_OFFLINE === '1',
    log: console.log,
  };
  // The two halves fail on their own.
  try {
    const key = process.env.KOSIS_API_KEY?.trim() ?? '';
    const { data, requests, failed } = await collectKosisStats({ ...options, key });
    const stored = KOSIS_TABLES.map((spec) => `${spec.id} ${latestPeriod(data, spec.id) || '-'}`).join(', ');
    console.log(`[region-stats] kosis: ${stored}; ${requests} requests${key ? '' : ' (KOSIS_API_KEY is not set)'}`);
    if (failed.length > 0) process.exitCode = 1;
  } catch (error) {
    console.error(`[region-stats] kosis: ${error.name}`);
    process.exitCode = 1;
  }
  try {
    const { data, requests } = await collectRegionStats(options);
    const months = shownMonths(data);
    console.log(`[region-stats] ${months.length} months (${months[0] ?? '-'} to ${months.at(-1) ?? '-'}), annual ${Object.keys(data.annual).join('+') || 'none'}, ${requests} requests`);
    if (months.length === 0) process.exitCode = 1;
    else console.log(`=== Done (${Date.now() - startedAt}ms) ===`);
  } catch (error) {
    console.error(`[region-stats] ${error.message}`);
    process.exitCode = 1;
  }
}
