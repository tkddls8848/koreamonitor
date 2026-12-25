/**
 * Road CCTV: the camera shape and every rule about the two agencies' data, shared by the daily collector
 * (server/sources/camera-list.ts), the stream lookup (server/sources/camera-stream.ts)
 * and the map. Pure and import-free. Design: docs/superpowers/specs/2026-12-21-road-cctv-layer-design.md.
 *
 * Nothing here keeps a stream address, a key, a camera password or a camera IP: a RoadCamera is all that is stored.
 */

export type RoadCameraType = 'expressway' | 'national' | 'urban' | 'river';

export interface RoadCamera {
  readonly id: string;
  readonly name: string;
  readonly agency: string;
  readonly type: RoadCameraType;
  readonly lat: number;
  readonly lon: number;
}

export type RoadCameraProvider = 'its' | 'utic';

/** One upstream list request: ITS has one per road type, UTIC one spreadsheet. */
export type RoadCameraFeed = 'its-ex' | 'its-its' | 'utic';

export const ROAD_CCTV_KEY = 'road:cctv:v1';

export const ITS_AGENCY = '국가교통정보센터';

export const KOREA_BOUNDS = { minX: 124, maxX: 132, minY: 33, maxY: 39 } as const;

export interface BoundingBox {
  readonly minX: number;
  readonly maxX: number;
  readonly minY: number;
  readonly maxY: number;
}

export interface ParsedCameras {
  readonly cameras: RoadCamera[];
  /** Rows left out for a bad name, id or coordinate, or repeating another. */
  readonly dropped: number;
}

export function roadCameraProvider(id: string): RoadCameraProvider {
  return id.startsWith('its-') ? 'its' : 'utic';
}

export function isKoreaCoordinate(lat: number, lon: number): boolean {
  return Number.isFinite(lat) && Number.isFinite(lon)
    && lon >= KOREA_BOUNDS.minX && lon <= KOREA_BOUNDS.maxX && lat >= KOREA_BOUNDS.minY && lat <= KOREA_BOUNDS.maxY;
}

const cleanText = (value: unknown): string =>
  typeof value === 'string' ? value.replace(/[\u0000-\u001f\u007f]/g, ' ').replace(/\s+/g, ' ').trim().slice(0, 200) : '';

const isRecord = (value: unknown): value is Record<string, unknown> =>
  typeof value === 'object' && value !== null && !Array.isArray(value);

const toNumber = (value: unknown): number =>
  typeof value === 'number' ? value : typeof value === 'string' && value.trim() !== '' ? Number(value) : Number.NaN;

/** 64-bit FNV-1a; ITS publishes no camera id, so one is made from what identifies the camera. */
function fnv1a64(text: string): string {
  let hash = 0xcbf29ce484222325n;
  for (const byte of new TextEncoder().encode(text)) {
    hash = BigInt.asUintN(64, (hash ^ BigInt(byte)) * 0x100000001b3n);
  }
  return hash.toString(16).padStart(16, '0');
}

export function itsCameraId(type: 'expressway' | 'national', name: string, lon: number, lat: number): string {
  const road = type === 'expressway' ? 'ex' : 'its';
  return `its-${road}-${fnv1a64(`${name}|${lon.toFixed(5)}|${lat.toFixed(5)}`)}`;
}

export interface ItsRow {
  readonly camera: RoadCamera;
  readonly url: string;
}

/** The ITS rows with their (signed, short-lived) addresses. Only the lookup reads `url`; it is never stored. */
export function readItsRows(body: unknown, type: 'expressway' | 'national'): { rows: ItsRow[]; dropped: number } {
  const response = isRecord(body) ? body.response : undefined;
  // One match comes as a bare object instead of a list, and none may come without `data` at all.
  const data = !isRecord(response) ? null
    : Array.isArray(response.data) ? response.data
      : isRecord(response.data) ? [response.data]
        : toNumber(response.datacount) === 0 ? [] : null;
  if (!data) throw new Error('ITS response is not a camera list');
  const rows: ItsRow[] = [];
  const seen = new Set<string>();
  let dropped = 0;
  for (const raw of data) {
    const row = isRecord(raw) ? raw : {};
    const name = cleanText(row.cctvname);
    const lon = toNumber(row.coordx);
    const lat = toNumber(row.coordy);
    const id = name && isKoreaCoordinate(lat, lon) ? itsCameraId(type, name, lon, lat) : '';
    if (!id || seen.has(id)) {
      dropped += 1;
      continue;
    }
    seen.add(id);
    rows.push({
      camera: { id, name, agency: ITS_AGENCY, type, lat, lon },
      url: typeof row.cctvurl === 'string' ? row.cctvurl : '',
    });
  }
  return { rows, dropped };
}

export function parseItsCameras(body: unknown, type: 'expressway' | 'national'): ParsedCameras {
  const { rows, dropped } = readItsRows(body, type);
  return { cameras: rows.map((row) => row.camera), dropped };
}

/** E90/E91 are the ministry's expressways and national roads, which ITS serves; E60–E63 are river offices. */
const UTIC_ID = /^[LE]\d{3,}$/;
const MINISTRY_ID = /^E9[01]/;
const RIVER_ID = /^E6[0-3]/;

