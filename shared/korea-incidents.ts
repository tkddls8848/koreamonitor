/**
 * KoreaMonitor incidents: one shape for what five agencies report, and the pure rules that read and combine them.
 * Design: docs/superpowers/specs/2026-12-24-korea-monitor-design.md. No fetching, no clock, no storage here.
 *
 *  - ITS `eventInfo` (JSON), UTIC `imsOpenData` (XML): road incidents with coordinates.
 *  - KMA earthquakes (JSON): coordinates; an early estimate and its confirmed report are one earthquake.
 *  - KMA warnings in force (JSON, text): province lists, no coordinates.
 *  - AirKorea fine-dust alerts (JSON): one province and one sub-region name each.
 *
 * The text of an incident is the agency's. Nothing is summarised, translated or given a severity. Every agency
 * clock is KST and becomes Unix epoch milliseconds.
 */
import { provinceCodeOf, resolveAreas, splitAreaList } from './korea-provinces.ts';

export type KoreaIncidentKind = '교통사고' | '고장' | '통제' | '공사' | '기상' | '지진' | '대기' | '재난';

export type KoreaSourceId = 'its' | 'utic' | 'kma-earthquake' | 'kma-warning' | 'airkorea' | 'safetydata';

export interface KoreaIncidentSource {
  readonly source: KoreaSourceId;
  /** The agency's own id, or the nearest thing it publishes. */
  readonly reportId: string;
  /** When the agency last put out this report; 0 when it does not say. */
  readonly reportedAt: number;
  /** This agency's wording. An incident two agencies both report keeps both. */
  readonly text: string;
}

export interface KoreaIncident {
  readonly id: string;
  readonly kind: KoreaIncidentKind;
  /** The agency's finer label (강우, 안개, 고장, 노면습기, 초미세먼지(PM2.5)); may be empty. */
  readonly subtype: string;
  readonly title: string;
  /** The agency's wording of the incident. */
  readonly text: string;
  /** Epoch ms; 0 when the agency gives none. */
  readonly startedAt: number;
  readonly expectedEndAt: number;
  readonly updatedAt: number;
  /** Both null when the incident has no point: a warning or an air alert. */
  readonly lat: number | null;
  readonly lon: number | null;
  /** Province codes (shared/korea-provinces.ts) for incidents reported by area. */
  readonly provinces: string[];
  /** The areas as the agency wrote them. */
  readonly areaNames: string[];
  /** Part of areaNames no province could be found for. */
  readonly unmappedAreas: string[];
  readonly roadName: string;
  readonly direction: string;
  /** Earthquake magnitude; 0 for anything else. */
  readonly magnitude: number;
  /** 주의보 or 경보 for warnings and air alerts; 조기 추정 or 확정 for earthquakes; else empty. */
  readonly level: string;
  /** Road works, which the screen hides by default. */
  readonly construction: boolean;
  /** The agency's road number (1, 100, 251) when it gives one; empty otherwise. */
  readonly roadNo: string;
  /**
   * expressway, national or provincial when the agency's class and the road's name agree, so a route shield can be
   * drawn; empty when it is not certain (urban expressways such as 올림픽대로 are never expressway here).
   */
  readonly roadClass: KoreaRoadClass;
  /** True when the agency gave only a date: startedAt is that day's KST midnight, not a time of day. */
  readonly dateOnly: boolean;
  /** The agency's text read into plain words (road, from and to, lanes, what); empty when text already is. */
  readonly summary: string;
  /** True when two reports for the two ends of one stretch of road were folded into this incident. */
  readonly stretch: boolean;
  readonly sources: KoreaIncidentSource[];
}

export type KoreaRoadClass = '' | 'expressway' | 'national' | 'provincial';

export interface ParsedIncidents {
  readonly incidents: KoreaIncident[];
  /** Reports read but left out on purpose (promotions, congestion, citizen pothole notes, foreign quakes). */
  readonly dropped: number;
}

const isRecord = (value: unknown): value is Record<string, unknown> =>
  typeof value === 'object' && value !== null && !Array.isArray(value);

const KST_OFFSET_MS = 9 * 60 * 60 * 1000;
const DAY_MS = 24 * 60 * 60 * 1000;

/** True when an epoch is exactly 00:00:00 KST: how the agencies write a start they know only the day of. */
export const isKstMidnight = (epoch: number): boolean => epoch > 0 && (epoch + KST_OFFSET_MS) % DAY_MS === 0;

const kstDay = (epoch: number): number => Math.floor((epoch + KST_OFFSET_MS) / DAY_MS);

