/**
 * The road CCTV camera list `road:cctv:v1` (design: docs/superpowers/specs/2026-12-21-road-cctv-layer-design.md).
 *
 * Once a day: the ITS list for expressways and for national roads, and UTIC's camera spreadsheet, one request each.
 * UTIC blocks addresses that crawl, so nothing here ever asks about a single camera. When one of the three lists
 * fails, its cameras from the last publication are kept and dated as they were.
 *
 * Only id, name, agency, road type and coordinates are stored: no stream address, key, camera password or camera IP.
 * No error or log line may carry a request URL, because both agencies take the key in the query string.
 */
import * as XLSX from '@e965/xlsx';

import {
  itsListUrl, itsRefusal, KOREA_BOUNDS, mergeCameraFeeds, parseItsCameras, parseUticRows, roadCameraFeed, ROAD_CCTV_KEY, UTIC_ORIGIN, uticListUrl,
  type ItsRefusal, type ParsedCameras, type RoadCamera, type RoadCameraFeed,
} from '../../shared/road-cctv.ts';
import { LIST_USER_AGENT } from '../identity.ts';
import type { Store } from '../store.ts';

const TTL_SECONDS = 7 * 24 * 60 * 60;
const LOCK_KEY = 'road:cctv:lock:v1';
const LOCK_SECONDS = 180;
const REQUEST_TIMEOUT_MS = 45_000;
const REFUSALS: Readonly<Record<ItsRefusal, string>> = {
  quota_exceeded: 'monthly call limit used up',
  key_pending: 'the key is waiting for approval',
};

/** An error whose message is safe to print: the status or the socket code, never the request. */
class ListError extends Error {}

type Fetch = (input: string, init?: RequestInit) => Promise<Response>;

export interface FeedReport {
  readonly fetchedAt: number;
  readonly count: number;
  readonly dropped: number;
  readonly excluded?: number;
}

export interface RoadCameraList {
  readonly fetchedAt: number;
  readonly cameras: RoadCamera[];
  readonly feeds: Partial<Record<RoadCameraFeed, FeedReport>>;
}

export function readRoadCameras(store: Pick<Store, 'get'>): { cameras: RoadCamera[]; fetchedAt: number } {
  const stored = store.get(ROAD_CCTV_KEY) as { cameras?: unknown; fetchedAt?: unknown } | null;
  return {
    cameras: Array.isArray(stored?.cameras) ? (stored.cameras as RoadCamera[]) : [],
    fetchedAt: typeof stored?.fetchedAt === 'number' ? stored.fetchedAt : 0,
  };
}

async function download(fetchImpl: Fetch, url: string, headers: Record<string, string> = {}): Promise<Buffer> {
  let response;
  try {
    response = await fetchImpl(url, {
      headers: { 'User-Agent': LIST_USER_AGENT, ...headers },
      signal: AbortSignal.timeout(REQUEST_TIMEOUT_MS),
    });
    if (!response.ok) {
      const refusal = itsRefusal(await response.text().catch(() => ''));
      throw new ListError(refusal ? REFUSALS[refusal] : `HTTP ${response.status}`);
    }
    return Buffer.from(await response.arrayBuffer());
  } catch (error) {
    if (error instanceof ListError) throw error;
    const failure = error as { cause?: { code?: unknown }; name?: string };
    throw new ListError(`request failed (${failure.cause?.code ?? failure.name ?? 'unknown'})`);
  }
}

async function readIts(fetchImpl: Fetch, key: string, type: 'expressway' | 'national'): Promise<ParsedCameras> {
  const bytes = await download(fetchImpl, itsListUrl(key, type, KOREA_BOUNDS));
  let body: unknown;
  try {
    body = JSON.parse(bytes.toString('utf8'));
  } catch {
    throw new ListError('answer is not JSON');
  }
  try {
    return parseItsCameras(body, type);
  } catch (error) {
    throw new ListError((error as Error).message);
  }
}

async function readUtic(fetchImpl: Fetch, key: string): Promise<ParsedCameras & { excluded?: number }> {
  const bytes = await download(fetchImpl, uticListUrl(key), { Referer: `${UTIC_ORIGIN}/guide/cctvOpenData.do` });
  try {
    const book = XLSX.read(bytes, { type: 'buffer' });
    return parseUticRows(XLSX.utils.sheet_to_json(book.Sheets[book.SheetNames[0] as string] as XLSX.WorkSheet, { defval: '' }));
  } catch {
    throw new ListError('answer is not the camera spreadsheet');
  }
}

