/**
 * The current HLS address of one stored road camera (design:
 * docs/superpowers/specs/2026-12-21-road-cctv-layer-design.md). ITS signs a new address per request; UTIC needs
 * the two steps its own player page takes.
 *
 * UTIC blocks addresses at 5 requests a second or 3 server errors in 10 seconds, so every request to it goes
 * through one queue spaced under 2 a second, nothing is retried here, and repeated server errors pause it.
 *
 * Both keys travel in the query string. No URL, upstream body or error message is ever logged or returned.
 */
import {
  extractStreamUrl, itsListUrl, itsRefusal, readItsRows, roadCameraProvider, uticInfoUrl, uticStreamPageUrl, UTIC_ORIGIN, type RoadCamera,
} from '../../shared/road-cctv.ts';
import { BROWSER_USER_AGENT } from '../identity.ts';

export type RoadStreamReason = '' | 'not_supported' | 'upstream_error' | 'key_missing' | 'key_rejected' | 'key_pending' | 'quota_exceeded';

export interface RoadStream {
  readonly streamUrl: string;
  readonly reason: RoadStreamReason;
}

export interface RoadStreamDeps {
  readonly env: Readonly<Record<string, string | undefined>>;
  readonly readCameras: () => Promise<readonly RoadCamera[]>;
  readonly fetchImpl?: (input: string, init?: RequestInit) => Promise<Response>;
  readonly now?: () => number;
  readonly sleep?: (ms: number) => Promise<void>;
  readonly log?: (line: string) => void;
}

/** Just over half a second, so no one-second window holds three UTIC requests. */
const UTIC_SPACING_MS = 550;
const UTIC_ERROR_WINDOW_MS = 10_000;
const UTIC_PAUSE_MS = 30_000;
const REQUEST_TIMEOUT_MS = 15_000;
/** Half the width of the ITS query box, in degrees (about 1 km). */
const ITS_BOX_DEGREES = 0.01;
/** How long an answer is reused. A failure is kept only long enough to absorb a double click. */
const REUSE_MS: Readonly<Record<RoadStreamReason, number>> = {
  '': 30_000, not_supported: 600_000, upstream_error: 5_000, key_missing: 0, key_rejected: 30_000, key_pending: 600_000, quota_exceeded: 600_000,
};

/** A failure whose text is safe to log: a reason plus a status or socket code. */
class LookupFailure extends Error {
  readonly reason: RoadStreamReason;
  constructor(reason: RoadStreamReason, detail: string) {
    super(detail);
    this.reason = reason;
  }
}

