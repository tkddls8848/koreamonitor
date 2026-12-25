/**
 * What the three regional statistics RPCs share: the stored data, its freshness, and the refresh that runs behind a
 * response (jumin.ts and kosis.ts). A request never waits for a download.
 */
import type { KosisTable } from '../../shared/korea-region-kosis.ts';
import { dueMonth, shownMonths, type RegionStatsData } from '../../shared/korea-region-stats.ts';
import { createRefresher, readRefreshState, readRegionStats, type RegionStatsStore } from './jumin.ts';
import { createKosisRefresher, dueTables, readKosisState, readKosisStats } from './kosis.ts';

/** Why a KOSIS figure may be behind: what the screen says next to it. */
export interface KosisStatus {
  readonly state: '' | 'key_missing' | 'refused' | 'failed' | 'refreshing';
  readonly failedAt: number;
}

export interface LoadedRegionStats {
  readonly data: RegionStatsData;
  readonly status: { latestMonth: string; dueMonth: string; refreshing: boolean; failedAt: number };
  readonly kosis: (table: KosisTable) => KosisStatus;
}

export interface RegionStatsDeps {
  readonly store: RegionStatsStore;
  readonly rawDir: string;
  readonly env: Readonly<Record<string, string | undefined>>;
  readonly offline?: boolean;
  readonly log?: (line: string) => void;
}

export function createRegionStats({ store, rawDir, env, offline = false, log = (line) => console.warn(line) }: RegionStatsDeps): () => Promise<LoadedRegionStats> {
  const options = { store, rawDir, offline, log };
  const refresher = createRefresher(options);
  let kosisRefresher: ReturnType<typeof createKosisRefresher> | null = null;

  /** The KOSIS tables laid into `data`, a refresh started if one is due, and each table's fetch state. */
  async function addKosis(data: RegionStatsData): Promise<(table: KosisTable) => KosisStatus> {
    const stored = await readKosisStats(store);
    data.kosis = stored.tables;
    const key = env.KOSIS_API_KEY?.trim() ?? '';
    if (!key) return () => ({ state: 'key_missing', failedAt: 0 });
    kosisRefresher ??= createKosisRefresher({ ...options, key });
    const refreshing = await kosisRefresher.maybeStart(stored);
    const due = new Set(dueTables(stored, Date.now()).map((spec) => spec.id));
    const failure = refreshing ? null : await readKosisState(store);
    return (table) => {
      if (refreshing && due.has(table)) return { state: 'refreshing', failedAt: 0 };
      if (failure?.refused) return { state: 'refused', failedAt: failure.failedAt };
      if (failure?.tables.includes(table)) return { state: 'failed', failedAt: failure.failedAt };
      return { state: '', failedAt: 0 };
    };
  }

  return async () => {
    // Throws when the store cannot be read, so an unread store is never taken for an empty one.
    const data = await readRegionStats(store);
    let refreshing = false;
    let failedAt = 0;
    let kosis: (table: KosisTable) => KosisStatus = () => ({ state: '', failedAt: 0 });
    try {
      kosis = await addKosis(data);
    } catch (error) {
      log(`[region-stats] kosis not read: ${(error as Error).name}`);
    }
    try {
      refreshing = await refresher.maybeStart(data);
      if (!refreshing) failedAt = (await readRefreshState(store))?.failedAt ?? 0;
    } catch (error) {
      log(`[region-stats] refresh not started: ${(error as Error).message}`);
    }
    const months = shownMonths(data);
    return { data, kosis, status: { latestMonth: months[months.length - 1] ?? '', dueMonth: dueMonth(Date.now()), refreshing, failedAt } };
  };
}
