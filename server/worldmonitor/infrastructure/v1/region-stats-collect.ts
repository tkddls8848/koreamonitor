/**
 * Filling the regional statistics store (design: docs/superpowers/specs/2026-12-25-region-stats-design.md), for the
 * RPC handlers and for scripts/seed-region-stats.mjs. Reading, checking and computing are in
 * shared/korea-region-stats.ts.
 *
 *  - Downloads are kept in `.personal/region-stats/raw/` (never in the repository) and a month that is there is never
 *    asked for again. With `offline` nothing is asked at all.
 *  - jumin.mois.go.kr: one request at a time, 5 s apart, within the page's own month limits (5-year age bands 3,
 *    others 6), at most 60 requests a run. The first answer that is not the table stops the run.
 *  - A newly published month's ages come from data.go.kr 15097972 when that file is already that month.
 *  - A month is stored only after it passes the checks, so a failure leaves what was there.
 *  - No key is used.
 *
 * Loaded by Node directly (type stripping) from the script and bundled into the API handler, so relative imports carry
 * `.ts` and the file system is reached through `process.getBuiltinModule`, which an edge bundle can carry.
 */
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
} from '../../../../shared/korea-region-stats.ts';

/** None of these expire: the data must still be there when nobody has looked for months. */
export const REGION_STATS_KEY = 'korea:stats:v1';
export const REGION_STATS_META_KEY = 'seed-meta:korea:stats';
export const REGION_STATS_STATE_KEY = 'korea:stats:refresh:v1';
const LOCK_KEY = 'korea:stats:lock:v1';
const LOCK_SECONDS = 30 * 60;

export const RETRY_AFTER_FAILURE_MS = 6 * 60 * 60 * 1000;
const JUMIN_GAP_MS = 5_000;
const MAX_REQUESTS = 60;
const REQUEST_TIMEOUT_MS = 90_000;
const USER_AGENT = 'Mozilla/5.0 (compatible; region-stats/1.0)';

export interface RegionStatsStore {
  get(key: string): Promise<string | null>;
  set(key: string, value: string): Promise<void>;
  /** True when this caller created the key. */
  setIfAbsent(key: string, value: string, ttlSeconds: number): Promise<boolean>;
  delete(key: string): Promise<void>;
}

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
  const text = await store.get(REGION_STATS_KEY);
  if (!text) return emptyRegionStats();
  const data = JSON.parse(text) as RegionStatsData;
  return data?.version === 1 ? data : emptyRegionStats();
}

function fileSystem() {
  const load = (name: string) => (globalThis as { process?: { getBuiltinModule?: (id: string) => unknown } }).process?.getBuiltinModule?.(name);
  const fs = load('node:fs') as typeof import('node:fs') | undefined;
  const path = load('node:path') as typeof import('node:path') | undefined;
  if (!fs || !path) throw new RegionStatsError('no file system for the raw downloads');
  return { fs, path };
}

function rawCache(dir: string) {
  const { fs, path } = fileSystem();
  return {
    names: (): string[] => (fs.existsSync(dir) ? fs.readdirSync(dir).sort() : []),
    read: (name: string): Uint8Array | null => {
      const file = path.join(dir, name);
      return fs.existsSync(file) ? fs.readFileSync(file) : null;
    },
    write(name: string, bytes: Uint8Array): void {
      fs.mkdirSync(dir, { recursive: true });
      const file = path.join(dir, name);
      fs.writeFileSync(`${file}.tmp`, bytes);
      fs.renameSync(`${file}.tmp`, file);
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
        headers: { 'User-Agent': USER_AGENT, ...(init.headers as Record<string, string> | undefined) },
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
    if (data.receivedAt !== before) {
      await store.set(REGION_STATS_KEY, JSON.stringify(data));
      const months = shownMonths(data);
      const latest = months[months.length - 1];
      if (latest) {
        const regions = Object.keys(data.months[latest]?.house ?? {}).length;
        await store.set(REGION_STATS_META_KEY, JSON.stringify({ fetchedAt: data.receivedAt, recordCount: regions, sourceVersion: 'mois-jumin-v1' }));
      }
    }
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
  const text = await store.get(REGION_STATS_STATE_KEY);
  return text ? JSON.parse(text) as RefreshState : null;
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
    if (!await store.setIfAbsent(LOCK_KEY, '1', LOCK_SECONDS)) return true;
    running = (async () => {
      try {
        const result = await collectRegionStats(options);
        // Offline, something can stay due for ever; that waits like a failure.
        if (needsRefresh(result.data, now())) throw new RegionStatsError('the newest month is still missing');
        await store.delete(REGION_STATS_STATE_KEY);
      } catch (error) {
        const message = error instanceof Error ? error.message : 'unknown';
        log(`[region-stats] refresh failed: ${message}`);
        await store.set(REGION_STATS_STATE_KEY, JSON.stringify({ failedAt: now(), error: message.slice(0, 200) }));
      } finally {
        await store.delete(LOCK_KEY);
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