/** Collapses control characters and runs of blanks; keeps the agency's words. */
export function cleanText(value: unknown, max = 600): string {
  if (typeof value === 'string') return value.replace(/[\u0000-\u001f\u007f]/g, ' ').replace(/\s+/g, ' ').trim().slice(0, max);
  if (typeof value === 'number' && Number.isFinite(value)) return String(value);
  return '';
}

const toNumber = (value: unknown): number =>
  typeof value === 'number' ? value : typeof value === 'string' && value.trim() !== '' ? Number(value) : Number.NaN;

/** A captured group as a number; a group that did not take part is 0. */
const part = (match: RegExpExecArray, index: number): number => Number(match[index] ?? 0);

/** Epoch ms for a KST wall-clock time; 0 when a part is not a real calendar value. */
export function kstToEpoch(year: number, month: number, day: number, hour = 0, minute = 0, second = 0): number {
  if (![year, month, day, hour, minute, second].every(Number.isInteger)) return 0;
  if (month < 1 || month > 12 || day < 1 || day > 31 || hour > 24 || minute > 59 || second > 59) return 0;
  const value = Date.UTC(year, month - 1, day, hour, minute, second) - KST_OFFSET_MS;
  return Number.isFinite(value) ? value : 0;
}

/** `20261224055021`, `202612230002` or `20261224` (a number or a string) as KST. */
export function parseDigitsKst(value: unknown): number {
  const digits = typeof value === 'number' ? String(Math.trunc(value)) : typeof value === 'string' ? value.trim() : '';
  const match = /^(\d{4})(\d{2})(\d{2})(?:(\d{2})(\d{2})(\d{2})?)?$/.exec(digits);
  if (!match) return 0;
  return kstToEpoch(part(match, 1), part(match, 2), part(match, 3), part(match, 4), part(match, 5), part(match, 6));
}

/** UTIC writes `2026년 12월 24일  05시 50분`. */
export function parseUticTime(value: unknown): number {
  const match = typeof value === 'string' ? /(\d{4})\D+(\d{1,2})\D+(\d{1,2})\D+(\d{1,2})\D+(\d{1,2})/.exec(value) : null;
  return match ? kstToEpoch(part(match, 1), part(match, 2), part(match, 3), part(match, 4), part(match, 5)) : 0;
}

/** AirKorea writes the date and the time apart: `2026-11-28` and `02:00`. */
export function parseDateAndTimeKst(date: unknown, time: unknown): number {
  const day = typeof date === 'string' ? /^(\d{4})-(\d{2})-(\d{2})$/.exec(date.trim()) : null;
  if (!day) return 0;
  const clock = typeof time === 'string' ? /^(\d{1,2}):(\d{2})$/.exec(time.trim()) : null;
  return kstToEpoch(part(day, 1), part(day, 2), part(day, 3), clock ? part(clock, 1) : 0, clock ? part(clock, 2) : 0);
}

export function isKoreaPoint(lat: number, lon: number): boolean {
  return Number.isFinite(lat) && Number.isFinite(lon) && lon >= 124 && lon <= 132 && lat >= 33 && lat <= 39;
}

/** Great-circle distance in metres. */
export function distanceMeters(latA: number, lonA: number, latB: number, lonB: number): number {
  const rad = Math.PI / 180;
  const dLat = (latB - latA) * rad;
  const dLon = (lonB - lonA) * rad;
  const h = Math.sin(dLat / 2) ** 2 + Math.cos(latA * rad) * Math.cos(latB * rad) * Math.sin(dLon / 2) ** 2;
  return 2 * 6_371_000 * Math.asin(Math.min(1, Math.sqrt(h)));
}

/** 64-bit FNV-1a, so an agency that publishes no id still gets a stable one. */
export function fnv1a64(text: string): string {
  let hash = 0xcbf29ce484222325n;
  for (const byte of new TextEncoder().encode(text)) {
    hash = BigInt.asUintN(64, (hash ^ BigInt(byte)) * 0x100000001b3n);
  }
  return hash.toString(16).padStart(16, '0');
}

function incident(partial: Partial<KoreaIncident> & Pick<KoreaIncident, 'id' | 'kind' | 'title' | 'text' | 'sources'>): KoreaIncident {
  return {
    subtype: '',
    startedAt: 0,
    expectedEndAt: 0,
    updatedAt: 0,
    lat: null,
    lon: null,
    provinces: [],
    areaNames: [],
    unmappedAreas: [],
    roadName: '',
    direction: '',
    magnitude: 0,
    level: '',
    construction: partial.kind === '공사',
    roadNo: '',
    roadClass: '',
    dateOnly: false,
    summary: '',
    stretch: false,
    ...partial,
  };
}

/* ------------------------------------------------------------------------------------------------------------ */
/* ITS eventInfo                                                                                                */
/* ------------------------------------------------------------------------------------------------------------ */

