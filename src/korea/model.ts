/**
 * KoreaMonitor screen logic with no DOM, no map and no network: what to show, how to word it, and how a refreshed
 * list keeps what the viewer picked. Every clock is KST whatever the browser's zone, as the agencies' are.
 */
import type { KoreaIncident, KoreaSourceStatus } from '@/generated/client/koreamonitor/korea/v1/service_client';

export type Kind = '교통사고' | '고장' | '통제' | '공사' | '기상' | '지진' | '대기' | '재난';

/** Filter order; 공사 has its own switch and is hidden unless that is on. */
export const FILTER_KINDS: readonly Kind[] = ['교통사고', '고장', '통제', '기상', '지진', '대기', '재난'];
export const ALL_KINDS: readonly Kind[] = [...FILTER_KINDS, '공사'];

export interface ViewFilter {
  /** Kinds shown; empty means all of them. */
  readonly kinds: ReadonlySet<Kind>;
  readonly showConstruction: boolean;
}

const KIND_SET: ReadonlySet<string> = new Set(ALL_KINDS);

export const isKind = (value: string): value is Kind => KIND_SET.has(value);

export const hasPoint = (entry: KoreaIncident): boolean => entry.hasCoordinates;

export function isShown(entry: KoreaIncident, filter: ViewFilter): boolean {
  if (entry.construction && !filter.showConstruction) return false;
  if (filter.kinds.size === 0) return true;
  return isKind(entry.kind) && filter.kinds.has(entry.kind);
}

/** The list and the map always show exactly this. */
export function visibleIncidents(list: readonly KoreaIncident[], filter: ViewFilter): KoreaIncident[] {
  return list.filter((entry) => isShown(entry, filter));
}

export type KindCounts = Readonly<Record<Kind, number>>;

/** Per kind, among what the 공사 switch lets through; 공사 itself is always counted so the switch can say how many. */
export function kindCounts(list: readonly KoreaIncident[], showConstruction: boolean): { counts: KindCounts; total: number; construction: number } {
  const counts = Object.fromEntries(ALL_KINDS.map((kind) => [kind, 0])) as Record<Kind, number>;
  let total = 0;
  let construction = 0;
  for (const entry of list) {
    if (!isKind(entry.kind)) continue;
    counts[entry.kind] += 1;
    if (entry.construction) construction += 1;
    if (!entry.construction || showConstruction) total += 1;
  }
  return { counts, total, construction };
}

/* ------------------------------------------------------------------------------------------------------------ */
/* Time                                                                                                         */
/* ------------------------------------------------------------------------------------------------------------ */

const KST_MS = 9 * 60 * 60 * 1000;
const pad = (value: number): string => String(value).padStart(2, '0');

interface KstParts { year: number; month: number; day: number; hour: number; minute: number }

export function kstParts(epoch: number): KstParts {
  const date = new Date(epoch + KST_MS);
  return { year: date.getUTCFullYear(), month: date.getUTCMonth() + 1, day: date.getUTCDate(), hour: date.getUTCHours(), minute: date.getUTCMinutes() };
}

/** `12.24` and, from another year, `2025.12.24`. */
export function formatKstDate(epoch: number, now: number): string {
  const part = kstParts(epoch);
  const md = `${pad(part.month)}.${pad(part.day)}`;
  return part.year === kstParts(now).year ? md : `${part.year}.${md}`;
}

export function formatKstClock(epoch: number): string {
  const part = kstParts(epoch);
  return `${pad(part.hour)}:${pad(part.minute)}`;
}

/** `12.24 05:50`. */
export function formatKstDateTime(epoch: number, now: number): string {
  return `${formatKstDate(epoch, now)} ${formatKstClock(epoch)}`;
}

/** `방금`, `5분 전`, `3시간 전`, `2일 전`. */
export function relativeText(epoch: number, now: number): string {
  const minutes = Math.floor((now - epoch) / 60_000);
  if (minutes < 1) return '방금';
  if (minutes < 60) return `${minutes}분 전`;
  const hours = Math.floor(minutes / 60);
  if (hours < 24) return `${hours}시간 전`;
  return `${Math.floor(hours / 24)}일 전`;
}

/**
 * The right edge of a list row. An incident whose agency gave only a date shows that date, never an invented
 * "hours ago"; a warning, which has no start, shows when it was reported.
 */
