/**
 * What the three regional statistics RPCs share: the stored data, its freshness, and the refresh that runs behind a
 * response (region-stats-collect.ts). A request never waits for a download.
 */
import type {
  RegionStatPoint,
  RegionStatsStatus,
} from '../../../../src/generated/server/koreamonitor/infrastructure/v1/service_server';

import type { KosisTable } from '../../../../shared/korea-region-kosis';
import { dueMonth, shownMonths, type RegionPoint, type RegionStatsData } from '../../../../shared/korea-region-stats';
import { isRedisConfigured, runRedisPipeline, type RedisPipelineCommand } from '../../../_shared/redis';
import { createRefresher, readRefreshState, readRegionStats, type RegionStatsStore } from './region-stats-collect';
import { createKosisRefresher, dueTables, readKosisState, readKosisStats } from './region-stats-kosis-collect';

/** Throws when the store does not answer, so that an unread store is never taken for an empty one. */
async function command(args: RedisPipelineCommand): Promise<unknown> {
  const [reply] = await runRedisPipeline([args], true);
  if (!reply || reply.error) throw new Error(`regional statistics store: ${String(args[0])} failed`);
  return reply.result ?? null;
}

const redisStore: RegionStatsStore = {
  get: async (key) => (await command(['GET', key])) as string | null,
  set: async (key, value) => { await command(['SET', key, value]); },
  setIfAbsent: async (key, value, ttlSeconds) => (await command(['SET', key, value, 'NX', 'EX', ttlSeconds])) === 'OK',
  delete: async (key) => { await command(['DEL', key]); },
};

const env = () => globalThis.process?.env ?? {};

let refresher: ReturnType<typeof createRefresher> | null = null;
let kosisRefresher: ReturnType<typeof createKosisRefresher> | null = null;

const refreshOptions = () => ({
  store: redisStore,
  rawDir: env().WM_REGION_STATS_RAW_DIR || `${globalThis.process?.cwd?.() ?? '.'}/.personal/region-stats/raw`,
  offline: env().WM_REGION_STATS_OFFLINE === '1',
  log: (line: string) => console.warn(line),
});

function sharedRefresher() {
  refresher ??= createRefresher(refreshOptions());
  return refresher;
}

const kosisKey = () => env().KOSIS_API_KEY?.trim() ?? '';

/** Why a KOSIS figure may be behind: what the screen says next to it. */
export interface KosisStatus {
  readonly state: '' | 'key_missing' | 'refused' | 'failed' | 'refreshing';
  readonly failedAt: number;
}

/** The KOSIS tables laid into `data`, a refresh started if one is due, and each table's fetch state. */
async function addKosis(data: RegionStatsData): Promise<(table: KosisTable) => KosisStatus> {
  const stored = await readKosisStats(redisStore);
  data.kosis = stored.tables;
  const key = kosisKey();
  if (!key) return () => ({ state: 'key_missing', failedAt: 0 });
  kosisRefresher ??= createKosisRefresher({ ...refreshOptions(), key });
  const refreshing = await kosisRefresher.maybeStart(stored);
  const due = new Set(dueTables(stored, Date.now()).map((spec) => spec.id));
  const failure = refreshing ? null : await readKosisState(redisStore);
  return (table) => {
    if (refreshing && due.has(table)) return { state: 'refreshing', failedAt: 0 };
    if (failure?.refused) return { state: 'refused', failedAt: failure.failedAt };
    if (failure?.tables.includes(table)) return { state: 'failed', failedAt: failure.failedAt };
    return { state: '', failedAt: 0 };
  };
}

export async function loadRegionStats(): Promise<{ data: RegionStatsData; status: RegionStatsStatus; kosis: (table: KosisTable) => KosisStatus }> {
  const configured = isRedisConfigured();
  const data = configured ? await readRegionStats(redisStore) : { version: 1 as const, months: {}, annual: {}, receivedAt: 0 };
  let refreshing = false;
  let failedAt = 0;
  let kosis: (table: KosisTable) => KosisStatus = () => ({ state: '', failedAt: 0 });
  if (configured) {
    try {
      kosis = await addKosis(data);
    } catch (error) {
      console.warn(`[region-stats] kosis not read: ${(error as Error).name}`);
    }
    try {
      refreshing = await sharedRefresher().maybeStart(data);
      if (!refreshing) failedAt = (await readRefreshState(redisStore))?.failedAt ?? 0;
    } catch (error) {
      console.warn(`[region-stats] refresh not started: ${(error as Error).message}`);
    }
  }
  const months = shownMonths(data);
  return { data, kosis, status: { latestMonth: months[months.length - 1] ?? '', dueMonth: dueMonth(Date.now()), refreshing, failedAt } };
}

export const toPointMessage = ({ value, count, state, reason }: RegionPoint): RegionStatPoint => ({ value, count, state, reason });