/** Citizens' pothole notes ride in ITS as 교통사고 on city roads; they are not accidents. */
const CITIZEN_ROAD_REPORT = /도로파손제보|포트홀/;

function itsDirection(value: string): string {
  if (value === '기점' || value === '종점') return `${value}방향`;
  return value === '-' ? '' : value;
}

/** ITS `기타` rows on city roads carry their meaning in the message: `<통제>::에스케이로::…`. */
function itsMessageTag(message: string): { tag: string; road: string } {
  const match = /^<([^>]+)>::([^:]*)/.exec(message);
  return { tag: match?.[1] ?? '', road: match?.[2]?.trim() ?? '' };
}

/**
 * City-road rows read `<tag>::road::from::to::lanes::what[::note]` (sampled 2026-12-24, 25 rows). The same words in
 * plain order, for a person; the agency text stays as it came. Empty for any text that is not in that shape.
 */
export function readItsMessage(message: string): string {
  const parts = message.split('::').map((part) => part.trim());
  if (parts.length < 6 || !/^<[^>]+>$/.test(parts[0] ?? '')) return '';
  const [from = '', to = '', lanes = ''] = parts.slice(2, 5);
  const rest = parts.slice(5).filter(Boolean);
  let where = '';
  if (from && to && from !== to) where = /방향$/.test(to) ? `${from} ${to}` : `${from}에서 ${to} 구간`;
  else if (from || to) where = `${from || to} 부근`;
  const head = [where, lanes].filter(Boolean).join(', ');
  return [head, ...rest].filter(Boolean).join('. ').replace(/\s+/g, ' ').trim();
}

/**
 * The route shield needs the class to be certain. ITS says 고속도로 for city expressways too (올림픽대로, 강변북로,
 * 내부순환도로 all carry a number), so an expressway needs its 노선 name (…선) as well; a national or provincial
 * road needs a number and a name that the message, when it names a road, agrees with.
 */
export function itsRoadClass(row: Record<string, unknown>, message: string): { roadNo: string; roadClass: KoreaRoadClass } {
  const roadNo = cleanText(row.roadNo, 8);
  const none = { roadNo: /^[1-9]\d{0,3}$/.test(roadNo) ? roadNo : '', roadClass: '' as KoreaRoadClass };
  if (!none.roadNo) return none;
  const type = cleanText(row.type);
  const name = cleanText(row.roadName, 100);
  const tagged = itsMessageTag(message).road;
  if (type === '고속도로') return /선(\([^)]*\))?$/.test(name) && !tagged ? { roadNo, roadClass: 'expressway' } : none;
  const agrees = name !== '' && (tagged === '' || tagged === name);
  if (type === '국도') return agrees ? { roadNo, roadClass: 'national' } : none;
  if (type === '지방도') return agrees ? { roadNo, roadClass: 'provincial' } : none;
  return none;
}

type ItsKind = { kind: KoreaIncidentKind; subtype: string } | null;

function classifyIts(row: Record<string, unknown>, message: string): ItsKind {
  const eventType = cleanText(row.eventType);
  const detail = cleanText(row.eventDetailType);
  switch (eventType) {
    case '공사': return { kind: '공사', subtype: detail };
    case '교통사고': return CITIZEN_ROAD_REPORT.test(message) ? null : { kind: '교통사고', subtype: detail === '사고' ? '' : detail };
    case '기타돌발': return detail === '고장' ? { kind: '고장', subtype: '고장' } : null;
    case '기상': return { kind: '기상', subtype: detail };
    case '재난': return { kind: '재난', subtype: detail };
    case '기타': {
      if (detail === '이벤트/홍보') return null;
      const { tag } = itsMessageTag(message);
      if (tag === '통제') return { kind: '통제', subtype: '' };
      if (tag === '공사') return { kind: '공사', subtype: '' };
      return null;
    }
    default: return null;
  }
}

function itsItems(body: unknown): unknown[] {
  const header = isRecord(body) ? body.header : undefined;
  if (!isRecord(header) || toNumber(header.resultCode) !== 0) throw new Error('ITS answered with an error');
  const content = isRecord(body) ? body.body : undefined;
  if (!isRecord(content)) throw new Error('ITS answer has no body');
  const items = content.items;
  if (Array.isArray(items)) return items;
  if (isRecord(items)) return [items];
  if (toNumber(content.totalCount) === 0) return [];
  throw new Error('ITS answer has no items');
}

/** Rows of one stretch that are the same this close are one report said twice. */
const ITS_SAME_PLACE_METERS = 150;

interface ItsEntry {
  readonly incident: KoreaIncident;
  /** The agency's own direction word, before it is turned into text. */
  readonly drc: string;
  /** What must be identical for two rows to be one report: road, number, kind, text, start and end. */
  readonly sameKey: string;
}

