/**
 * Filling the KOSIS half of the regional statistics store, for the RPC handlers and for
 * scripts/seed-region-stats.mjs. The tables and their region codes are in shared/korea-region-kosis.ts.
 *
 *  - Stored under keys of its own, so a missing or refused key leaves the 행정안전부 figures as they are.
 *  - A table is asked for only when a newer period should be out, at most once a day until it is, and then over its
 *    whole window, which also takes the agency's revisions. One request at a time, 0.7 s apart (the limit is 200 a
 *    minute).
 *  - The key travels in the request URL. No URL, answer body or network error text is logged, stored or returned:
 *    a failure names the table and the KOSIS error code only.
 *  - The rows are kept in `.personal/region-stats/raw/kosis_<table>.json` (never in the repository).
 */
import {
  duePeriod,
  KOSIS_TABLES,
  parseKosisTable,
  periodRange,
  prdSe,
  toPrdDe,
  type KosisQuery,
  type KosisRow,
  type KosisTable,
  type KosisTableSpec,
} from '../../../../shared/korea-region-kosis.ts';
import type { KosisData } from '../../../../shared/korea-region-stats.ts';
import { RegionStatsError, RETRY_AFTER_FAILURE_MS, type RegionStatsStore } from './region-stats-collect.ts';

export const KOSIS_STATS_KEY = 'korea:stats:kosis:v1';
export const KOSIS_STATS_META_KEY = 'seed-meta:korea:stats-kosis';
export const KOSIS_STATE_KEY = 'korea:stats:kosis-refresh:v1';
const LOCK_KEY = 'korea:stats:kosis-lock:v1';
const LOCK_SECONDS = 30 * 60;
/** A table whose newer period is not out yet is asked again after this long. */
export const KOSIS_RECHECK_MS = 24 * 60 * 60 * 1000;
export const KOSIS_GAP_MS = 700;
const REQUEST_TIMEOUT_MS = 90_000;
const USER_AGENT = 'Mozilla/5.0 (compatible; region-stats/1.0)';
const ENDPOINT = 'https://kosis.kr/openapi/Param/statisticsParameterData.do';
/** KOSIS error codes for a key that is missing or not accepted. */
const KEY_REFUSED = new Set(['10', '11']);

export interface KosisStore {
  version: 1;
  tables: KosisData;
  /** When each table was last answered, epoch ms. */
  checked: Partial<Record<KosisTable, number>>;
}

export interface KosisState {
  readonly failedAt: number;
  readonly refused: boolean;
  readonly tables: readonly KosisTable[];
}

export interface KosisOptions {
  readonly store: RegionStatsStore;
  readonly rawDir: string;
  /** KOSIS_API_KEY; '' asks nothing. */
  readonly key: string;
  readonly offline?: boolean;
  readonly now?: () => number;
  readonly fetchImpl?: typeof fetch;
  readonly sleep?: (ms: number) => Promise<void>;
  readonly log?: (line: string) => void;
}

const empty = (): KosisStore => ({ version: 1, tables: {}, checked: {} });

export async function readKosisStats(store: RegionStatsStore): Promise<KosisStore> {
  const text = await store.get(KOSIS_STATS_KEY);
  if (!text) return empty();
  const data = JSON.parse(text) as KosisStore;
  return data?.version === 1 ? data : empty();
}

export async function readKosisState(store: RegionStatsStore): Promise<KosisState | null> {
  const text = await store.get(KOSIS_STATE_KEY);
  return text ? JSON.parse(text) as KosisState : null;
}

const last = <T>(items: readonly T[]): T | undefined => items[items.length - 1];

export const latestPeriod = (data: KosisStore, id: KosisTable): string =>
  last(Object.keys(data.tables[id]?.periods ?? {}).sort()) ?? '';

/** The tables worth asking about now. */
export function dueTables(data: KosisStore, now: number): KosisTableSpec[] {
  return KOSIS_TABLES.filter((spec) => latestPeriod(data, spec.id) < duePeriod(spec, now)
    && (!data.tables[spec.id] || now - (data.checked[spec.id] ?? 0) >= KOSIS_RECHECK_MS));
}

