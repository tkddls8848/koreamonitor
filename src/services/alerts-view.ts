// Korean labels and small view helpers for the alert list panel.
import type { Alert, AlertSource } from '@/services/alerts';

export const ALERT_STATUS_ORDER = ['confirmed', 'likely', 'single', 'party-only', 'contradicted', 'expired'] as const;
export type AlertStatusKey = typeof ALERT_STATUS_ORDER[number];

export const ALERT_STATUS_LABEL: Record<AlertStatusKey, string> = {
  confirmed: '확인',
  likely: '유력',
  single: '단독',
  'party-only': '당사자 주장',
  contradicted: '반박됨',
  expired: '미확인',
};

// Shape as well as colour: filled, half, dotted, dotted with another colour, cross, grey dotted.
export const ALERT_STATUS_MARK: Record<AlertStatusKey, string> = {
  confirmed: '●', likely: '◐', single: '○', 'party-only': '◌', contradicted: '✕', expired: '◌',
};

/** The states shown before the user asks for the rest. */
export const ALERT_DEFAULT_STATUSES: readonly AlertStatusKey[] = ['confirmed', 'likely', 'single', 'party-only'];

export const ALERT_KIND_LABEL: Record<string, string> = {
  strike: '타격', clash: '교전', maritime: '해상 사건', outage: '통신 장애', policy: '정책·제재',
};

/** Kind filter chips: a chip may cover more than one kind. */
export const ALERT_KIND_FILTERS: ReadonlyArray<{ id: string; label: string; kinds: readonly string[] }> = [
  { id: 'all', label: '전체', kinds: [] },
  { id: 'conflict', label: '분쟁·타격', kinds: ['strike', 'clash'] },
  { id: 'maritime', label: '해상', kinds: ['maritime'] },
  { id: 'outage', label: '통신장애', kinds: ['outage'] },
  { id: 'policy', label: '정책·제재', kinds: ['policy'] },
];

export const ALERT_CLASS_LABEL: Record<string, string> = {
  official: '공식 1차', wire: '통신사', major: '주요 매체', regional: '지역 매체', party: '당사자·국영', unknown: '계열 미확인',
};

export const ALERT_STANCE_LABEL: Record<string, string> = { supports: '지지', contradicts: '반박', neutral: '중립' };

export function isAlertStatus(value: string): value is AlertStatusKey {
  return (ALERT_STATUS_ORDER as readonly string[]).includes(value);
}

const kstTime = new Intl.DateTimeFormat('ko-KR', {
  timeZone: 'Asia/Seoul', month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit', hour12: false,
});

/** "12. 19. 21:05" style KST stamp, or an empty string for an unknown time. */
export function alertClock(at: number): string {
  return Number.isFinite(at) && at > 0 ? `${kstTime.format(new Date(at))} KST` : '';
}

/** "3분 전", "2시간 전", "4일 전". */
export function alertAgo(at: number, now: number): string {
  if (!Number.isFinite(at) || at <= 0) return '';
  const minutes = Math.max(0, Math.round((now - at) / 60_000));
  if (minutes < 1) return '방금';
  if (minutes < 60) return `${minutes}분 전`;
  const hours = Math.floor(minutes / 60);
  return hours < 48 ? `${hours}시간 전` : `${Math.floor(hours / 24)}일 전`;
}

/** Only http(s) links without credentials are offered as links. */
export function safeAlertUrl(value: string): string {
  try {
    const url = new URL(value);
    return ['https:', 'http:'].includes(url.protocol) && !url.username && !url.password ? url.href : '';
  } catch {
    return '';
  }
}

export function alertSourceLabel(source: AlertSource): string {
  return source.label || ALERT_CLASS_LABEL[source.sourceClass] || '출처';
}

export interface AlertFilter {
  statuses: ReadonlySet<string>;
  kindFilter: string;
  /** Only alerts pinned at this place (a cluster the user opened). */
  placeKey?: string;
}

/** Filter by state and kind, newest update first. State is shown by the chips, not by the order. */
export function filterAlerts(alerts: readonly Alert[], filter: AlertFilter): Alert[] {
  const kinds = ALERT_KIND_FILTERS.find((entry) => entry.id === filter.kindFilter)?.kinds ?? [];
  return alerts
    .filter((alert) => filter.statuses.has(alert.status) && (!kinds.length || kinds.includes(alert.kind))
      && (!filter.placeKey || (isMappable(alert) && alertPinKey(alert) === filter.placeKey)))
    .sort((a, b) => b.lastSeenAt - a.lastSeenAt || a.id.localeCompare(b.id, 'en'));
}