/**
 * ITS lists a weather or works report once for each end of the stretch it covers (기점 and 종점; the two ends of one
 * report were 5 to 116 km apart in the 2026-12-24 sample, 60 pairs, 16 of 18 weather reports), and a few city-road
 * rows twice at the same spot. Rows are one report only when road, number, kind, text and times all agree AND they are
 * exactly one 기점 row plus one 종점 row, or the same direction within 150 m. Anything else stays as it came: three
 * rows, or two far apart rows without that pairing, may be different works that happen to read alike.
 */
function foldRepeatedReports(entries: readonly ItsEntry[]): KoreaIncident[] {
  const groups = new Map<string, ItsEntry[]>();
  for (const entry of entries) {
    const group = groups.get(entry.sameKey);
    if (group) group.push(entry);
    else groups.set(entry.sameKey, [entry]);
  }
  const kept = new Set<KoreaIncident>();
  const replaced = new Map<KoreaIncident, KoreaIncident>();
  for (const group of groups.values()) {
    const start = group.find((entry) => entry.drc === '기점');
    const end = group.find((entry) => entry.drc === '종점');
    if (group.length === 2 && start && end) {
      replaced.set(start.incident, { ...start.incident, direction: '', stretch: true });
      kept.add(start.incident);
      continue;
    }
    const placed: ItsEntry[] = [];
    for (const entry of group) {
      const twin = placed.find((other) => other.drc === entry.drc
        && other.incident.lat !== null && other.incident.lon !== null && entry.incident.lat !== null && entry.incident.lon !== null
        && distanceMeters(other.incident.lat, other.incident.lon, entry.incident.lat, entry.incident.lon) <= ITS_SAME_PLACE_METERS);
      if (!twin) placed.push(entry);
    }
    for (const entry of placed) kept.add(entry.incident);
  }
  return entries.filter((entry) => kept.has(entry.incident)).map((entry) => replaced.get(entry.incident) ?? entry.incident);
}

/** ITS road events. Throws when the answer is not an ITS event list. */
export function parseItsEvents(body: unknown): ParsedIncidents {
  const entries: ItsEntry[] = [];
  const seen = new Set<string>();
  let dropped = 0;
  for (const raw of itsItems(body)) {
    const row = isRecord(raw) ? raw : {};
    const message = cleanText(row.message);
    const lon = toNumber(row.coordX);
    const lat = toNumber(row.coordY);
    const classified = isKoreaPoint(lat, lon) ? classifyIts(row, message) : null;
    if (!classified) {
      dropped += 1;
      continue;
    }
    const startedAt = parseDigitsKst(row.startDate);
    const roadName = cleanText(row.roadName) || itsMessageTag(message).road;
    const drc = cleanText(row.roadDrcType);
    const id = `its-${fnv1a64([row.linkId, row.eventType, row.eventDetailType, row.startDate, row.roadDrcType, lon, lat].join('|'))}`;
    if (seen.has(id)) {
      dropped += 1;
      continue;
    }
    seen.add(id);
    entries.push({
      drc,
      sameKey: [row.roadName, row.roadNo, row.eventType, row.eventDetailType, message, row.startDate, row.endDate].map((value) => cleanText(value, 1500)).join('|'),
      incident: incident({
        id,
        kind: classified.kind,
        subtype: classified.subtype,
        title: [roadName, classified.subtype || classified.kind].filter(Boolean).join(' '),
        text: message,
        summary: readItsMessage(message),
        startedAt,
        dateOnly: isKstMidnight(startedAt),
        expectedEndAt: parseDigitsKst(row.endDate),
        updatedAt: startedAt,
        lat,
        lon,
        roadName,
        direction: itsDirection(drc),
        ...itsRoadClass(row, message),
        sources: [{ source: 'its', reportId: cleanText(row.linkId), reportedAt: startedAt, text: message }],
      }),
    });
  }
  return { incidents: foldRepeatedReports(entries), dropped };
}

/* ------------------------------------------------------------------------------------------------------------ */
/* UTIC imsOpenData                                                                                             */
/* ------------------------------------------------------------------------------------------------------------ */

const XML_ENTITIES: Readonly<Record<string, string>> = { amp: '&', lt: '<', gt: '>', quot: '"', apos: "'" };