export interface CollectCamerasOptions {
  readonly env?: Readonly<Record<string, string | undefined>>;
  readonly fetchImpl?: Fetch;
  readonly previous?: RoadCameraList | null;
  readonly log?: (line: string) => void;
  readonly now?: () => number;
}

export async function collectRoadCameras({
  env = process.env, fetchImpl = globalThis.fetch, previous, log = console.log, now = Date.now,
}: CollectCamerasOptions = {}): Promise<RoadCameraList> {
  const itsKey = String(env.ITS_API_KEY ?? '').trim();
  const uticKey = String(env.UTIC_API_KEY ?? '').trim();
  const lists: [RoadCameraFeed, string, string, () => Promise<ParsedCameras & { excluded?: number }>][] = [
    ['its-ex', 'ITS_API_KEY', itsKey, () => readIts(fetchImpl, itsKey, 'expressway')],
    ['its-its', 'ITS_API_KEY', itsKey, () => readIts(fetchImpl, itsKey, 'national')],
    ['utic', 'UTIC_API_KEY', uticKey, () => readUtic(fetchImpl, uticKey)],
  ];
  const results: Record<RoadCameraFeed, readonly RoadCamera[] | null> = { 'its-ex': null, 'its-its': null, utic: null };
  const feeds: Partial<Record<RoadCameraFeed, FeedReport>> = {};
  const fetchedAt = now();
  for (const [feed, keyName, key, read] of lists) {
    try {
      if (!key) throw new ListError(`${keyName} is not set`);
      const { cameras, ...counts } = await read();
      if (cameras.length === 0) throw new ListError('list has no cameras');
      results[feed] = cameras;
      feeds[feed] = { fetchedAt, count: cameras.length, ...counts };
      log(`  [road-cctv] ${feed}: ${cameras.length} cameras, ${counts.dropped} dropped${counts.excluded ? `, ${counts.excluded} ministry rows left to ITS` : ''}`);
    } catch (error) {
      log(`  [road-cctv] ${feed} failed: ${error instanceof ListError ? error.message : 'unexpected error'}`);
    }
  }
  if (Object.values(results).every((cameras) => cameras === null)) throw new Error('road-cctv: no camera list could be collected');
  const previousCameras = Array.isArray(previous?.cameras) ? previous.cameras : [];
  for (const [feed, cameras] of Object.entries(results) as [RoadCameraFeed, readonly RoadCamera[] | null][]) {
    if (cameras) continue;
    const kept = previousCameras.filter((camera) => roadCameraFeed(camera.id) === feed).length;
    if (kept > 0) feeds[feed] = { ...previous?.feeds?.[feed], count: kept } as FeedReport;
  }
  return { fetchedAt, cameras: mergeCameraFeeds(previousCameras, results), feeds };
}

/**
 * Collects and stores the list, one run at a time across processes. When nothing can be collected the stored list
 * is given another week and the error is thrown. `signal` abandons the run without storing anything.
 */
export async function refreshRoadCameras(
  store: Store,
  { signal, fetchImpl = globalThis.fetch, ...options }: CollectCamerasOptions & { signal?: AbortSignal } = {},
): Promise<RoadCameraList | 'busy'> {
  if (!store.setIfAbsent(LOCK_KEY, '1', LOCK_SECONDS)) return 'busy';
  try {
    const data = await collectRoadCameras({
      ...options,
      previous: store.get(ROAD_CCTV_KEY) as RoadCameraList | null,
      fetchImpl: signal
        ? (input, init) => fetchImpl(input, { ...init, signal: init?.signal ? AbortSignal.any([signal, init.signal]) : signal })
        : fetchImpl,
    });
    signal?.throwIfAborted();
    store.set(ROAD_CCTV_KEY, data, TTL_SECONDS);
    return data;
  } catch (error) {
    store.expire(ROAD_CCTV_KEY, TTL_SECONDS);
    throw error;
  } finally {
    store.delete(LOCK_KEY);
  }
}
