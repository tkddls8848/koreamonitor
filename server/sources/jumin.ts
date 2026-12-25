/**
 * Filling the regional statistics store (design: docs/superpowers/specs/2026-12-25-region-stats-design.md), for the
 * server and for scripts/collect.ts. Reading, checking and computing are in
 * shared/korea-region-stats.ts.
 *
 *  - Downloads are kept in `.personal/region-stats/raw/` (never in the repository) and a month that is there is never
 *    asked for again. With `offline` nothing is asked at all.
 *  - jumin.mois.go.kr: one request at a time, 5 s apart, within the page's own month limits (5-year age bands 3,
 *    others 6), at most 60 requests a run. The first answer that is not the table stops the run.
 *  - A newly published month's ages come from data.go.kr 15097972 when that file is already that month.
 *  - A month is stored only after it passes the checks, so a failure leaves what was there.
 *  - No key is used.

 */
import { existsSync, mkdirSync, readdirSync, readFileSync } from 'node:fs';
import path from 'node:path';

import {
  addAnnualCounts,
  addMonthlyRows,
  addMonths,
  ANNUAL_YEAR,
  decodeKorean,
  dueMonth,
  emptyRegionStats,
  monthRange,
  MONTHLY_TABLES,
  parseAccidentCsv,
  parseAdminDongCsv,
  parseCrimeCsv,
  parseJuminCsv,
  shownMonths,
  TABLE_FIRST_MONTH,
  type AnnualTable,
  type MonthlyTable,
  type RegionStatsData,
} from '../../shared/korea-region-stats.ts';
import { STATS_USER_AGENT } from '../identity.ts';
import { writeFileAtomic, type Store } from '../store.ts';

/** None of these expire: the data must still be there when nobody has looked for months. */
export const REGION_STATS_KEY = 'korea:stats:v1';
export const REGION_STATS_STATE_KEY = 'korea:stats:refresh:v1';
export const REGION_STATS_LOCK_KEY = 'korea:stats:lock:v1';
export const LOCK_SECONDS = 30 * 60;

export const RETRY_AFTER_FAILURE_MS = 6 * 60 * 60 * 1000;
const JUMIN_GAP_MS = 5_000;
const MAX_REQUESTS = 60;
const REQUEST_TIMEOUT_MS = 90_000;

/** The part of the store this uses. */
export type RegionStatsStore = Pick<Store, 'get' | 'set' | 'setIfAbsent' | 'delete'>;

export interface CollectOptions {
  readonly store: RegionStatsStore;
  readonly rawDir: string;
  readonly offline?: boolean;
  readonly now?: () => number;
  readonly fetchImpl?: typeof fetch;
  readonly sleep?: (ms: number) => Promise<void>;
  readonly log?: (line: string) => void;
}

/** A failure whose text is safe to log: the source and what it answered, never a body. */
export class RegionStatsError extends Error {}

export async function readRegionStats(store: RegionStatsStore): Promise<RegionStatsData> {
  const data = store.get(REGION_STATS_KEY) as RegionStatsData | null;
  return data?.version === 1 ? data : emptyRegionStats();
}

function rawCache(dir: string) {
  return {
    names: (): string[] => (existsSync(dir) ? readdirSync(dir).sort() : []),
    read: (name: string): Uint8Array | null => {
      const file = path.join(dir, name);
      return existsSync(file) ? readFileSync(file) : null;
    },
    write(name: string, bytes: Uint8Array): void {
      mkdirSync(dir, { recursive: true });
      writeFileAtomic(path.join(dir, name), bytes);
    },
  };
}

const JUMIN: Record<MonthlyTable, { path: string; months: number; query: string }> = {
  age: { path: 'downloadCsvAge.do', months: 3, query: 'sum=sum&sltUndefType=&sltOrderType=1&sltOrderValue=ASC&sltArgTypes=5&sltArgTypeA=0&sltArgTypeB=100&category=month' },
  house: { path: 'downloadCsv.do', months: 6, query: 'gender=gender&sum=sum&sltOrderType=1&sltOrderValue=ASC&category=month' },
  single: { path: 'downloadCsvEtc.do', months: 6, query: 'sum=sum&sltUndefType=&sltOrderType=1&sltOrderValue=ASC&category=households' },
  birth: { path: 'downloadCsvEtc.do', months: 6, query: 'sum=sum&sltUndefType=&sltOrderType=1&sltOrderValue=ASC&category=birth' },
  death: { path: 'downloadCsvEtc.do', months: 6, query: 'sum=sum&sltUndefType=&sltOrderType=1&sltOrderValue=ASC&category=death' },
};

export const juminMonthLimit = (table: MonthlyTable): number => JUMIN[table].months;

/** `house` first: the other tables are checked against its population. */
const TABLE_ORDER: readonly MonthlyTable[] = ['house', ...MONTHLY_TABLES.filter((table) => table !== 'house')];
const ANNUAL_FILES: Record<AnnualTable, { id: string; parse: typeof parseAccidentCsv }> = {
  accident: { id: '15070297', parse: parseAccidentCsv },
  crime: { id: '3074462', parse: parseCrimeCsv },
};
const DONG_FILE_ID = '15097972';

