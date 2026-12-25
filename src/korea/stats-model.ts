/**
 * The pure part of the 지역 통계 screen: the address, the words for numbers, the colour steps, the ranking, which
 * region a point is in and where the names go on the map. No DOM and no network.
 * Design: docs/superpowers/specs/2026-12-25-region-stats-design.md.
 */
import type {
  RegionIndicator,
  RegionSeries,
  RegionStatPoint,
  RegionStatsStatus,
} from '@/generated/client/worldmonitor/infrastructure/v1/service_client';

import { cityOf, KOREA_CITIES, KOREA_SGG, KOREA_SIDO } from '../../shared/korea-regions.ts';
import type { Position, ProvinceShape, Ring } from './geo.ts';
import { formatKstClock } from './model.ts';

export const NATION = '00';
export const DEFAULT_INDICATOR = 'population_change';
/** The indicators in the row above the map, with the short names there; the others are under 더 보기. */
export const PRIMARY_INDICATORS = [[DEFAULT_INDICATOR, '인구 증감'], ['age_65_plus', '고령화'], ['employment_rate', '고용률'], ['apartment_price_change', '아파트값'], ['doctors', '의사 수']] as const;

/* ------------------------------------------------------------------------------------------------------------ */
/* Regions                                                                                                      */
/* ------------------------------------------------------------------------------------------------------------ */

const SIDO_BY_CODE = new Map(KOREA_SIDO.map((sido) => [sido.code, sido]));

export const isSido = (code: string): boolean => SIDO_BY_CODE.has(code);
export const isRegion = (code: string): boolean => isSido(code) || KOREA_SGG.has(code) || KOREA_CITIES.has(code);
export const sidoOf = (code: string): string => (code === NATION ? '' : code.slice(0, 2));
export const sidoName = (code: string): string => SIDO_BY_CODE.get(sidoOf(code))?.name ?? '';
export const sidoShort = (code: string): string => SIDO_BY_CODE.get(sidoOf(code))?.short ?? '';
export const provinceCodeOf = (code: string): string => SIDO_BY_CODE.get(sidoOf(code))?.provinceCode ?? '';

/** 수원시장안구 reads as 수원시 장안구. */
const spaced = (name: string): string => name.replace(/^(.+?시)(.+구)$/, '$1 $2');

/** The region's own name. */
export function regionName(code: string): string {
  if (code === NATION) return '전국';
  return SIDO_BY_CODE.get(code)?.name ?? KOREA_CITIES.get(code) ?? spaced(KOREA_SGG.get(code) ?? '');
}

const withSido = (code: string, sido: string): string => (code === NATION || isSido(code) || code === '36110' ? regionName(code) : `${sido} ${regionName(code)}`);
/** With its 시도 in front: 충청북도 청주시 상당구. */
export const fullName = (code: string): string => withSido(code, sidoName(code));
/** Short enough for a list of the whole country: 충북 청주시 상당구. */
export const listName = (code: string): string => withSido(code, sidoShort(code));

export interface RegionMatch {
  readonly code: string;
  readonly name: string;
}

const SEARCHABLE: readonly { code: string; keys: string }[] = [...KOREA_SIDO.map((sido) => sido.code), ...KOREA_SGG.keys(), ...KOREA_CITIES.keys()]
  .map((code) => ({ code, keys: `${fullName(code)}|${listName(code)}`.replace(/\s+/g, '') }));

/** Regions whose name holds every word typed; a name that starts with the text comes first. */
export function searchRegions(query: string, limit = 8): RegionMatch[] {
  const words = query.trim().split(/\s+/).filter(Boolean);
  if (words.length === 0) return [];
  const scored = SEARCHABLE.flatMap(({ code, keys }) => {
    if (!words.every((word) => keys.includes(word))) return [];
    const own = regionName(code).replace(/\s+/g, '');
    const joined = words.join('');
    return [{ code, score: own === joined ? 0 : own.startsWith(joined) ? 1 : own.includes(joined) ? 2 : 3 }];
  });
  return scored.sort((a, b) => a.score - b.score || a.code.length - b.code.length || a.code.localeCompare(b.code))
    .slice(0, limit).map(({ code }) => ({ code, name: fullName(code) }));
}

/* ------------------------------------------------------------------------------------------------------------ */
/* Address                                                                                                      */
/* ------------------------------------------------------------------------------------------------------------ */