export function parseUticRows(rows: readonly unknown[]): ParsedCameras & { readonly excluded: number } {
  const first = rows[0];
  if (!isRecord(first) || !['CCTVID', 'CCTVNAME', 'XCOORD', 'YCOORD'].every((column) => column in first)) {
    throw new Error('UTIC sheet is not the camera list');
  }
  const cameras: RoadCamera[] = [];
  const seen = new Set<string>();
  let dropped = 0;
  let excluded = 0;
  for (const raw of rows) {
    const row = isRecord(raw) ? raw : {};
    const cctvId = cleanText(row.CCTVID);
    if (MINISTRY_ID.test(cctvId)) {
      excluded += 1;
      continue;
    }
    const name = cleanText(row.CCTVNAME);
    const lon = toNumber(row.XCOORD);
    const lat = toNumber(row.YCOORD);
    if (!UTIC_ID.test(cctvId) || !name || !isKoreaCoordinate(lat, lon) || seen.has(cctvId)) {
      dropped += 1;
      continue;
    }
    seen.add(cctvId);
    cameras.push({
      id: `utic-${cctvId}`, name, agency: cleanText(row.CENTERNAME), type: RIVER_ID.test(cctvId) ? 'river' : 'urban', lat, lon,
    });
  }
  return { cameras, dropped, excluded };
}

export function roadCameraFeed(id: string): RoadCameraFeed {
  return id.startsWith('its-ex-') ? 'its-ex' : id.startsWith('its-its-') ? 'its-its' : 'utic';
}

/** A feed that failed (null) keeps the cameras it published last time; the others are replaced. */
export function mergeCameraFeeds(
  previous: readonly RoadCamera[],
  results: Readonly<Record<RoadCameraFeed, readonly RoadCamera[] | null>>,
): RoadCamera[] {
  return (['its-ex', 'its-its', 'utic'] as const).flatMap(
    (feed) => results[feed] ?? previous.filter((camera) => roadCameraFeed(camera.id) === feed),
  );
}

export type ItsRefusal = 'quota_exceeded' | 'key_pending';

/**
 * ITS answers both a used-up monthly allowance and a key that is waiting for approval with HTTP 401, the status a
 * bad key also gets; only the body tells them apart:
 * {"header":{"resultCode":4001,"resultMsg":"월간 API 호출 한도를 초과하였습니다. …"}} (eventInfo, 2026-12-25) and
 * {"header":{"resultCode":4005,"resultMsg":"인증키가 승인되지 않은 상태입니다. …"}} (2026-12-26).
 */
export function itsRefusal(body: string): ItsRefusal | null {
  try {
    const header = (JSON.parse(body) as { header?: { resultCode?: unknown; resultMsg?: unknown } } | null)?.header;
    const code = Number(header?.resultCode);
    if (code === 4001 && String(header?.resultMsg).includes('한도')) return 'quota_exceeded';
    return code === 4005 && String(header?.resultMsg).includes('승인') ? 'key_pending' : null;
  } catch {
    return null;
  }
}

export function itsListUrl(key: string, type: 'expressway' | 'national', box: BoundingBox): string {
  const params = new URLSearchParams({
    apiKey: key, type: type === 'expressway' ? 'ex' : 'its', cctvType: '4',
    minX: String(box.minX), maxX: String(box.maxX), minY: String(box.minY), maxY: String(box.maxY), getType: 'json',
  });
  return `https://openapi.its.go.kr:9443/cctvInfo?${params}`;
}

export const UTIC_ORIGIN = 'https://www.utic.go.kr';

export function uticListUrl(key: string): string {
  return `${UTIC_ORIGIN}/excel/download/OpenDataCCTV?key=${encodeURIComponent(key)}`;
}

export function uticInfoUrl(cctvId: string): string {
  return `${UTIC_ORIGIN}/map/getCctvInfoById.do?cctvId=${encodeURIComponent(cctvId)}`;
}

/** Cameras whose player kind UTIC's own script fixes by id prefix instead of the KIND field. */
const UTIC_KIND_BY_PREFIX: Readonly<Record<string, string>> = { L01: 'Seoul', L02: 'N', L03: 'O', L04: 'P', L08: 'd' };

/**
 * The player page request, as https://www.utic.go.kr/js/openDataCctvStream.js builds it: the name is encoded twice.
 * A field the info response lacks is sent as the text "null"/"undefined", as that script sends it.
 */
export function uticStreamPageUrl(key: string, cctvId: string, info: Readonly<Record<string, unknown>>): string {
  const field = (value: unknown) => encodeURIComponent(String(value));
  const kind = UTIC_KIND_BY_PREFIX[cctvId.slice(0, 3)] ?? info.KIND;
  return `${UTIC_ORIGIN}/jsp/map/openDataCctvStream.jsp?key=${field(key)}&cctvid=${field(cctvId)}`
    + `&cctvName=${encodeURIComponent(field(info.CCTVNAME))}&kind=${field(kind)}&cctvip=${field(info.CCTVIP)}`
    + `&cctvch=${field(info.CH)}&id=${field(info.ID)}&cctvpasswd=${field(info.PASSWD)}&cctvport=${field(info.PORT)}`;
}

/**
 * The https HLS address in a player page, or null. Every page carries a commented-out plain-http placeholder
 * address, so comments are removed and only https is read.
 */
export function extractStreamUrl(html: string): string | null {
  const live = html.replace(/<!--[\s\S]*?-->/g, ' ');
  return live.match(/https:\/\/[^\s"'<>\\]+?\.m3u8(?:\?[^\s"'<>\\]*)?(?=["'\s<>\\]|$)/)?.[0] ?? null;
}