export function elapsedText(entry: KoreaIncident, now: number): string {
  if (entry.startedAt > 0) {
    if (entry.dateOnly) return `${formatKstDate(entry.startedAt, now)} 시작`;
    return relativeText(entry.startedAt, now);
  }
  if (entry.updatedAt > 0) return `발표 ${relativeText(entry.updatedAt, now)}`;
  return '';
}

/** The 발생 line of the detail. */
export function startedText(entry: KoreaIncident, now: number): string {
  if (entry.startedAt > 0) {
    if (entry.dateOnly) return `${formatKstDate(entry.startedAt, now)} (시각 미상)`;
    return `${formatKstDateTime(entry.startedAt, now)} (${relativeText(entry.startedAt, now)})`;
  }
  if (entry.updatedAt > 0) return `${formatKstDateTime(entry.updatedAt, now)} 발표 (${relativeText(entry.updatedAt, now)})`;
  return '알 수 없음';
}

export function endText(entry: KoreaIncident, now: number): string {
  if (entry.expectedEndAt <= 0) return '';
  const sameDay = formatKstDate(entry.expectedEndAt, now) === formatKstDate(now, now);
  return `${sameDay ? formatKstClock(entry.expectedEndAt) : formatKstDateTime(entry.expectedEndAt, now)} 예정`;
}

/** A camera's name for a button: the agency's `[광주대구선] 동례교` without the road in brackets. The full name stays in the title. */
export function shortCameraName(name: string): string {
  const short = name.replace(/^\s*\[[^\]]*\]\s*/, '').trim();
  return short || name;
}

export function distanceText(meters: number): string {
  if (meters < 1000) return `${Math.max(10, Math.round(meters / 10) * 10)} m`;
  return `${(meters / 1000).toFixed(1)} km`;
}

/* ------------------------------------------------------------------------------------------------------------ */
/* Words for one incident                                                                                       */
/* ------------------------------------------------------------------------------------------------------------ */

/** The row heading. An earthquake's magnitude has its own tag, so it is taken off the title. */
export function headline(entry: KoreaIncident): string {
  if (entry.kind === '지진') return entry.title.replace(/\s*규모\s*[\d.]+\s*$/, '').trim() || entry.title;
  return entry.title || entry.kind;
}

/** The short tag after the heading: 경보, 주의보, 규모 3.6, 조기 추정. Empty when there is none. */
export function severityTag(entry: KoreaIncident): string {
  if (entry.kind === '지진') return entry.magnitude > 0 ? `규모 ${entry.magnitude}` : '';
  return entry.level;
}

/** The text of the second row: plain reading when the agency's text needed one, else the agency's text. */
export function bodyText(entry: KoreaIncident): string {
  return entry.summary || entry.text;
}

/** The third row, left: where, in the agency's own area names or the road's direction. */
export function placeText(entry: KoreaIncident): string {
  if (entry.areaNames.length > 0) return entry.areaNames.join(', ');
  if (entry.direction) return entry.direction;
  return '';
}

/** Sources to chip, one per agency even when one agency reported the incident twice. */
export function sourceIds(entry: KoreaIncident): string[] {
  return [...new Set(entry.sources.map((source) => source.source))];
}

export const SOURCE_LABELS: Readonly<Record<string, string>> = {
  its: '국토부 ITS',
  utic: '경찰청 UTIC',
  'kma-earthquake': '기상청',
  'kma-warning': '기상청',
  airkorea: '에어코리아',
  safetydata: '행정안전부',
};

export const sourceLabel = (id: string): string => SOURCE_LABELS[id] ?? id;

/** Chips: two kinds of KMA report would otherwise read as two chips of the same name. */
export function sourceChips(entry: KoreaIncident): string[] {
  return [...new Set(sourceIds(entry).map(sourceLabel))];
}

/** Why no camera can be offered, for an incident that has no point to measure from. */
export function noCameraReason(entry: KoreaIncident): string {
  if (entry.hasCoordinates) return '';
  if (entry.provinces.length > 0) return '시도 단위 특보라 가까운 카메라를 고를 수 없습니다.';
  return '위치를 알 수 없어 가까운 카메라를 고를 수 없습니다.';
}

/* ------------------------------------------------------------------------------------------------------------ */
/* Sources                                                                                                      */
/* ------------------------------------------------------------------------------------------------------------ */

export type SourceTone = 'ok' | 'quiet' | 'problem';

export interface SourceView {
  readonly id: string;
  readonly label: string;
  readonly tone: SourceTone;
  /** One plain phrase: 정상, 지금 없음, 못 받음, 키 설정 전. */
  readonly state: string;
  /** What more to say: the last success, how many. */
  readonly note: string;
}