class KeyRefused extends RegionStatsError {}

function rawFiles(dir: string) {
  const load = (name: string) => (globalThis as { process?: { getBuiltinModule?: (id: string) => unknown } }).process?.getBuiltinModule?.(name);
  const fs = load('node:fs') as typeof import('node:fs') | undefined;
  const path = load('node:path') as typeof import('node:path') | undefined;
  if (!fs || !path) throw new RegionStatsError('no file system for the raw downloads');
  const file = (id: KosisTable) => path.join(dir, `kosis_${id}.json`);
  return {
    read(id: KosisTable): Record<string, KosisRow[]> | null {
      return fs.existsSync(file(id)) ? JSON.parse(fs.readFileSync(file(id), 'utf8')) as Record<string, KosisRow[]> : null;
    },
    write(id: KosisTable, text: string): void {
      fs.mkdirSync(dir, { recursive: true });
      fs.writeFileSync(`${file(id)}.tmp`, text);
      fs.renameSync(`${file(id)}.tmp`, file(id));
    },
  };
}

export interface KosisResult {
  readonly data: KosisStore;
  readonly requests: number;
  readonly failed: readonly KosisTable[];
  readonly refused: boolean;
}

export async function collectKosisStats({
  store, rawDir, key, offline = false, now = Date.now, fetchImpl = globalThis.fetch,
  sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms)), log = () => {},
}: KosisOptions): Promise<KosisResult> {
  const files = rawFiles(rawDir);
  const data = await readKosisStats(store);
  const failed: KosisTable[] = [];
  let refused = false;
  let changed = false;
  let requests = 0;
  let askedAt = 0;

  async function request(label: string, spec: KosisTableSpec, query: KosisQuery, from: string, to: string): Promise<KosisRow[]> {
    const wait = askedAt + KOSIS_GAP_MS - now();
    if (askedAt && wait > 0) await sleep(wait);
    requests += 1;
    const params = new URLSearchParams({
      method: 'getList', apiKey: key, format: 'json', jsonVD: 'Y', orgId: query.orgId, tblId: query.tblId, itmId: query.itmId,
      objL1: query.objL1, ...(query.objL2 ? { objL2: query.objL2 } : {}), prdSe: prdSe(spec.frequency),
      startPrdDe: toPrdDe(from), endPrdDe: toPrdDe(to),
    });
    let body: unknown;
    try {
      const response = await fetchImpl(`${ENDPOINT}?${params}`, { headers: { 'User-Agent': USER_AGENT }, signal: AbortSignal.timeout(REQUEST_TIMEOUT_MS) });
      if (!response.ok) throw new RegionStatsError(`${label}: HTTP ${response.status}`);
      body = await response.json();
    } catch (error) {
      if (error instanceof RegionStatsError) throw error;
      // The error text may quote the URL, and with it the key.
      throw new RegionStatsError(`${label}: request failed (${(error as Error)?.name ?? 'unknown'})`);
    } finally {
      askedAt = now();
    }
    if (Array.isArray(body)) {
      return (body as KosisRow[]).map(({ C1, C1_NM, C2, C2_NM, ITM_ID, PRD_DE, DT }) => ({ C1, C1_NM, C2, C2_NM, ITM_ID, PRD_DE, DT }));
    }
    const code = String((body as { err?: unknown } | null)?.err ?? '').replace(/[^0-9]/g, '').slice(0, 4);
    // 30: nothing in these periods.
    if (code === '30') return [];
    if (KEY_REFUSED.has(code)) throw new KeyRefused(`${label}: the key was refused (error ${code})`);
    throw new RegionStatsError(`${label}: error ${code || 'unknown'}`);
  }

  async function ask(spec: KosisTableSpec, to: string): Promise<Record<string, KosisRow[]>> {
    const answers: Record<string, KosisRow[]> = {};
    for (const query of spec.queries) {
      // The monthly 시도 index is asked in months, up to the last month of the newest quarter.
      const monthly = spec.id === 'apartment' && query.key === 'sido';
      const asked: KosisTableSpec = monthly ? { ...spec, frequency: 'month' } : spec;
      const month = (quarter: string) => `${quarter.slice(0, 4)}-${String(Number(quarter.slice(-1)) * 3).padStart(2, '0')}`;
      const periods = monthly ? periodRange(month(spec.first), month(to)) : periodRange(spec.first, to);
      const size = query.maxPeriods ?? periods.length;
      const rows: KosisRow[] = [];
      for (let at = 0; at < periods.length; at += size) {
        const part = periods.slice(at, at + size);
        const label = `kosis ${spec.id} ${part[0]}..${last(part)}`;
        for (const row of await request(label, asked, query, part[0] as string, last(part) as string)) rows.push(row);
      }
      answers[query.key] = rows;
    }
    return answers;
  }

  function keep(id: KosisTable, periods: ReturnType<typeof parseKosisTable>): void {
    data.tables[id] = { periods: { ...data.tables[id]?.periods, ...periods }, receivedAt: now() };
    changed = true;
  }

  for (const spec of dueTables(data, now())) {
    const due = duePeriod(spec, now());
    try {
      if (!data.tables[spec.id]) {
        const saved = files.read(spec.id);
        if (saved) keep(spec.id, parseKosisTable(spec.id, saved));
      }
      if (latestPeriod(data, spec.id) >= due || offline || !key) continue;
      const answers = await ask(spec, due);
      keep(spec.id, parseKosisTable(spec.id, answers));
      data.checked[spec.id] = now();
      const text = JSON.stringify(answers);
      files.write(spec.id, text.split(key).join(''));
      log(`  [region-stats] kosis ${spec.id}: stored up to ${latestPeriod(data, spec.id)}`);
    } catch (error) {
      failed.push(spec.id);
      log(`  [region-stats] ${error instanceof RegionStatsError || (error as Error).message.startsWith('kosis ') ? (error as Error).message : `kosis ${spec.id}: ${(error as Error).name}`}`);
      if (error instanceof KeyRefused) {
        refused = true;
        break;
      }
    }
  }

  if (changed) {
    await store.set(KOSIS_STATS_KEY, JSON.stringify(data));
    const tables = Object.values(data.tables);
    await store.set(KOSIS_STATS_META_KEY, JSON.stringify({
      fetchedAt: Math.max(...tables.map((table) => table.receivedAt)), recordCount: tables.length, sourceVersion: 'kosis-openapi-v1',
    }));
  }
  return { data, requests, failed, refused };
}