function xmlText(value: string): string {
  return value
    .replace(/^\s*<!\[CDATA\[([\s\S]*?)\]\]>\s*$/, '$1')
    .replace(/&(?:#(\d+)|#x([0-9a-f]+)|(amp|lt|gt|quot|apos));/gi, (_all, dec: string | undefined, hex: string | undefined, name: string | undefined) =>
      name ? (XML_ENTITIES[name.toLowerCase()] ?? _all) : String.fromCodePoint(dec ? Number(dec) : parseInt(hex ?? '0', 16)));
}

/** The `<record>` rows of an imsOpenData answer as field maps. Throws when the answer is not that document. */
export function readUticRecords(xml: string): Record<string, string>[] {
  if (!/<result[\s>]/.test(xml)) throw new Error('UTIC answer is not an incident list');
  const records: Record<string, string>[] = [];
  for (const match of xml.matchAll(/<record>([\s\S]*?)<\/record>/g)) {
    const fields: Record<string, string> = {};
    for (const field of (match[1] ?? '').matchAll(/<(\w+)>([\s\S]*?)<\/\1>/g)) fields[field[1] ?? ''] = xmlText(field[2] ?? '');
    records.push(fields);
  }
  return records;
}

/** The tag in front of the headline is the agency's own class; the numeric codes agree with it on every sample. */
const UTIC_PREFIX_KIND: Readonly<Record<string, KoreaIncidentKind>> = {
  사고: '교통사고', 공사: '공사', 통제: '통제', 기상: '기상', 재난: '재난',
};
const UTIC_CODE_KIND: Readonly<Record<string, KoreaIncidentKind>> = {
  1: '교통사고', 2: '공사', 4: '기상', 5: '통제',
};

function classifyUtic(record: Record<string, string>, headline: string): { kind: KoreaIncidentKind; subtype: string } | null {
  const prefix = /^\[([^\]]+)\]/.exec(headline)?.[1];
  const kind = (prefix ? UTIC_PREFIX_KIND[prefix] : undefined) ?? (prefix ? undefined : UTIC_CODE_KIND[record.incidenteTypeCd ?? '']);
  if (!kind) return null;
  // A [사고] headline is also used for a stopped car (sub-type 8): the text says 고장.
  if (kind === '교통사고' && record.incidenteSubTypeCd === '8' && headline.includes('고장')) return { kind: '고장', subtype: '고장' };
  return { kind, subtype: '' };
}

/** UTIC incidents from the raw XML. Throws when the answer is not an incident list. */
export function parseUticIncidents(xml: string): ParsedIncidents {
  const incidents: KoreaIncident[] = [];
  const seen = new Set<string>();
  let dropped = 0;
  for (const record of readUticRecords(xml)) {
    const text = cleanText(record.incidentTitle);
    const lon = toNumber(record.locationDataX);
    const lat = toNumber(record.locationDataY);
    const classified = isKoreaPoint(lat, lon) ? classifyUtic(record, text) : null;
    const reportId = cleanText(record.incidentId, 64);
    if (!classified || !reportId || seen.has(reportId)) {
      dropped += 1;
      continue;
    }
    seen.add(reportId);
    const startedAt = parseUticTime(record.startDate);
    const updatedAt = parseUticTime(record.updateDate) || startedAt;
    const roadName = cleanText(record.roadName, 100);
    const lane = cleanText(record.lane, 60);
    incidents.push(incident({
      id: `utic-${reportId}`,
      kind: classified.kind,
      subtype: classified.subtype,
      title: [roadName, classified.subtype || classified.kind].filter(Boolean).join(' '),
      text,
      startedAt,
      // UTIC writes a works or closure start it knows only the day of as 00:00; an accident at midnight is real.
      dateOnly: isKstMidnight(startedAt) && (classified.kind === '공사' || classified.kind === '통제'),
      expectedEndAt: parseUticTime(record.endDate),
      updatedAt,
      lat,
      lon,
      roadName,
      direction: lane.endsWith('방향') ? lane : '',
      sources: [{ source: 'utic', reportId, reportedAt: updatedAt, text }],
    }));
  }
  return { incidents, dropped };
}

/* ------------------------------------------------------------------------------------------------------------ */
/* KMA earthquakes                                                                                              */
/* ------------------------------------------------------------------------------------------------------------ */

/** fcTp 3 is the confirmed domestic report, 14 the automatic early estimate. Others (foreign quakes) are left out. */
const EQK_CONFIRMED = 3;
const EQK_EARLY = 14;

interface QuakeReport {
  readonly early: boolean;
  readonly originAt: number;
  /** The origin time as KMA writes it; the incident id is made from it. */
  readonly originKey: string;
  readonly reportedAt: number;
  readonly reportId: string;
  readonly lat: number;
  readonly lon: number;
  readonly magnitude: number;
  readonly depth: number;
  readonly place: string;
  readonly intensity: string;
  readonly remark: string;
}