/** When a source last answered, with the date when that was not today. */
export function lastSuccessText(source: KoreaSourceStatus, now: number): string {
  if (source.lastSuccessAt <= 0) return '아직 받은 적 없음';
  const date = formatKstDate(source.lastSuccessAt, now);
  return `마지막 성공 ${date === formatKstDate(now, now) ? '' : `${date} `}${formatKstClock(source.lastSuccessAt)}`;
}

/** Why a source is not arriving, where the screen can say it in words; '' otherwise. */
export function problemCause(source: KoreaSourceStatus): string {
  if (source.detail === 'quota_exceeded') return '이번 달 호출 한도를 다 써서 받지 못하고 있습니다';
  return source.detail === 'key_pending' ? '인증키 승인을 기다리고 있어 받지 못하고 있습니다' : '';
}

export function describeSource(source: KoreaSourceStatus, now: number): SourceView {
  const base = { id: source.id, label: source.label };
  const cause = problemCause(source);
  const last = `${cause ? `${cause}. ` : ''}${lastSuccessText(source, now)}`;
  switch (source.status) {
    case 'ok': return { ...base, tone: 'ok', state: '정상', note: `${source.incidentCount}건` };
    case 'empty': return { ...base, tone: 'ok', state: '지금 없음', note: '정상 수신, 해당 사건 0건' };
    case 'stale': return { ...base, tone: 'problem', state: '못 받음', note: `${last}, 그때 값을 보여 줌` };
    case 'failed': return { ...base, tone: 'problem', state: '못 받음', note: last };
    case 'key_missing': return { ...base, tone: 'quiet', state: '키 설정 전', note: '' };
    default: return { ...base, tone: 'problem', state: '알 수 없음', note: '' };
  }
}

export function describeSources(sources: readonly KoreaSourceStatus[], now: number): SourceView[] {
  return sources.map((source) => describeSource(source, now));
}

/**
 * Sources whose data did not arrive. A source with no key is quiet, and so is one that is only a slot
 * (긴급재난문자) whatever it answers.
 */
export function problemSources(sources: readonly KoreaSourceStatus[]): KoreaSourceStatus[] {
  return sources.filter((source) => !source.optional && (source.status === 'stale' || source.status === 'failed'));
}

/** Names of the sources that did arrive, for the "nothing now" message. */
export function workingSourceLabels(sources: readonly KoreaSourceStatus[]): string[] {
  return sources.filter((source) => source.status === 'ok' || source.status === 'empty').map((source) => source.label);
}

/* ------------------------------------------------------------------------------------------------------------ */
/* Provinces                                                                                                    */
/* ------------------------------------------------------------------------------------------------------------ */

export type AlertLevel = '경보' | '주의보';

export interface ProvinceAlert {
  readonly code: string;
  /** The highest level among the alerts in force there. */
  readonly level: AlertLevel;
  readonly count: number;
}

/** Province-wide alerts only (warnings, air alerts): the highest level paints the province, the count goes on its badge. */
export function provinceAlerts(list: readonly KoreaIncident[]): Map<string, ProvinceAlert> {
  const result = new Map<string, ProvinceAlert>();
  for (const entry of list) {
    if (entry.hasCoordinates || (entry.level !== '경보' && entry.level !== '주의보')) continue;
    for (const code of entry.provinces) {
      const previous = result.get(code);
      const level: AlertLevel = previous?.level === '경보' || entry.level === '경보' ? '경보' : '주의보';
      result.set(code, { code, level, count: (previous?.count ?? 0) + 1 });
    }
  }
  return result;
}

/* ------------------------------------------------------------------------------------------------------------ */
/* Selection across refreshes                                                                                   */
/* ------------------------------------------------------------------------------------------------------------ */

export interface Selection {
  readonly incident: KoreaIncident;
  /** True when a refresh no longer lists it: its text stays until the viewer closes it. */
  readonly ended: boolean;
}

/** The selection after a refresh: the fresh copy when still listed, else the last copy marked ended. */
export function reconcileSelection(previous: Selection | null, list: readonly KoreaIncident[]): Selection | null {
  if (!previous) return null;
  const fresh = list.find((entry) => entry.id === previous.incident.id);
  return fresh ? { incident: fresh, ended: false } : { incident: previous.incident, ended: true };
}

/** Equal when nothing a row or the detail shows changed, so a refresh can leave the element alone. */
export function incidentSignature(entry: KoreaIncident): string {
  return JSON.stringify(entry);
}