export interface StatsAddress {
  readonly indicator: string | null;
  readonly code: string | null;
}

/** `#stats` and `#stats=<indicator>/<code>`; an unknown code is left out. */
export function parseStatsHash(hash: string): StatsAddress {
  const match = /^#stats=([a-z0-9_]*)(?:\/(\d{2}|\d{5}))?$/.exec(hash);
  const code = match?.[2] ?? null;
  return { indicator: match?.[1] || null, code: code !== null && (code === NATION || isRegion(code)) ? code : null };
}

export const statsHash = (indicator: string, code: string): string => `#stats=${indicator}${code === NATION ? '' : `/${code}`}`;

/* ------------------------------------------------------------------------------------------------------------ */
/* Words                                                                                                        */
/* ------------------------------------------------------------------------------------------------------------ */

const MINUS = '−';

const grouped = (value: number, digits: number): string =>
  Math.abs(value).toLocaleString('ko-KR', { minimumFractionDigits: digits, maximumFractionDigits: digits });

/** `1,234`, `−0.25`; with `signed`, a rise carries a +. A number that rounds to 0 carries no sign. */
export function formatNumber(value: number, digits = 0, signed = false): string {
  const text = grouped(value, digits);
  if (Number(text.replace(/,/g, '')) === 0) return text;
  return `${value < 0 ? MINUS : signed ? '+' : ''}${text}`;
}

export function digitsOf(indicator: Pick<RegionIndicator, 'id' | 'unit' | 'kind'>): number {
  if (indicator.unit === '세대' || (indicator.kind === 'level' && indicator.unit === '명')) return 0;
  if (indicator.id === 'fertility_rate') return 3;
  if (['population_change', 'persons_per_household', 'unsold_homes', 'doctors'].includes(indicator.id)) return 2;
  return 1;
}

/** The value without its unit. */
export function valueText(indicator: RegionIndicator, value: number): string {
  return formatNumber(value, digitsOf(indicator), indicator.kind === 'change');
}

/** `+0.25%`, `51,064,455명`, `1천 명당 4.7명`. */
export function valueWithUnit(indicator: RegionIndicator, value: number): string {
  const text = valueText(indicator, value);
  if (indicator.unit.endsWith('당')) return `${indicator.unit} ${text}${indicator.countUnit}`;
  return `${text}${indicator.unit}`;
}

/** What stands where a value would: the number, or why there is none. */
export function pointText(indicator: RegionIndicator, point: RegionStatPoint | undefined): string {
  if (!point || point.state === 'no_data') return '자료 없음';
  if (point.state === 'not_comparable') return '비교할 수 없음';
  return valueWithUnit(indicator, point.value);
}

export const hasValue = (point: RegionStatPoint | undefined): point is RegionStatPoint & { state: 'value' | 'city' } => point?.state === 'value' || point?.state === 'city';

/** `2026년 11월`, `2026년 3분기`, `2026년 상반기` or `2025년`. */
export function periodText(period: string): string {
  if (!period) return '';
  const [year, part] = period.split('-');
  if (!part) return `${year}년`;
  if (part.startsWith('Q')) return `${year}년 ${part.slice(1)}분기`;
  if (part.startsWith('H')) return `${year}년 ${part === 'H1' ? '상' : '하'}반기`;
  return `${year}년 ${Number(part)}월`;
}

/** The period as an axis writes it: `2026.11`, `2026.3분기`, `2026.상`, `2025`. */
export function periodTick(period: string): string {
  return period.replace(/-Q(\d)/, '.$1분기').replace('-H1', '.상').replace('-H2', '.하').replace('-', '.');
}

const TWELVE_MONTHS: ReadonlySet<string> = new Set(['births', 'deaths', 'natural_change', 'net_migration']);

/** The period with what the figure covers: 12 months for births and deaths. */
export function periodDetail(indicator: RegionIndicator, period: string): string {
  if (!period) return '';
  if (indicator.id === 'vacant_home_share') return `${periodText(period)} 11월 1일 기준`;
  if (indicator.annual) return `${periodText(period)} 한 해`;
  if (TWELVE_MONTHS.has(indicator.id)) return `${periodText(period)}까지 12개월`;
  if (indicator.id === 'population_change') return `${periodText(period)} (전년 같은 달 대비)`;
  if (indicator.id === 'apartment_price_change') return `${periodText(period)} (전년 같은 분기 대비)`;
  if (indicator.id === 'employment_rate') return `${periodText(period)} (15세 이상)`;
  return periodText(period);
}