function kmaItems(body: unknown, label: string): unknown[] {
  const response = isRecord(body) ? body.response : undefined;
  const header = isRecord(response) ? response.header : undefined;
  if (!isRecord(header)) throw new Error(`${label} answer has no header`);
  const code = String(header.resultCode);
  // 03 is NO_DATA: an empty period, not a failure.
  if (code === '03') return [];
  if (code !== '00') throw new Error(`${label} answered with an error`);
  const content = isRecord(response) ? response.body : undefined;
  const items = isRecord(content) && isRecord(content.items) ? content.items.item : undefined;
  if (Array.isArray(items)) return items;
  if (isRecord(items)) return [items];
  return [];
}

/** Two reports are one earthquake when they are this close in origin time and place. */
export const QUAKE_MERGE_SECONDS = 120;
export const QUAKE_MERGE_KM = 100;

function quakeText(report: QuakeReport): string {
  return [
    `${report.place} 규모 ${report.magnitude}`,
    report.depth > 0 ? `깊이 ${report.depth}km` : '',
    report.intensity,
    report.remark,
  ].filter(Boolean).join(', ').replace(/\s+/g, ' ');
}

/** KMA earthquake reports of one period. An early estimate and the confirmed report of the same quake become one. */
export function parseKmaEarthquakes(body: unknown): ParsedIncidents {
  const reports: QuakeReport[] = [];
  let dropped = 0;
  for (const raw of kmaItems(body, 'KMA earthquake')) {
    const row = isRecord(raw) ? raw : {};
    const fcTp = toNumber(row.fcTp);
    const lat = toNumber(row.lat);
    const lon = toNumber(row.lon);
    const magnitude = toNumber(row.mt);
    const originAt = parseDigitsKst(row.tmEqk);
    if ((fcTp !== EQK_CONFIRMED && fcTp !== EQK_EARLY) || !isKoreaPoint(lat, lon) || !Number.isFinite(magnitude) || !originAt) {
      dropped += 1;
      continue;
    }
    reports.push({
      early: fcTp === EQK_EARLY,
      originAt,
      originKey: cleanText(row.tmEqk, 20),
      reportedAt: parseDigitsKst(row.tmFc),
      reportId: cleanText(row.tmSeq, 32),
      lat,
      lon,
      magnitude,
      depth: Number.isFinite(toNumber(row.dep)) ? toNumber(row.dep) : 0,
      place: cleanText(row.loc, 120),
      intensity: cleanText(row.inT, 200),
      remark: cleanText(row.rem, 300),
    });
  }
  const confirmed = reports.filter((report) => !report.early);
  const early = reports.filter((report) => report.early);
  const absorbedBy = new Map<QuakeReport, QuakeReport>();
  const pairs = confirmed.flatMap((c) => early.map((e) => ({
    c, e,
    seconds: Math.abs(c.originAt - e.originAt) / 1000,
    km: distanceMeters(c.lat, c.lon, e.lat, e.lon) / 1000,
  }))).filter((pair) => pair.seconds <= QUAKE_MERGE_SECONDS && pair.km <= QUAKE_MERGE_KM)
    .sort((a, b) => a.seconds - b.seconds || a.km - b.km);
  const usedConfirmed = new Set<QuakeReport>();
  for (const { c, e } of pairs) {
    if (usedConfirmed.has(c) || absorbedBy.has(e)) continue;
    usedConfirmed.add(c);
    absorbedBy.set(e, c);
  }
  const incidents: KoreaIncident[] = [];
  for (const report of reports) {
    if (report.early && absorbedBy.has(report)) continue;
    const early_ = [...absorbedBy].find(([, c]) => c === report)?.[0];
    // The id follows the early estimate when there was one, so a list that showed it keeps the same row.
    const idBase = early_?.originKey ?? report.originKey;
    const sources = [early_, report].filter((entry): entry is QuakeReport => entry !== undefined).map((entry) => ({
      source: 'kma-earthquake' as const,
      reportId: entry.reportId,
      reportedAt: entry.reportedAt,
      text: quakeText(entry),
    }));
    incidents.push(incident({
      id: `kma-eq-${idBase}`,
      kind: '지진',
      title: `${report.place} 규모 ${report.magnitude}`,
      text: quakeText(report),
      startedAt: report.originAt,
      updatedAt: Math.max(report.reportedAt, early_?.reportedAt ?? 0),
      lat: report.lat,
      lon: report.lon,
      magnitude: report.magnitude,
      level: report.early ? '조기 추정' : '확정',
      sources,
    }));
  }
  return { incidents, dropped };
}

/* ------------------------------------------------------------------------------------------------------------ */
/* KMA warnings in force                                                                                        */
/* ------------------------------------------------------------------------------------------------------------ */

/**
 * `getPwnStatus` carries the warnings in force as text in `t6`, one `o 풍랑주의보 : 구역, 구역(곳, 곳)` entry per
 * kind of warning. A longer list wraps onto lines that do not start with `o`.
 */
