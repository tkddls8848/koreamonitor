/**
 * KoreaMonitor incident sources, fetched on demand (design: docs/superpowers/specs/2026-12-24-korea-monitor-design.md).
 *
 * Nothing runs in the background: a request for the list reads each source through the shared cache, and only a
 * source whose cached copy has expired is fetched. With nobody looking, nothing is called.
 *
 *  - A source that fails serves its last good copy while that copy is fresh enough, marked `stale` with the time
 *    of the last success; past that it is `failed` and contributes nothing. A copy of a failure is cached for as
 *    long as a success, so a failing source is not asked again any sooner than a working one.
 *  - UTIC blocks addresses that ask often. Its copy lives 65 s and an in-process gate refuses a second request
 *    inside 60 s, so even a cache that cannot be read cannot push it past one request a minute.
 *  - One source failing never fails the list. A source with no key is `key_missing` and is not called.
 *  - A slow source never holds the list up: after `deadlineMs` the list is answered with that source's last good copy
 *    (or nothing), marked with the detail `slow`, while its fetch finishes in the background and fills the cache for
 *    the next request. AirKorea answered a cold query in 15 s on 2026-12-24 and in 0.1 s once warm.
 *  - ITS may refuse for a reason that asking again soon cannot change: the monthly allowance is used up
 *    (`quota_exceeded`, asked again every six hours) or the key is waiting for approval (`key_pending`, every hour).
 *    The time of the next attempt and the reason are stored, so a restart does not ask sooner.
 *  - The keys travel in query strings. No URL, response body or error message is logged or returned: a failure is
 *    one of a few fixed codes (HTTP 502, timeout, network, bad_response, key_rejected, key_pending,
 *    quota_exceeded).
 */
import {
  isExpired,
  mergeRoadIncidents,
  parseAirKoreaAlerts,
  parseItsEvents,
  parseKmaEarthquakes,
  parseKmaWarnings,
  parseUticIncidents,
  sortIncidents,
  type KoreaIncident,
  type KoreaSourceId,
  type ParsedIncidents,
} from '../../shared/korea-incidents.ts';
import { itsRefusal, type ItsRefusal } from '../../shared/road-cctv.ts';
import type { Cached } from '../cache.ts';
import { BROWSER_USER_AGENT } from '../identity.ts';
import type { Store } from '../store.ts';

export type KoreaSourceState = 'ok' | 'empty' | 'stale' | 'failed' | 'key_missing';

/** What one source returned on its last attempt; this is what the shared cache holds. */
export interface SourceSnapshot {
  readonly status: KoreaSourceState;
  /** When this attempt was made, epoch ms. */
  readonly fetchedAt: number;
  /** When the source last answered correctly, epoch ms; 0 when it never has. */
  readonly lastSuccessAt: number;
  readonly incidents: KoreaIncident[];
  readonly dropped: number;
  /** A fixed code, never a URL or a message from the agency. */
  readonly detail: string;
}

export interface KoreaSourceStatus {
  readonly id: KoreaSourceId;
  readonly label: string;
  readonly status: KoreaSourceState;
  readonly lastSuccessAt: number;
  readonly fetchedAt: number;
  readonly incidentCount: number;
  readonly droppedCount: number;
  readonly detail: string;
  /** A slot for a source that is not wired yet; the screen need not show it as a fault. */
  readonly optional: boolean;
}

export interface KoreaIncidentList {
  readonly incidents: KoreaIncident[];
  readonly sources: KoreaSourceStatus[];
  readonly generatedAt: number;
  /** How many ITS reports were folded into a UTIC incident. */
  readonly mergedCount: number;
}

export interface SourceHold {
  /** Epoch ms. */
  readonly until: number;
  readonly reason: ItsRefusal;
}

export interface KoreaSourceStore {
  /** Returns the cached snapshot, or runs `run`, caches what it returns for `ttlSeconds` and returns that. */
  cached(key: string, ttlSeconds: number, run: () => Promise<SourceSnapshot>): Promise<SourceSnapshot>;
  readLast(id: KoreaSourceId): Promise<SourceSnapshot | null>;
  writeLast(id: KoreaSourceId, snapshot: SourceSnapshot): Promise<void>;
  /** Until when a source must not be asked and why; null when it may be. */
  readHold(id: KoreaSourceId): Promise<SourceHold | null>;
  writeHold(id: KoreaSourceId, hold: SourceHold): Promise<void>;
}