/** The current value as a sentence people read. */
export function sentenceText(indicator: RegionIndicator, point: RegionStatPoint | undefined): string {
  if (!hasValue(point)) {
    if (indicator.id === 'population_change' && point?.state === 'not_comparable') return '1년 전과 비교할 수 없음';
    return `${indicator.name} ${pointText(indicator, point)}`;
  }
  const value = valueWithUnit(indicator, point.value);
  switch (indicator.id) {
    case 'population_change': {
      const moved = point.count === 0 ? '인구 증감 0명' : `${formatNumber(Math.abs(point.count))}명 ${point.count > 0 ? '증가' : '감소'}`;
      return `1년 사이 ${moved} (${value})`;
    }
    case 'age_65_plus': return `65세 이상이 주민의 ${value}`;
    case 'employment_rate': return `15세 이상의 ${value}가 일함`;
    case 'apartment_price_change': {
      const size = formatNumber(Math.abs(point.value), digitsOf(indicator));
      return Number(size) === 0 ? '아파트값이 1년 전과 같음' : `아파트값이 1년 전보다 ${size}% ${point.value > 0 ? '상승' : '하락'}`;
    }
    case 'doctors': return `${value} (의사 ${formatNumber(point.count)}명)`;
    default: return `${indicator.name} ${value}`;
  }
}

/**
 * The two parts of a year's population change. `natural` and `moved` are left out when that month is not held. The parts
 * do not add up to the change (moves abroad, register clean-ups), so the rest is named. Null when there is no change.
 */
export function whyOf(code: string, change: RegionStatPoint | undefined, natural: RegionStatPoint | undefined, moved: RegionStatPoint | undefined): { rows: (readonly [string, string])[]; note: string } | null {
  if (change?.state === 'not_comparable') return { rows: [], note: '출생 − 사망과 이사도 1년 전과 비교할 수 없습니다.' };
  if (!hasValue(change)) return null;
  const part = (point: RegionStatPoint | undefined): string => {
    if (hasValue(point)) return formatNumber(point.count, 0, true);
    if (!point) return '이 달 값 없음';
    return point.state === 'not_comparable' ? '비교할 수 없음' : '자료 없음';
  };
  const nation = code === NATION;
  const rows = [['출생 − 사망', part(natural)] as const, ['이사', nation ? '나라 안 이사는 더하면 0' : part(moved)] as const];
  if (natural?.state === 'city' || moved?.state === 'city') return { rows, note: `두 줄은 ${KOREA_CITIES.get(cityOf(code))} 전체 값입니다.` };
  if (!hasValue(natural) || (!nation && !hasValue(moved))) return { rows, note: '' };
  const rest = change.count - natural.count - (nation ? 0 : moved!.count);
  return { rows, note: `그 밖 ${formatNumber(rest, 0, true)} (해외 이동, 등록 정리 등)` };
}

/**
 * The region against a larger one. A count (인구, 세대) is given as its share of it; anything else as the difference,
 * in %p for percentages. '' when either has no value.
 */
export function compareText(indicator: RegionIndicator, point: RegionStatPoint | undefined, other: RegionStatPoint | undefined, name: string): string {
  if (!hasValue(point) || !hasValue(other)) return '';
  if (indicator.kind === 'level') return other.value > 0 ? `${name}의 ${formatNumber((point.value / other.value) * 100, 1)}%` : '';
  const digits = digitsOf(indicator);
  const difference = Number((point.value - other.value).toFixed(digits + 2));
  const unit = indicator.unit === '%' ? '%p' : indicator.unit.endsWith('당') ? indicator.countUnit : indicator.unit;
  const text = formatNumber(difference, digits, true);
  const same = Number(grouped(difference, digits).replace(/,/g, '')) === 0;
  return same ? `${name}(${valueWithUnit(indicator, other.value)})과 같음` : `${name}(${valueWithUnit(indicator, other.value)})보다 ${text}${unit}`;
}

/* ------------------------------------------------------------------------------------------------------------ */
/* Freshness                                                                                                    */
/* ------------------------------------------------------------------------------------------------------------ */

export interface Notice {
  readonly tone: 'info' | 'problem';
  readonly title: string;
  readonly text: string;
}

const isKosis = (indicator: Pick<RegionIndicator, 'sourceUrl'>): boolean => indicator.sourceUrl.startsWith('https://kosis.kr/');

