/**
 * What the three regional statistics RPCs share: the stored data, its freshness, and the refresh that runs behind a
 * response (region-stats-collect.ts). A request never waits for a download.
 */
import type {
  RegionStatPoint,
  RegionStatsStatus,
} from '../../../../src/generated/server/worldmonitor/infrastructure/v1/service_server';

import { dueMonth, shownMonths, type RegionPoint, type RegionStatsData } from '../../../../shared/korea-region-stats';
import { isRedisConfigured, runRedisPipeline, type RedisPipelineCommand } from '../../../_shared/redis';
import { createRefresher, readRefreshState, readRegionStats, type RegionStatsStore } from './region-stats-collect';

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

function sharedRefresher() {
  refresher ??= createRefresher({
    store: redisStore,
    rawDir: env().WM_REGION_STATS_RAW_DIR || `${globalThis.process?.cwd?.() ?? '.'}/.personal/region-stats/raw`,
    offline: env().WM_REGION_STATS_OFFLINE === '1',
    log: (line) => console.warn(line),
  });
  return refresher;
}

export async function loadRegionStats(): Promise<{ data: RegionStatsData; status: RegionStatsStatus }> {
  const configured = isRedisConfigured();
  const data = configured ? await readRegionStats(redisStore) : { version: 1 as const, months: {}, annual: {}, receivedAt: 0 };
  let refreshing = false;
  let failedAt = 0;
  if (configured) {
    try {
      refreshing = await sharedRefresher().maybeStart(data);
      if (!refreshing) failedAt = (await readRefreshState(redisStore))?.failedAt ?? 0;
    } catch (error) {
      console.warn(`[region-stats] refresh not started: ${(error as Error).message}`);
    }
  }
  const months = shownMonths(data);
  return { data, status: { latestMonth: months[months.length - 1] ?? '', dueMonth: dueMonth(Date.now()), refreshing, failedAt } };
}

export const toPointMessage = ({ value, count, state, reason }: RegionPoint): RegionStatPoint => ({ value, count, state, reason });