function warningEntries(text: string): { name: string; areas: string; line: string }[] {
  const entries: string[] = [];
  for (const line of text.split(/\r?\n/)) {
    if (/^\s*[oO○ㅇ]\s+/.test(line)) entries.push(line.replace(/^\s*[oO○ㅇ]\s+/, '').trim());
    else if (entries.length > 0 && line.trim()) entries[entries.length - 1] += ` ${line.trim()}`;
  }
  const result: { name: string; areas: string; line: string }[] = [];
  for (const entry of entries) {
    const split = entry.search(/\s:\s|:\s|\s:/);
    if (split === -1) continue;
    const name = entry.slice(0, split).replace(/\s+/g, ' ').trim();
    const areas = entry.slice(split).replace(/^\s*:\s*/, '').trim();
    if (name && areas) result.push({ name, areas, line: cleanText(entry, 1500) });
  }
  return result;
}

/** KMA warnings in force, one incident per kind of warning, placed by province where the zone names allow. */
export function parseKmaWarnings(body: unknown): ParsedIncidents {
  const incidents: KoreaIncident[] = [];
  const seen = new Set<string>();
  for (const raw of kmaItems(body, 'KMA warning')) {
    const row = isRecord(raw) ? raw : {};
    const inForce = typeof row.t6 === 'string' ? row.t6 : '';
    if (!inForce.replace(/\s+/g, '').replace(/^[oO○ㅇ]/, '').replace(/없음/, '')) continue;
    const reportedAt = parseDigitsKst(row.tmFc);
    for (const entry of warningEntries(inForce)) {
      const areaNames = splitAreaList(entry.areas);
      const { provinces, unmapped } = resolveAreas(areaNames);
      const id = `kma-wrn-${fnv1a64(entry.name)}`;
      if (seen.has(id)) continue;
      seen.add(id);
      incidents.push(incident({
        id,
        kind: '기상',
        subtype: entry.name,
        title: entry.name,
        text: entry.line,
        updatedAt: reportedAt,
        provinces,
        areaNames,
        unmappedAreas: unmapped,
        level: entry.name.endsWith('경보') ? '경보' : entry.name.endsWith('주의보') ? '주의보' : '',
        sources: [{ source: 'kma-warning', reportId: cleanText(row.tmSeq, 32), reportedAt, text: entry.line }],
      }));
    }
  }
  return { incidents, dropped: 0 };
}

/* ------------------------------------------------------------------------------------------------------------ */
/* AirKorea                                                                                                     */
/* ------------------------------------------------------------------------------------------------------------ */

const AIR_ITEMS: Readonly<Record<string, string>> = { PM10: '미세먼지(PM10)', PM25: '초미세먼지(PM2.5)' };

/** AirKorea fine-dust alerts that have not been cleared yet. */
export function parseAirKoreaAlerts(body: unknown): ParsedIncidents {
  const response = isRecord(body) ? body.response : undefined;
  const header = isRecord(response) ? response.header : undefined;
  if (!isRecord(header) || String(header.resultCode) !== '00') throw new Error('AirKorea answered with an error');
  const content = isRecord(response) ? response.body : undefined;
  const items = isRecord(content) ? content.items : undefined;
  const rows = Array.isArray(items) ? items : isRecord(items) ? [items] : [];
  const incidents: KoreaIncident[] = [];
  let dropped = 0;
  for (const raw of rows) {
    const row = isRecord(raw) ? raw : {};
    // An alert in force has clearDate '--' and clearTime ':00' (seen 2026-12-24); a cleared one has a real date.
    if (/^\d{4}-\d{2}-\d{2}$/.test(cleanText(row.clearDate))) continue;
    const district = cleanText(row.districtName, 40);
    const region = cleanText(row.moveName, 60);
    const level = cleanText(row.issueGbn, 20);
    const startedAt = parseDateAndTimeKst(row.issueDate, row.issueTime);
    const code = provinceCodeOf(district);
    if (!district || !level || !startedAt) {
      dropped += 1;
      continue;
    }
    const itemLabel = AIR_ITEMS[cleanText(row.itemCode, 10)] ?? cleanText(row.itemCode, 10);
    const area = [district, region].filter(Boolean).join(' ');
    const concentration = cleanText(row.issueVal, 10);
    const text = `${area} ${itemLabel} ${level} 발령${concentration ? ` (발령 시 ${concentration}㎍/㎥)` : ''}`;
    const sn = cleanText(row.sn, 20);
    incidents.push(incident({
      id: `air-${cleanText(row.issueDate)}-${sn || fnv1a64(text)}`,
      kind: '대기',
      subtype: itemLabel,
      title: `${itemLabel} ${level}`,
      text,
      startedAt,
      updatedAt: startedAt,
      provinces: code ? [code] : [],
      areaNames: [area],
      unmappedAreas: code ? [] : [area],
      level,
      sources: [{ source: 'airkorea', reportId: sn, reportedAt: startedAt, text }],
    }));
  }
  return { incidents, dropped };
}