/** What to say about a KOSIS figure, which is fetched apart from the rest and with a key. */
function kosisNotice(indicator: RegionIndicator): Notice | null {
  const latest = periodText(indicator.periods[indicator.periods.length - 1] ?? '');
  const kept = latest ? ` 지금은 ${latest}까지의 자료를 보여 줍니다.` : '';
  const at = indicator.fetchFailedAt > 0 ? `${formatKstClock(indicator.fetchFailedAt)}에 ` : '';
  switch (indicator.fetchState) {
    case 'key_missing': return { tone: 'problem', title: latest ? 'KOSIS 키가 없어 새로 받지 않습니다' : 'KOSIS 키가 없어 이 지표를 받지 못합니다', text: `.env.local의 KOSIS_API_KEY가 필요합니다.${kept}` };
    case 'refused': return { tone: 'problem', title: 'KOSIS가 키를 거절했습니다', text: `${at}거절되었습니다. 키를 확인해 주세요.${kept}` };
    case 'failed': return { tone: 'problem', title: '새 자료를 받지 못했습니다', text: `${at}KOSIS에서 받지 못했습니다. 6시간 뒤에 다시 받습니다.${kept}` };
    case 'refreshing': return { tone: 'info', title: latest ? '새 자료를 받는 중입니다' : '이 지표를 처음 받는 중입니다', text: latest ? kept.trim() : '잠시 뒤에 나타납니다.' };
    default: return latest ? null : { tone: 'problem', title: '저장된 자료가 없습니다', text: '아직 받지 않은 지표입니다.' };
  }
}

/** What to say about the stored data behind `indicator`, or null when it is up to date. */
export function statusNotice(status: RegionStatsStatus | undefined, hasData: boolean, indicator?: RegionIndicator): Notice | null {
  if (indicator && isKosis(indicator)) return kosisNotice(indicator);
  if (!status) return null;
  const latest = periodText(status.latestMonth);
  if (!hasData) {
    if (status.refreshing) return { tone: 'info', title: '통계 자료를 처음 받는 중입니다', text: '몇 분 걸립니다. 받는 대로 이 화면에 나타납니다.' };
    if (status.failedAt > 0) return { tone: 'problem', title: '통계 자료를 받지 못했습니다', text: `${formatKstClock(status.failedAt)}에 실패했습니다. 6시간 뒤에 다시 받습니다.` };
    return { tone: 'problem', title: '저장된 통계 자료가 없습니다', text: '아직 받은 달이 없습니다.' };
  }
  if (status.refreshing) return { tone: 'info', title: '새 자료를 받는 중입니다', text: `지금은 ${latest}까지의 자료를 보여 줍니다.` };
  if (status.failedAt > 0) return { tone: 'problem', title: '새 자료를 받지 못했습니다', text: `${formatKstClock(status.failedAt)}에 실패해 ${latest}까지의 자료를 보여 줍니다. 6시간 뒤에 다시 받습니다.` };
  if (status.latestMonth && status.dueMonth > status.latestMonth) return { tone: 'info', title: `${periodText(status.dueMonth)} 자료가 아직 없습니다`, text: `지금은 ${latest}까지의 자료를 보여 줍니다.` };
  return null;
}

/* ------------------------------------------------------------------------------------------------------------ */
/* Colour steps                                                                                                 */
/* ------------------------------------------------------------------------------------------------------------ */

export interface Scale {
  /** A change around 0 (two colours) or an amount (one). */
  readonly diverging: boolean;
  /** Ascending boundaries; a value on a boundary belongs to the step above it. */
  readonly breaks: readonly number[];
}

/** Two significant digits, so the legend reads as round numbers. */
const tidy = (value: number): number => (value === 0 ? 0 : Number(value.toPrecision(2)));

const quantile = (sorted: readonly number[], q: number): number => sorted[Math.min(sorted.length - 1, Math.floor(q * sorted.length))] as number;

/**
 * The steps from every value of the peers at every period, so the legend stays put while the months play. Steps hold
 * about the same number of values each (quantiles), so a few very large ones do not flatten the rest. A change is cut
 * the same way on both sides of 0, with a middle step around it.
 */