const compact = (month: string) => month.replace('-', '');

/** Consecutive runs of `months`, none longer than `limit`. */
export function chunkMonths(months: readonly string[], limit: number): string[][] {
  const chunks: string[][] = [];
  for (const month of months) {
    const last = chunks[chunks.length - 1];
    if (last && last.length < limit && addMonths(last[last.length - 1] as string, 1) === month) last.push(month);
    else chunks.push([month]);
  }
  return chunks;
}

export async function collectRegionStats({
  store, rawDir, offline = false, now = Date.now, fetchImpl = globalThis.fetch,
  sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms)), log = () => {},
}: CollectOptions): Promise<{ data: RegionStatsData; requests: number }> {
  const cache = rawCache(rawDir);
  const data = await readRegionStats(store);
  const before = data.receivedAt;
  const due = dueMonth(now());
  let requests = 0;
  let juminAskedAt = 0;

  async function request(label: string, url: string, init: RequestInit = {}): Promise<Response> {
    if (requests >= MAX_REQUESTS) throw new RegionStatsError(`${label}: stopped at ${MAX_REQUESTS} requests`);
    requests += 1;
    let response: Response;
    try {
      response = await fetchImpl(url, {
        ...init,
        headers: { 'User-Agent': STATS_USER_AGENT, ...(init.headers as Record<string, string> | undefined) },
        signal: AbortSignal.timeout(REQUEST_TIMEOUT_MS),
      });
    } catch (error) {
      throw new RegionStatsError(`${label}: request failed (${(error as Error)?.name ?? 'unknown'})`);
    }
    if (!response.ok) throw new RegionStatsError(`${label}: HTTP ${response.status}`);
    return response;
  }

  async function juminDownload(table: MonthlyTable, months: readonly string[]): Promise<void> {
    const [from, to] = [months[0] as string, months[months.length - 1] as string];
    const label = `jumin ${table} ${from}..${to}`;
    const wait = juminAskedAt + JUMIN_GAP_MS - now();
    if (juminAskedAt && wait > 0) await sleep(wait);
    const { path, query } = JUMIN[table];
    const body = `sltOrgType=1&sltOrgLvl1=A&sltOrgLvl2=&${query}`
      + `&searchYearStart=${from.slice(0, 4)}&searchMonthStart=${from.slice(5)}&searchYearEnd=${to.slice(0, 4)}&searchMonthEnd=${to.slice(5)}`;
    let bytes: Uint8Array;
    try {
      const response = await request(label, `https://jumin.mois.go.kr/${path}?searchYearMonth=month&xlsStats=2`, {
        method: 'POST', headers: { 'Content-Type': 'application/x-www-form-urlencoded' }, body,
      });
      bytes = new Uint8Array(await response.arrayBuffer());
    } finally {
      juminAskedAt = now();
    }
    const rows = parseJuminCsv(table, decodeKorean(bytes));
    if (months.some((month) => !rows.get(month)?.length)) throw new RegionStatsError(`${label}: a month is empty (not published yet?)`);
    addMonthlyRows(data, table, new Map(months.map((month) => [month, rows.get(month) ?? []])), now());
    cache.write(`${table}_${compact(from)}_${compact(to)}.csv`, bytes);
    log(`  [region-stats] ${label}: stored`);
  }

  /** data.go.kr's two-step file download; the addresses are the portal page's own. */
  async function portalFile(id: string): Promise<{ bytes: Uint8Array; year: string }> {
    const label = `data.go.kr ${id}`;
    const page = await (await request(label, `https://www.data.go.kr/data/${id}/fileData.do`)).text();
    const detail = new RegExp(`fn_fileDataDown\\('${id}',\\s*'(uddi:[0-9a-f-]+)'`).exec(page)?.[1];
    if (!detail) throw new RegionStatsError(`${label}: the page names no file`);
    const meta = await (await request(label, `https://www.data.go.kr/tcs/dss/selectFileDataDownload.do?recommendDataYn=Y&publicDataPk=${id}&publicDataDetailPk=${detail}&fileDetailSn=1`)).json() as { atchFileId?: unknown };
    if (typeof meta.atchFileId !== 'string' || !/^[\w-]+$/.test(meta.atchFileId)) throw new RegionStatsError(`${label}: no file id`);
    const file = await request(label, `https://www.data.go.kr/cmm/cmm/fileDownload.do?atchFileId=${meta.atchFileId}&fileDetailSn=1`);
    // The file's title ends in its reference date (`…_20251231`).
    return { bytes: new Uint8Array(await file.arrayBuffer()), year: /_(20\d{2})1231/.exec(page)?.[1] ?? '' };
  }

  /** The dong file for `month`, if it is at hand or published; false sends the caller to jumin. */
  async function addFromDongFile(month: string): Promise<boolean> {
    const name = `admm_${compact(month)}.csv`;
    let bytes = cache.read(name);
    const cached = bytes !== null;
    if (!bytes && offline) return false;
    try {
      bytes ??= (await portalFile(DONG_FILE_ID)).bytes;
      const table = parseAdminDongCsv(decodeKorean(bytes));
      if (table.month !== month) return false;
      addMonthlyRows(data, 'age', new Map([[month, table.rows]]), now());
    } catch (error) {
      log(`  [region-stats] dong file not used: ${(error as Error).message}`);
      return false;
    }
    if (!cached) cache.write(name, bytes);
    return true;
  }

  async function fillTable(table: MonthlyTable): Promise<void> {
    const wanted = new Set(monthRange(TABLE_FIRST_MONTH[table], due).filter((month) => !data.months[month]?.[table]));
    if (wanted.size === 0) return;
    const file = new RegExp(`^${table}_(\\d{6})_(\\d{6})\\.csv$`);
    for (const name of cache.names()) {
      const range = file.exec(name);
      if (!range || ![...wanted].some((month) => compact(month) >= (range[1] as string) && compact(month) <= (range[2] as string))) continue;
      const rows = parseJuminCsv(table, decodeKorean(cache.read(name) as Uint8Array));
      const usable = new Map([...rows].filter(([month]) => wanted.has(month)));
      addMonthlyRows(data, table, usable, now());
      for (const month of usable.keys()) wanted.delete(month);
    }
    if (table === 'age' && wanted.has(due) && await addFromDongFile(due)) wanted.delete(due);
    if (offline) return;
    for (const chunk of chunkMonths([...wanted].sort(), JUMIN[table].months)) await juminDownload(table, chunk);
  }

  async function fillAnnual(table: AnnualTable): Promise<void> {
    if (data.annual[table]?.year === ANNUAL_YEAR) return;
    const name = `${table}_${ANNUAL_YEAR}.csv`;
    let bytes = cache.read(name);
    const cached = bytes !== null;
    if (!bytes) {
      if (offline) return;
      const file = await portalFile(ANNUAL_FILES[table].id);
      // The portal serves only the newest file; a later year would not match the populations of ANNUAL_YEAR.
      if (file.year && file.year !== ANNUAL_YEAR) throw new RegionStatsError(`data.go.kr ${ANNUAL_FILES[table].id}: the file is now ${file.year}, not ${ANNUAL_YEAR}`);
      bytes = file.bytes;
    }
    addAnnualCounts(data, table, ANNUAL_FILES[table].parse(decodeKorean(bytes)), now());
    if (!cached) cache.write(name, bytes);
  }

  try {
    for (const table of TABLE_ORDER) await fillTable(table);
    for (const table of ['accident', 'crime'] as const) await fillAnnual(table);
  } finally {
    // What passed its checks is kept even when a later table failed; a month shows only when all its tables are in.
    if (data.receivedAt !== before) store.set(REGION_STATS_KEY, data);
  }
  return { data, requests };
}