/* ------------------------------------------------------------------------------------------------------------ */
/* Combining                                                                                                    */
/* ------------------------------------------------------------------------------------------------------------ */

/**
 * Samples of 2026-12-24: the ITS and UTIC copies of one incident sit at the same coordinates (0 m, 25 m at most)
 * and start within a minute of each other (UTIC rounds to the minute). The nearest look-alikes that were not the
 * same incident were 18 m away with starts nine hours apart. When in doubt: not merged.
 */
export const ROAD_MERGE_METERS = 50;
export const ROAD_MERGE_MINUTES = 5;

export interface MergedRoadIncidents {
  readonly incidents: KoreaIncident[];
  /** How many ITS reports were folded into a UTIC incident. */
  readonly merged: number;
}

function mergeRoadPair(utic: KoreaIncident, its: KoreaIncident): KoreaIncident {
  // A start that is only a day loses to one with a time; two days stay a day; two times take the earlier.
  const times = [utic, its].filter((entry) => entry.startedAt > 0);
  const precise = times.filter((entry) => !entry.dateOnly);
  const chosen = precise.length > 0 ? precise : times;
  const startedAt = chosen.length > 0 ? Math.min(...chosen.map((entry) => entry.startedAt)) : 0;
  return {
    ...utic,
    subtype: its.subtype || utic.subtype,
    startedAt,
    dateOnly: startedAt > 0 && precise.length === 0,
    expectedEndAt: utic.expectedEndAt || its.expectedEndAt,
    updatedAt: Math.max(utic.updatedAt, its.updatedAt),
    roadName: utic.roadName || its.roadName,
    direction: utic.direction || its.direction,
    roadNo: its.roadNo,
    roadClass: its.roadClass,
    summary: utic.summary || its.summary,
    stretch: its.stretch,
    sources: [...utic.sources, ...its.sources],
  };
}

/**
 * One incident per real-world event: an ITS report of the same kind at the same place and time as a UTIC one joins it.
 * Same time means within 5 minutes, or the same KST day when either side knows only the day (ITS gives some works a
 * date alone while UTIC gives the same works 09:00 or 10:00 that day: 4 such pairs in the 2026-12-24 samples).
 */
export function mergeRoadIncidents(its: readonly KoreaIncident[], utic: readonly KoreaIncident[]): MergedRoadIncidents {
  const pairs: { u: number; i: number; meters: number; minutes: number }[] = [];
  utic.forEach((u, ui) => {
    its.forEach((t, ti) => {
      if (u.kind !== t.kind || u.lat === null || u.lon === null || t.lat === null || t.lon === null) return;
      if (!u.startedAt || !t.startedAt) return;
      const minutes = Math.abs(u.startedAt - t.startedAt) / 60_000;
      const sameDay = (u.dateOnly || t.dateOnly) && kstDay(u.startedAt) === kstDay(t.startedAt);
      if (minutes > ROAD_MERGE_MINUTES && !sameDay) return;
      const meters = distanceMeters(u.lat, u.lon, t.lat, t.lon);
      if (meters <= ROAD_MERGE_METERS) pairs.push({ u: ui, i: ti, meters, minutes });
    });
  });
  pairs.sort((a, b) => a.meters - b.meters || a.minutes - b.minutes);
  const itsFor = new Map<number, number>();
  const usedIts = new Set<number>();
  for (const pair of pairs) {
    if (itsFor.has(pair.u) || usedIts.has(pair.i)) continue;
    itsFor.set(pair.u, pair.i);
    usedIts.add(pair.i);
  }
  const incidents = [
    ...utic.map((u, ui) => {
      const partner = its[itsFor.get(ui) ?? -1];
      return partner ? mergeRoadPair(u, partner) : u;
    }),
    ...its.filter((_t, ti) => !usedIts.has(ti)),
  ];
  return { incidents, merged: itsFor.size };
}

/** An incident whose agency-given end has passed. One with no end is still going: the feeds only list live reports. */
export function isExpired(entry: KoreaIncident, now: number): boolean {
  return entry.expectedEndAt > 0 && entry.expectedEndAt < now;
}

/** Newest first: by when it started, or when it was last reported for a warning that has no start. */
export function sortIncidents(list: readonly KoreaIncident[]): KoreaIncident[] {
  const stamp = (entry: KoreaIncident) => entry.startedAt || entry.updatedAt;
  return [...list].sort((a, b) => stamp(b) - stamp(a) || a.id.localeCompare(b.id));
}