export function makeScale(values: readonly number[], diverging: boolean): Scale {
  if (values.length === 0) return { diverging, breaks: [] };
  if (diverging) {
    const sizes = values.map(Math.abs).filter((value) => value > 0).sort((a, b) => a - b);
    if (sizes.length === 0) return { diverging, breaks: [] };
    const arm = [...new Set([0.2, 0.55, 0.85].map((q) => tidy(quantile(sizes, q))).filter((value) => value > 0))];
    return { diverging, breaks: [...arm.map((value) => -value).reverse(), ...arm] };
  }
  const sorted = [...values].sort((a, b) => a - b);
  const low = sorted[0] as number;
  const breaks = [...new Set([1, 2, 3, 4, 5].map((step) => tidy(quantile(sorted, step / 6))))].filter((value) => value > low);
  return { diverging, breaks };
}

export const STEPS_ONE_WAY = 6;
export const STEPS_EACH_SIDE = 3;

/**
 * Which colour of the stylesheet a value takes: `s0`…`s5` from small to large, or `d3`…`d1` (less than 0), `mid`,
 * `i1`…`i3` (more). With fewer steps than colours the outer ones are kept.
 */
export function colorKey(scale: Scale, value: number): string {
  const above = scale.breaks.filter((edge) => value >= edge).length;
  if (scale.diverging) {
    const arm = scale.breaks.length / 2;
    const step = above - arm;
    if (step === 0) return 'mid';
    const size = Math.abs(step) + (STEPS_EACH_SIDE - arm);
    return `${step > 0 ? 'i' : 'd'}${size}`;
  }
  const steps = scale.breaks.length;
  if (steps === 0) return 's3';
  return `s${Math.round((above * (STEPS_ONE_WAY - 1)) / steps)}`;
}

export interface LegendStep {
  readonly key: string;
  readonly label: string;
}

export function legendSteps(scale: Scale, indicator: RegionIndicator): LegendStep[] {
  const { breaks } = scale;
  if (breaks.length === 0) return [];
  // Only the decimals the boundaries themselves have.
  let digits = 0;
  while (digits < 4 && breaks.some((edge) => Math.abs(Number(edge.toFixed(digits)) - edge) > 1e-9)) digits += 1;
  const shown = (value: number): string => {
    if (indicator.kind === 'level' && Math.abs(value) >= 10_000) return `${(value / 10_000).toLocaleString('ko-KR', { maximumFractionDigits: Math.abs(value) >= 100_000 ? 0 : 1 })}만`;
    return formatNumber(value, digits, indicator.kind === 'change');
  };
  const edges = [null, ...breaks, null];
  return edges.slice(0, -1).map((low, index) => {
    const high = edges[index + 1] ?? null;
    const sample = low === null ? (high as number) - 1e9 : low;
    const label = low === null ? `${shown(high as number)} 미만` : high === null ? `${shown(low)} 이상` : `${shown(low)} ~ ${shown(high)}`;
    return { key: colorKey(scale, sample), label };
  });
}

/* ------------------------------------------------------------------------------------------------------------ */
/* Which regions are compared, and their order                                                                  */
/* ------------------------------------------------------------------------------------------------------------ */

/**
 * The codes compared on a map or a list: the 16 시도 (`sido`), every 시군구 (`all`) or those of one 시도. For a
 * city-level indicator a city with 구 stands once, as itself.
 */
export function peerCodes(view: 'sido' | 'all' | string, cityLevel: boolean): string[] {
  if (view === 'sido') return KOREA_SIDO.map((sido) => sido.code);
  const sgg = [...KOREA_SGG.keys()].filter((code) => !(cityLevel && cityOf(code)));
  const codes = cityLevel ? [...sgg, ...KOREA_CITIES.keys()] : sgg;
  return view === 'all' ? codes : codes.filter((code) => code.startsWith(view));
}

export interface Ranked {
  readonly code: string;
  readonly point: RegionStatPoint;
  /** 1 is the largest; 0 has no value. */
  readonly rank: number;
}

/** Largest first, equal values sharing a place; regions with no value come last. */
export function rankRegions(codes: readonly string[], series: ReadonlyMap<string, RegionSeries>, index: number): Ranked[] {
  const rows = codes.flatMap((code) => {
    const point = series.get(code)?.points[index];
    return point ? [{ code, point }] : [];
  });
  const valued = rows.filter((row) => hasValue(row.point)).sort((a, b) => b.point.value - a.point.value);
  const ranked: Ranked[] = valued.map((row, position) => ({ ...row, rank: position + 1 }));
  for (let i = 1; i < ranked.length; i += 1) {
    if (ranked[i]!.point.value === ranked[i - 1]!.point.value) ranked[i] = { ...ranked[i]!, rank: ranked[i - 1]!.rank };
  }
  return [...ranked, ...rows.filter((row) => !hasValue(row.point)).map((row) => ({ ...row, rank: 0 }))];
}