/** "신호 4회 · 처음 12. 19. 03:10 KST · 마지막 12. 19. 21:05 KST", or empty for a single signal. */
export function alertSignalSummary(alert: Pick<Alert, 'signalCount' | 'firstSeenAt' | 'lastSeenAt'>): string {
  if (!(alert.signalCount >= 2)) return '';
  return [`신호 ${alert.signalCount}회`, alertClock(alert.firstSeenAt) && `처음 ${alertClock(alert.firstSeenAt)}`,
    alertClock(alert.lastSeenAt) && `마지막 ${alertClock(alert.lastSeenAt)}`].filter(Boolean).join(' · ');
}

export const ALERT_PRECISION_LABEL: Record<string, string> = {
  point: '정확한 위치', city: '도시 단위', region: '지역 단위', country: '국가 단위 · 대략', none: '위치 없음',
};

/** A pin needs a located alert; precision "none" and the 0,0 placeholder stay in the list only. */
export function isMappable(alert: Pick<Alert, 'place'>): boolean {
  const place = alert.place;
  return !!place && place.precision !== 'none' && Number.isFinite(place.lat) && Number.isFinite(place.lon)
    && Math.abs(place.lat) <= 90 && Math.abs(place.lon) <= 180 && !(place.lat === 0 && place.lon === 0);
}

/** "하르키우 · 도시 단위", "독일 · 국가 단위 · 대략", "위치 없음". */
export function alertPlaceLine(alert: Pick<Alert, 'place'>): string {
  const precision = alert.place?.precision ?? 'none';
  const label = ALERT_PRECISION_LABEL[precision] ?? ALERT_PRECISION_LABEL.none!;
  return precision === 'none' || !alert.place?.name ? label : `${alert.place.name} · ${label}`;
}

/** Dashed boundary radius in px: country and region precision show "about here", not a point. */
export function alertPrecisionRing(precision: string): number {
  return precision === 'country' ? 22 : precision === 'region' ? 15 : 0;
}

export interface PinSlot { id: string; key: string }
export interface PinPlacement { id: string; dx: number; dy: number; cluster?: { count: number; ids: string[] } }

/**
 * Spread pins that share one place so each stays clickable. Up to CLUSTER_ABOVE pins fan out on a spiral;
 * more than that collapse into one count badge (the first id stands for the group's marker).
 */
export const PIN_CLUSTER_ABOVE = 6;
export function layoutPins(pins: readonly PinSlot[]): PinPlacement[] {
  const groups = new Map<string, string[]>();
  for (const pin of pins) groups.set(pin.key, [...(groups.get(pin.key) ?? []), pin.id]);
  const placements: PinPlacement[] = [];
  for (const ids of groups.values()) {
    if (ids.length > PIN_CLUSTER_ABOVE) {
      placements.push({ id: ids[0]!, dx: 0, dy: 0, cluster: { count: ids.length, ids } });
      continue;
    }
    ids.forEach((id, index) => {
      const radius = index === 0 && ids.length === 1 ? 0 : 13 * Math.sqrt(index + (ids.length > 1 ? 0.6 : 0));
      const angle = index * 2.399963;
      placements.push({ id, dx: Math.round(Math.cos(angle) * radius * 10) / 10, dy: Math.round(Math.sin(angle) * radius * 10) / 10 });
    });
  }
  return placements;
}

export function alertPinKey(alert: Pick<Alert, 'place'>): string {
  return `${(alert.place?.lat ?? 0).toFixed(2)},${(alert.place?.lon ?? 0).toFixed(2)}`;
}

/** Counts of each state among the alerts a kind filter lets through (chips show these, not the global totals). */
export function countByStatus(alerts: readonly Alert[], kindFilter: string): Record<string, number> {
  const kinds = ALERT_KIND_FILTERS.find((entry) => entry.id === kindFilter)?.kinds ?? [];
  const counts: Record<string, number> = {};
  for (const alert of alerts) if (!kinds.length || kinds.includes(alert.kind)) counts[alert.status] = (counts[alert.status] ?? 0) + 1;
  return counts;
}