/** Longer than a used-up monthly allowance can last, so the time of the last success is not forgotten meanwhile. */
const LAST_GOOD_TTL_SECONDS = 35 * 24 * 60 * 60;
const HOLD_MS: Readonly<Record<ItsRefusal, number>> = { quota_exceeded: 6 * 60 * 60 * 1000, key_pending: 60 * 60 * 1000 };
const isRefusal = (detail: string): detail is ItsRefusal => Object.hasOwn(HOLD_MS, detail);
const REQUEST_TIMEOUT_MS = 10_000;
/** How long one request waits for a source before answering without it. */
const DEFAULT_DEADLINE_MS = 8_000;
/** The shared cache gives up on a fetch after this; above every source's own request limit. */
const CACHE_FETCH_TIMEOUT_MS = 45_000;
const UTIC_MIN_GAP_MS = 60_000;
const KST_OFFSET_MS = 9 * 60 * 60 * 1000;

export function createSourceStore(store: Store, cached: Cached): KoreaSourceStore {
  return {
    async cached(key, ttlSeconds, run) {
      const snapshot = await cached<SourceSnapshot>(key, ttlSeconds, run, { timeoutMs: CACHE_FETCH_TIMEOUT_MS });
      if (!snapshot) throw new Error('cache returned nothing');
      return snapshot;
    },
    async readLast(id) {
      const stored = store.get(`korea:last:${id}:v1`) as SourceSnapshot | null;
      return stored && Array.isArray(stored.incidents) ? stored : null;
    },
    async writeLast(id, snapshot) {
      store.set(`korea:last:${id}:v1`, snapshot, LAST_GOOD_TTL_SECONDS);
    },
    async readHold(id) {
      const stored = store.get(`korea:hold:${id}:v1`) as { until?: unknown; reason?: unknown } | null;
      if (typeof stored?.until !== 'number') return null;
      // A hold written before reasons were kept was a used-up allowance.
      const reason = typeof stored.reason === 'string' && isRefusal(stored.reason) ? stored.reason : 'quota_exceeded';
      return { until: stored.until, reason };
    },
    async writeHold(id, hold) {
      store.set(`korea:hold:${id}:v1`, hold, HOLD_MS[hold.reason] / 1000);
    },
  };
}

/** A failure whose text is safe to log and return: only a fixed code. */
class SourceError extends Error {}

interface SourceContext {
  readonly key: string;
  readonly now: number;
  readonly fetchText: (url: string, timeoutMs?: number) => Promise<string>;
}

interface SourceDefinition {
  readonly id: KoreaSourceId;
  readonly label: string;
  readonly keyEnv: string;
  readonly ttlSeconds: number;
  /** How long after its last success a failing source may still show that success's incidents. */
  readonly maxStaleMs: number;
  /** The agency's own request limit when it differs from the default 10 s. */
  readonly timeoutMs?: number;
  /** Never ask twice inside this many ms, whatever the cache says. */
  readonly minGapMs?: number;
  readonly optional?: boolean;
  /** Absent for a slot with no parser yet. */
  readonly load?: (context: SourceContext) => Promise<ParsedIncidents>;
}

const MINUTE = 60_000;
const HOUR = 60 * MINUTE;

const kstDate = (epoch: number, daysBack = 0): string => {
  const date = new Date(epoch + KST_OFFSET_MS - daysBack * 24 * HOUR);
  return `${date.getUTCFullYear()}${String(date.getUTCMonth() + 1).padStart(2, '0')}${String(date.getUTCDate()).padStart(2, '0')}`;
};

function url(base: string, params: Record<string, string | number>): string {
  const target = new URL(base);
  for (const [name, value] of Object.entries(params)) target.searchParams.set(name, String(value));
  return target.href;
}

function parseJson(text: string): unknown {
  try {
    return JSON.parse(text);
  } catch {
    throw new SourceError('bad_response');
  }
}

function parsed<T>(read: () => T): T {
  try {
    return read();
  } catch {
    throw new SourceError('bad_response');
  }
}


const DATA_GO_KR = 'https://apis.data.go.kr';