/** Returns a lookup that answers null for an id that is not in the stored list. */
export function createRoadStreamLookup(deps: RoadStreamDeps): (cameraId: string) => Promise<RoadStream | null> {
  const fetchImpl = deps.fetchImpl ?? ((input: string, init?: RequestInit) => globalThis.fetch(input, init));
  const now = deps.now ?? Date.now;
  const sleep = deps.sleep ?? ((ms: number) => new Promise<void>((resolve) => { setTimeout(resolve, ms); }));
  const log = deps.log ?? ((line: string) => console.warn(line));
  const inflight = new Map<string, Promise<RoadStream>>();
  const reused = new Map<string, { readonly value: RoadStream; readonly until: number }>();
  let uticQueue: Promise<unknown> = Promise.resolve();
  let uticNextAt = 0;
  let uticErrorAt = Number.NEGATIVE_INFINITY;
  let uticPausedUntil = 0;

  async function request(url: string, init: RequestInit = {}): Promise<Response> {
    try {
      return await fetchImpl(url, {
        ...init,
        headers: { 'User-Agent': BROWSER_USER_AGENT, ...init.headers },
        signal: AbortSignal.timeout(REQUEST_TIMEOUT_MS),
      });
    } catch (error) {
      const cause = (error as { cause?: { code?: unknown } }).cause?.code;
      throw new LookupFailure('upstream_error', typeof cause === 'string' ? cause : (error as Error).name);
    }
  }

  /** One UTIC request in its turn. */
  function requestUtic(url: string): Promise<Response> {
    const turn = uticQueue.then(async () => {
      if (now() < uticPausedUntil) throw new LookupFailure('upstream_error', 'UTIC paused after server errors');
      const wait = uticNextAt - now();
      if (wait > 0) await sleep(wait);
      uticNextAt = now() + UTIC_SPACING_MS;
      const response = await request(url, { headers: { Referer: `${UTIC_ORIGIN}/guide/cctvOpenData.do` } });
      if (response.status >= 500) {
        if (now() - uticErrorAt < UTIC_ERROR_WINDOW_MS) uticPausedUntil = now() + UTIC_PAUSE_MS;
        uticErrorAt = now();
      }
      return response;
    });
    uticQueue = turn.catch(() => {});
    return turn;
  }

  function checkStatus(response: Response): void {
    if (response.ok) return;
    const rejected = response.status === 400 || response.status === 401 || response.status === 403;
    throw new LookupFailure(rejected ? 'key_rejected' : 'upstream_error', `HTTP ${response.status}`);
  }

  /** ITS answers with an address that redirects to the manifest; the player needs the manifest's own address. */
  async function followToManifest(address: string): Promise<string> {
    const start = URL.canParse(address) ? new URL(address) : null;
    if (start?.protocol !== 'https:') throw new LookupFailure('upstream_error', 'ITS address is not https');
    if (start.pathname.endsWith('.m3u8')) return start.href;
    const response = await request(start.href, { redirect: 'manual' });
    await response.body?.cancel();
    const location = response.headers.get('location');
    if (response.status < 300 || response.status >= 400 || !location) {
      throw new LookupFailure('upstream_error', `stream address answered HTTP ${response.status}`);
    }
    const target = new URL(location, start);
    if (target.protocol !== 'https:' || !target.pathname.endsWith('.m3u8')) {
      throw new LookupFailure('upstream_error', 'stream address did not lead to an https manifest');
    }
    return target.href;
  }

  async function lookUpIts(camera: RoadCamera): Promise<string> {
    const key = deps.env.ITS_API_KEY?.trim();
    if (!key) throw new LookupFailure('key_missing', 'ITS_API_KEY is not set');
    const type = camera.type === 'expressway' ? 'expressway' : 'national';
    const round = (value: number) => Number(value.toFixed(5));
    const response = await request(itsListUrl(key, type, {
      minX: round(camera.lon - ITS_BOX_DEGREES), maxX: round(camera.lon + ITS_BOX_DEGREES),
      minY: round(camera.lat - ITS_BOX_DEGREES), maxY: round(camera.lat + ITS_BOX_DEGREES),
    }));
    const refusal = response.ok ? null : itsRefusal(await response.clone().text().catch(() => ''));
    if (refusal) throw new LookupFailure(refusal, `HTTP ${response.status}`);
    checkStatus(response);
    let row;
    try {
      row = readItsRows(await response.json(), type).rows.find((entry) => entry.camera.id === camera.id);
    } catch {
      throw new LookupFailure('upstream_error', 'ITS answer is not a camera list');
    }
    if (!row) throw new LookupFailure('upstream_error', 'camera is not in the ITS answer');
    return followToManifest(row.url);
  }

  async function lookUpUtic(camera: RoadCamera): Promise<string> {
    const key = deps.env.UTIC_API_KEY?.trim();
    if (!key) throw new LookupFailure('key_missing', 'UTIC_API_KEY is not set');
    const cctvId = camera.id.slice('utic-'.length);
    const infoResponse = await requestUtic(uticInfoUrl(cctvId));
    checkStatus(infoResponse);
    const info: unknown = await infoResponse.json().catch(() => null);
    if (typeof info !== 'object' || info === null || !('CCTVNAME' in info)) {
      throw new LookupFailure('upstream_error', 'UTIC has no record of the camera');
    }
    const pageResponse = await requestUtic(uticStreamPageUrl(key, cctvId, info as Record<string, unknown>));
    checkStatus(pageResponse);
    const page = await pageResponse.text();
    const url = extractStreamUrl(page);
    if (url) return url;
    // Only the player page itself can say an agency offers no HLS.
    if (!page.includes('StreamCctv(')) throw new LookupFailure('upstream_error', 'UTIC answered without a player');
    throw new LookupFailure('not_supported', 'no https manifest');
  }

  /** An address must never carry a key or credentials back to the browser. */
  function safeAddress(url: string): string {
    const parsed = new URL(url);
    const leaks = [deps.env.ITS_API_KEY, deps.env.UTIC_API_KEY].some((value) => {
      const key = value?.trim();
      return Boolean(key) && (url.includes(key!) || url.includes(encodeURIComponent(key!)));
    });
    if (leaks || parsed.username || parsed.password) throw new LookupFailure('upstream_error', 'address carries a credential');
    return url;
  }

  async function lookUp(camera: RoadCamera): Promise<RoadStream> {
    try {
      const url = roadCameraProvider(camera.id) === 'its' ? await lookUpIts(camera) : await lookUpUtic(camera);
      return { streamUrl: safeAddress(url), reason: '' };
    } catch (error) {
      const failure = error instanceof LookupFailure ? error : new LookupFailure('upstream_error', 'unexpected error');
      if (failure.reason !== 'not_supported') log(`[road-camera-stream] ${camera.id}: ${failure.reason} (${failure.message})`);
      return { streamUrl: '', reason: failure.reason };
    }
  }

  return async (cameraId) => {
    const camera = (await deps.readCameras()).find((entry) => entry.id === cameraId);
    if (!camera) return null;
    const known = reused.get(cameraId);
    if (known && now() < known.until) return known.value;
    const running = inflight.get(cameraId);
    if (running) return running;
    const started = lookUp(camera).then((value) => {
      reused.set(cameraId, { value, until: now() + REUSE_MS[value.reason] });
      return value;
    }).finally(() => inflight.delete(cameraId));
    inflight.set(cameraId, started);
    return started;
  };
}