/** Like the 행정안전부 refresher: behind a response, one at a time, and not within 6 hours of a failure. */
export function createKosisRefresher(options: KosisOptions) {
  const { store, key, now = Date.now, log = () => {} } = options;
  let running: Promise<void> | null = null;
  let starting: Promise<boolean> | null = null;

  async function start(data: KosisStore): Promise<boolean> {
    if (!key || dueTables(data, now()).length === 0) return false;
    const state = await readKosisState(store);
    if (state && now() - state.failedAt < RETRY_AFTER_FAILURE_MS) return false;
    if (!await store.setIfAbsent(LOCK_KEY, '1', LOCK_SECONDS)) return true;
    running = (async () => {
      try {
        const { failed, refused } = await collectKosisStats(options);
        if (failed.length === 0) await store.delete(KOSIS_STATE_KEY);
        else await store.set(KOSIS_STATE_KEY, JSON.stringify({ failedAt: now(), refused, tables: failed } satisfies KosisState));
      } catch (error) {
        log(`[region-stats] kosis refresh failed: ${(error as Error).name}`);
        await store.set(KOSIS_STATE_KEY, JSON.stringify({ failedAt: now(), refused: false, tables: KOSIS_TABLES.map((spec) => spec.id) } satisfies KosisState));
      } finally {
        await store.delete(LOCK_KEY);
      }
    })().catch((error) => log(`[region-stats] kosis refresh could not be recorded: ${(error as Error).name}`))
      .finally(() => { running = null; });
    return true;
  }

  return {
    async maybeStart(data: KosisStore): Promise<boolean> {
      if (running) return true;
      starting ??= start(data).finally(() => { starting = null; });
      return starting;
    },
    /** For tests: resolves when the running refresh has finished. */
    idle: async (): Promise<void> => { await running; },
  };
}