/**
 * The place of one region among the 16 시도 or among all 시군구, as the server counts it: a 구 of a city-level figure
 * ranks as its city, and a city ranks with the cities standing once.
 */
export function placeOf(code: string, cityLevel: boolean, series: ReadonlyMap<string, RegionSeries>, index: number): { code: string; rank: number; of: number } {
  const own = cityLevel && cityOf(code) ? cityOf(code) : code;
  const codes = peerCodes(isSido(own) ? 'sido' : 'all', cityLevel || KOREA_CITIES.has(own));
  const ranked = rankRegions(codes, series, index);
  return { code: own, rank: ranked.find((row) => row.code === own)?.rank ?? 0, of: ranked.filter((row) => row.rank > 0).length };
}

/* ------------------------------------------------------------------------------------------------------------ */
/* Shapes                                                                                                       */
/* ------------------------------------------------------------------------------------------------------------ */

const isRecord = (value: unknown): value is Record<string, unknown> => typeof value === 'object' && value !== null;

const toRing = (value: unknown): Ring => (Array.isArray(value) ? value.flatMap((point): Position[] =>
  Array.isArray(point) && typeof point[0] === 'number' && typeof point[1] === 'number' ? [[point[0], point[1]]] : []) : []);

/** The shapes of korea-sido.json (`level` sido) or korea-sgg.json (sgg), by administrative code. */
export function readRegionShapes(collection: unknown, level: 'sido' | 'sgg'): ProvinceShape[] {
  const features = isRecord(collection) && Array.isArray(collection.features) ? collection.features : [];
  return features.flatMap((feature): ProvinceShape[] => {
    if (!isRecord(feature) || !isRecord(feature.properties) || !isRecord(feature.geometry)) return [];
    const code = feature.properties[level];
    const { type, coordinates } = feature.geometry;
    if (typeof code !== 'string' || !Array.isArray(coordinates)) return [];
    const polygons = type === 'Polygon' ? [coordinates] : type === 'MultiPolygon' ? coordinates : [];
    const read = polygons.map((polygon) => (Array.isArray(polygon) ? polygon.map(toRing).filter((ring) => ring.length >= 4) : []))
      .filter((polygon) => polygon.length > 0);
    return read.length > 0 ? [{ code, name: regionName(code), polygons: read }] : [];
  });
}

export const attributionOf = (collection: unknown): string => (isRecord(collection) && typeof collection.attribution === 'string' ? collection.attribution : '');

/** Even-odd over one polygon's rings, so a hole is outside. */
function insidePolygon(rings: readonly Ring[], lon: number, lat: number): boolean {
  let inside = false;
  for (const ring of rings) {
    for (let i = 0, j = ring.length - 1; i < ring.length; j = i, i += 1) {
      const [xi, yi] = ring[i] as Position;
      const [xj, yj] = ring[j] as Position;
      if ((yi > lat) !== (yj > lat) && lon < ((xj - xi) * (lat - yi)) / (yj - yi) + xi) inside = !inside;
    }
  }
  return inside;
}

export function isInside(shape: ProvinceShape, lon: number, lat: number): boolean {
  return shape.polygons.some((polygon) => insidePolygon(polygon, lon, lat));
}

/** The shapes that make up a region: its own, or for a city the shapes of its 구. */
export function shapesOf(code: string, sido: readonly ProvinceShape[], sgg: readonly ProvinceShape[]): ProvinceShape[] {
  if (isSido(code)) return sido.filter((shape) => shape.code === code);
  return sgg.filter((shape) => shape.code === code || cityOf(shape.code) === code);
}

const ringSize = (ring: Ring): number => {
  let sum = 0;
  for (let i = 0; i < ring.length - 1; i += 1) sum += ring[i]![0] * ring[i + 1]![1] - ring[i + 1]![0] * ring[i]![1];
  return Math.abs(sum / 2);
};