export const KOREA_SOURCES: readonly SourceDefinition[] = [
  {
    // ITS limits the calls a key may make in a month and publishes no number: every 5 minutes is at most 8,928.
    id: 'its', label: '국토교통부 ITS 돌발상황', keyEnv: 'ITS_API_KEY', ttlSeconds: 300, maxStaleMs: 30 * MINUTE,
    load: async ({ key, fetchText }) => {
      const body = parseJson(await fetchText(url('https://openapi.its.go.kr:9443/eventInfo', {
        apiKey: key, type: 'all', eventType: 'all', minX: 124, maxX: 132, minY: 33, maxY: 39, getType: 'json',
      })));
      return parsed(() => parseItsEvents(body));
    },
  },
  {
    id: 'utic', label: '경찰청 UTIC 돌발정보', keyEnv: 'UTIC_API_KEY', ttlSeconds: 65, maxStaleMs: 30 * MINUTE, minGapMs: UTIC_MIN_GAP_MS,
    load: async ({ key, fetchText }) => {
      const xml = await fetchText(url('https://www.utic.go.kr/guide/imsOpenData.do', { key }));
      return parsed(() => parseUticIncidents(xml));
    },
  },
  {
    // The service answers only the last three days.
    id: 'kma-earthquake', label: '기상청 지진정보', keyEnv: 'DATA_GO_KR_SERVICE_KEY', ttlSeconds: 60, maxStaleMs: 6 * HOUR,
    load: async ({ key, now, fetchText }) => {
      const body = parseJson(await fetchText(url(`${DATA_GO_KR}/1360000/EqkInfoService/getEqkMsg`, {
        serviceKey: key, dataType: 'JSON', pageNo: 1, numOfRows: 50, fromTmFc: kstDate(now, 2), toTmFc: kstDate(now),
      })));
      return parsed(() => parseKmaEarthquakes(body));
    },
  },
  {
    id: 'kma-warning', label: '기상청 기상특보', keyEnv: 'DATA_GO_KR_SERVICE_KEY', ttlSeconds: 300, maxStaleMs: 3 * HOUR,
    load: async ({ key, fetchText }) => {
      const body = parseJson(await fetchText(url(`${DATA_GO_KR}/1360000/WthrWrnInfoService/getPwnStatus`, {
        serviceKey: key, dataType: 'JSON', pageNo: 1, numOfRows: 10,
      })));
      return parsed(() => parseKmaWarnings(body));
    },
  },
  {
    // An alert issued on 31 December and still in force on 1 January is filed under the old year.
    id: 'airkorea', label: '에어코리아 미세먼지 경보', keyEnv: 'DATA_GO_KR_SERVICE_KEY', ttlSeconds: 600, maxStaleMs: 6 * HOUR, timeoutMs: 30_000,
    load: async ({ key, now, fetchText }) => {
      const year = Number(kstDate(now).slice(0, 4));
      const newYear = kstDate(now).slice(4) <= '0102';
      const incidents: KoreaIncident[] = [];
      let dropped = 0;
      for (const queryYear of newYear ? [year, year - 1] : [year]) {
        const body = parseJson(await fetchText(url(`${DATA_GO_KR}/B552584/UlfptcaAlarmInqireSvc/getUlfptcaAlarmInfo`, {
          serviceKey: key, returnType: 'json', numOfRows: 100, pageNo: 1, year: queryYear,
        })));
        const part = parsed(() => parseAirKoreaAlerts(body));
        incidents.push(...part.incidents);
        dropped += part.dropped;
      }
      return { incidents, dropped };
    },
  },
  // 긴급재난문자 (DSSP-IF-00247) needs its own key from safetydata.go.kr, and no response from it has been seen,
  // so there is no parser: with a key it reports `not_implemented`, without one `key_missing`.
  { id: 'safetydata', label: '행정안전부 긴급재난문자', keyEnv: 'SAFETYDATA_API_KEY', ttlSeconds: 600, maxStaleMs: 0, optional: true },
];

export interface KoreaIncidentServiceDeps {
  readonly env: Readonly<Record<string, string | undefined>>;
  readonly store: KoreaSourceStore;
  readonly fetchImpl?: (input: string, init?: RequestInit) => Promise<Response>;
  readonly now?: () => number;
  readonly deadlineMs?: number;
  readonly log?: (line: string) => void;
}