/** Whether a newer month should be out, or an annual file has never arrived. */
export function needsRefresh(data: RegionStatsData, now: number): boolean {
  const months = shownMonths(data);
  return (months[months.length - 1] ?? '') < dueMonth(now) || !data.annual.accident || !data.annual.crime;
}

export interface RefreshState {
  readonly failedAt: number;
  readonly error: string;
}

export async function readRefreshState(store: RegionStatsStore): Promise<RefreshState | null> {
  return store.get(REGION_STATS_STATE_KEY) as RefreshState | null;
}

/**
 * Runs `collectRegionStats` behind a response when something is due: one at a time (in this process and, by the lock,
 * across processes) and not within 6 hours of a failure. Returns whether a refresh is running.
 */
export function createRefresher(options: CollectOptions) {
  const { store, now = Date.now, log = () => {} } = options;
  let running: Promise<void> | null = null;
  let starting: Promise<boolean> | null = null;

  async function start(data: RegionStatsData): Promise<boolean> {
    if (!needsRefresh(data, now())) return false;
    const state = await readRefreshState(store);
    if (state && now() - state.failedAt < RETRY_AFTER_FAILURE_MS) return false;
    if (!store.setIfAbsent(REGION_STATS_LOCK_KEY, '1', LOCK_SECONDS)) return true;
    running = (async () => {
      try {
        const result = await collectRegionStats(options);
        // Offline, something can stay due for ever; that waits like a failure.
        if (needsRefresh(result.data, now())) throw new RegionStatsError('the newest month is still missing');
        store.delete(REGION_STATS_STATE_KEY);
      } catch (error) {
        const message = error instanceof Error ? error.message : 'unknown';
        log(`[region-stats] refresh failed: ${message}`);
        store.set(REGION_STATS_STATE_KEY, { failedAt: now(), error: message.slice(0, 200) });
      } finally {
        store.delete(REGION_STATS_LOCK_KEY);
      }
    })().catch((error) => log(`[region-stats] refresh could not be recorded: ${(error as Error).message}`))
      .finally(() => { running = null; });
    return true;
  }

  return {
    async maybeStart(data: RegionStatsData): Promise<boolean> {
      if (running) return true;
      starting ??= start(data).finally(() => { starting = null; });
      return starting;
    },
    /** For tests: resolves when the running refresh has finished. */
    idle: async (): Promise<void> => { await running; },
  };
}