function edgeDistance(rings: readonly Ring[], x: number, y: number): number {
  let best = Infinity;
  for (const ring of rings) {
    for (let i = 0; i < ring.length - 1; i += 1) {
      const [ax, ay] = ring[i] as Position;
      const [bx, by] = ring[i + 1] as Position;
      const dx = bx - ax;
      const dy = by - ay;
      const length = dx * dx + dy * dy;
      const t = length === 0 ? 0 : Math.max(0, Math.min(1, ((x - ax) * dx + (y - ay) * dy) / length));
      best = Math.min(best, Math.hypot(x - ax - t * dx, y - ay - t * dy));
    }
  }
  return best;
}

/**
 * Where a name belongs: the point of the largest piece that is farthest from any edge. A centroid would put 경기's
 * name in 서울.
 */
export function labelPoint(shape: ProvinceShape, grid = 24): Position {
  let largest = shape.polygons[0] as readonly Ring[];
  for (const polygon of shape.polygons) if (ringSize(polygon[0] as Ring) > ringSize(largest[0] as Ring)) largest = polygon;
  const outer = largest[0] as Ring;
  const lons = outer.map(([lon]) => lon);
  const lats = outer.map(([, lat]) => lat);
  const [west, east, south, north] = [Math.min(...lons), Math.max(...lons), Math.min(...lats), Math.max(...lats)];
  let best: Position = outer[0] as Position;
  let depth = -1;
  for (let i = 1; i < grid; i += 1) {
    for (let j = 1; j < grid; j += 1) {
      const lon = west + ((east - west) * i) / grid;
      const lat = south + ((north - south) * j) / grid;
      if (!insidePolygon(largest, lon, lat)) continue;
      const distance = edgeDistance(largest, lon, lat);
      if (distance > depth) {
        depth = distance;
        best = [lon, lat];
      }
    }
  }
  return best;
}

/* ------------------------------------------------------------------------------------------------------------ */
/* Names on the map                                                                                             */
/* ------------------------------------------------------------------------------------------------------------ */

export interface LabelWish {
  readonly id: string;
  /** The region's point on the drawing, in pixels. */
  readonly x: number;
  readonly y: number;
  readonly width: number;
  readonly height: number;
  /** How far the name may move from its point; 0 keeps it on the point. */
  readonly reach: number;
}

export interface PlacedLabel {
  readonly id: string;
  /** The centre of the name box. */
  readonly x: number;
  readonly y: number;
  /** True when it moved off its point and needs a line back. */
  readonly leader: boolean;
}

interface Box { left: number; top: number; right: number; bottom: number }

const overlaps = (a: Box, b: Box): boolean => a.left < b.right && b.left < a.right && a.top < b.bottom && b.top < a.bottom;

/**
 * Places names in the order given, so the first ones get their spot. A name that would lie on another moves outward
 * from the middle of the drawing, as far as `reach` allows; one that finds no room is left off.
 */
export function placeLabels(wishes: readonly LabelWish[], width: number, height: number): PlacedLabel[] {
  const taken: Box[] = [];
  const placed: PlacedLabel[] = [];
  const points: Box[] = wishes.map(({ x, y }) => ({ left: x - 3, top: y - 3, right: x + 3, bottom: y + 3 }));
  wishes.forEach((wish, index) => {
    const boxAt = (x: number, y: number): Box => ({ left: x - wish.width / 2, top: y - wish.height / 2, right: x + wish.width / 2, bottom: y + wish.height / 2 });
    const free = (box: Box, moved: boolean) => box.left >= 0 && box.top >= 0 && box.right <= width && box.bottom <= height
      && !taken.some((other) => overlaps(box, other))
      // A name that moved must not cover another region's point.
      && (!moved || !points.some((point, other) => other !== index && overlaps(box, point)));
    const outward = Math.atan2(wish.y - height / 2, wish.x - width / 2);
    for (let radius = 0; radius <= wish.reach; radius += 14) {
      const turns = radius === 0 ? [0] : [0, 1, -1, 2, -2, 3, -3, 4, -4, 5, -5, 6];
      for (const turn of turns) {
        const angle = outward + (turn * Math.PI) / 6;
        const x = wish.x + Math.cos(angle) * radius * 1.4;
        const y = wish.y + Math.sin(angle) * radius;
        const box = boxAt(x, y);
        if (!free(box, radius > 0)) continue;
        taken.push(box);
        placed.push({ id: wish.id, x, y, leader: radius > 0 && (x < box.left || Math.abs(x - wish.x) > wish.width / 2 || Math.abs(y - wish.y) > wish.height / 2) });
        return;
      }
    }
  });
  return placed;
}