/** Returns the function that answers a request for the incident list. */
export function createKoreaIncidentService(deps: KoreaIncidentServiceDeps): () => Promise<KoreaIncidentList> {
  const fetchImpl = deps.fetchImpl ?? ((input: string, init?: RequestInit) => globalThis.fetch(input, init));
  const now = deps.now ?? Date.now;
  const deadlineMs = deps.deadlineMs ?? DEFAULT_DEADLINE_MS;
  const log = deps.log ?? ((line: string) => console.warn(line));
  const lastAttemptAt = new Map<KoreaSourceId, number>();
  /** The same hold the shared cache has, for when the cache cannot keep it. */
  const held = new Map<KoreaSourceId, SourceHold>();

  async function fetchText(address: string, timeoutMs = REQUEST_TIMEOUT_MS): Promise<string> {
    let response: Response;
    try {
      response = await fetchImpl(address, { headers: { 'User-Agent': BROWSER_USER_AGENT }, signal: AbortSignal.timeout(timeoutMs) });
    } catch (error) {
      const name = (error as Error).name;
      const cause = (error as { cause?: { code?: unknown } }).cause?.code;
      throw new SourceError(name === 'TimeoutError' || name === 'AbortError' ? 'timeout' : typeof cause === 'string' ? `network ${cause}` : 'network');
    }
    if (!response.ok) {
      const refusal = itsRefusal(await response.text().catch(() => ''));
      if (refusal) throw new SourceError(refusal);
      throw new SourceError([400, 401, 403].includes(response.status) ? 'key_rejected' : `HTTP ${response.status}`);
    }
    try {
      return await response.text();
    } catch {
      throw new SourceError('network');
    }
  }

  /** One real attempt at a source. Never throws. */
  async function attempt(source: SourceDefinition): Promise<SourceSnapshot> {
    const fetchedAt = now();
    const key = deps.env[source.keyEnv]?.trim();
    const none = { incidents: [], dropped: 0 };
    if (!key) return { status: 'key_missing', fetchedAt, lastSuccessAt: 0, detail: `${source.keyEnv} is not set`, ...none };
    if (!source.load) return { status: 'failed', fetchedAt, lastSuccessAt: 0, detail: 'not_implemented', ...none };
    let detail: string;
    const stored = await deps.store.readHold(source.id).catch(() => null);
    const kept = held.get(source.id);
    const hold = stored && (!kept || stored.until > kept.until) ? stored : kept;
    if (hold && fetchedAt < hold.until) return withoutAnswer(source, hold.reason);
    try {
      const previous = lastAttemptAt.get(source.id);
      if (source.minGapMs && previous !== undefined && fetchedAt - previous < source.minGapMs) throw new SourceError('rate_gated');
      lastAttemptAt.set(source.id, fetchedAt);
      const { incidents, dropped } = await source.load({ key, now: fetchedAt, fetchText: (address) => fetchText(address, source.timeoutMs) });
      const snapshot: SourceSnapshot = {
        status: incidents.length > 0 ? 'ok' : 'empty', fetchedAt, lastSuccessAt: fetchedAt, incidents, dropped, detail: '',
      };
      await deps.store.writeLast(source.id, snapshot).catch(() => undefined);
      return snapshot;
    } catch (error) {
      detail = error instanceof SourceError ? error.message : 'unexpected_error';
      log(`[korea-incidents] ${source.id}: ${detail}`);
    }
    if (isRefusal(detail)) {
      const next: SourceHold = { until: fetchedAt + HOLD_MS[detail], reason: detail };
      held.set(source.id, next);
      await deps.store.writeHold(source.id, next).catch(() => undefined);
    }
    return withoutAnswer(source, detail, fetchedAt);
  }

  /** The last good copy, or nothing, for a source that cannot answer in time or at all. */
  async function withoutAnswer(source: SourceDefinition, detail: string, at = now()): Promise<SourceSnapshot> {
    const last = await deps.store.readLast(source.id).catch(() => null);
    const usable = last !== null && last.lastSuccessAt > 0 && at - last.lastSuccessAt <= source.maxStaleMs ? last : null;
    return {
      status: usable ? 'stale' : 'failed',
      fetchedAt: at,
      lastSuccessAt: last?.lastSuccessAt ?? 0,
      incidents: usable ? usable.incidents : [],
      dropped: usable ? usable.dropped : 0,
      detail,
    };
  }

  async function read(source: SourceDefinition): Promise<SourceSnapshot> {
    let timer: ReturnType<typeof setTimeout> | undefined;
    const answer = deps.store.cached(`korea:src:${source.id}:v1`, source.ttlSeconds, () => attempt(source)).catch((): null => null);
    const late = new Promise<'late'>((resolve) => { timer = setTimeout(() => resolve('late'), deadlineMs); timer.unref?.(); });
    try {
      const first = await Promise.race([answer, late]);
      // The fetch is left running when the deadline wins: it fills the cache for the next request.
      if (first === 'late') return await withoutAnswer(source, 'slow');
      // The cache could not answer and the fetch did not run to the end: report it, call nothing again.
      return first ?? await withoutAnswer(source, 'cache_error');
    } finally {
      clearTimeout(timer);
    }
  }

  return async () => {
    const snapshots = await Promise.all(KOREA_SOURCES.map(async (source) => [source, await read(source)] as const));
    const at = now();
    const incidentsOf = (id: KoreaSourceId): KoreaIncident[] =>
      (snapshots.find(([source]) => source.id === id)?.[1].incidents ?? []).filter((entry) => !isExpired(entry, at));
    const road = mergeRoadIncidents(incidentsOf('its'), incidentsOf('utic'));
    const incidents = sortIncidents([
      ...road.incidents,
      ...incidentsOf('kma-earthquake'),
      ...incidentsOf('kma-warning'),
      ...incidentsOf('airkorea'),
    ]);
    const sources = snapshots.map(([source, snapshot]): KoreaSourceStatus => ({
      id: source.id,
      label: source.label,
      status: snapshot.status,
      lastSuccessAt: snapshot.lastSuccessAt,
      fetchedAt: snapshot.fetchedAt,
      incidentCount: snapshot.incidents.filter((entry) => !isExpired(entry, at)).length,
      droppedCount: snapshot.dropped,
      detail: snapshot.detail,
      optional: source.optional === true,
    }));
    return { incidents, sources, generatedAt: at, mergedCount: road.merged };
  };
}
