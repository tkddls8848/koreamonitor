/** The pure part of the 구경 screen: the address, the order and grouping of places, the auto tour's timing and the weather words. */
import { PLACES, type PlaceGroup, type TourPlace } from './tour-places.ts';

export type Mode = 'incidents' | 'tour' | 'stats';

export interface Route {
  readonly mode: Mode;
  readonly placeId: string | null;
}

/** `#tour` and `#tour=<place id>` open the 구경 screen, `#stats…` the 지역 통계 one; everything else is the incident screen. */
export function parseRoute(hash: string): Route {
  if (/^#stats(?:=|$)/.test(hash)) return { mode: 'stats', placeId: null };
  const match = /^#tour(?:=([a-z0-9-]*))?$/.exec(hash);
  if (!match) return { mode: 'incidents', placeId: null };
  return { mode: 'tour', placeId: match[1] || null };
}

export function findPlace(id: string | null): TourPlace | null {
  return PLACES.find((place) => place.id === id) ?? null;
}

export function placesIn(group: PlaceGroup): TourPlace[] {
  return PLACES.filter((place) => place.group === group);
}

/** The places the map shows: those of the groups switched on, in list order (neighbouring regions are neighbours). */
export function shownPlaces(groups: ReadonlySet<PlaceGroup>): TourPlace[] {
  return PLACES.filter((place) => groups.has(place.group));
}

/**
 * The next shown place `step` away from `place`, wrapping around; null when nothing is shown. `place` itself need not be
 * shown (its group was just switched off).
 */
export function neighbour(place: TourPlace, step: 1 | -1, shown: readonly TourPlace[]): TourPlace | null {
  if (shown.length === 0) return null;
  const start = PLACES.indexOf(place);
  for (let offset = 1; offset <= PLACES.length; offset += 1) {
    const candidate = PLACES[(start + step * offset + PLACES.length * offset) % PLACES.length] as TourPlace;
    if (shown.includes(candidate)) return candidate;
  }
  return null;
}

export interface ScreenPoint {
  readonly id: string;
  readonly x: number;
  readonly y: number;
}

export interface Cluster {
  readonly ids: readonly string[];
  readonly x: number;
  readonly y: number;
}

/** Merges points until no two marks are closer than `gap` pixels, so every mark stays a target of its own. */
export function clusterPoints(points: readonly ScreenPoint[], gap: number): Cluster[] {
  const clusters = points.map((point) => ({ ids: [point.id], x: point.x, y: point.y }));
  for (;;) {
    let best: [number, number] | null = null;
    let bestDistance = gap;
    for (let i = 0; i < clusters.length; i += 1) {
      for (let j = i + 1; j < clusters.length; j += 1) {
        const distance = Math.hypot(clusters[i]!.x - clusters[j]!.x, clusters[i]!.y - clusters[j]!.y);
        if (distance < bestDistance) {
          best = [i, j];
          bestDistance = distance;
        }
      }
    }
    if (!best) return clusters;
    const [first] = clusters.splice(best[1], 1) as [(typeof clusters)[number]];
    const into = clusters[best[0]]!;
    const total = into.ids.length + first.ids.length;
    into.x = (into.x * into.ids.length + first.x * first.ids.length) / total;
    into.y = (into.y * into.ids.length + first.y * first.ids.length) / total;
    into.ids.push(...first.ids);
  }
}

/** Where each of `count` marks that share a spot goes, as pixel offsets from it: a ring wide enough to keep them apart. */
export function fanOffsets(count: number, gap: number): Array<readonly [number, number]> {
  if (count < 2) return [[0, 0]];
  const radius = Math.max(gap * 0.7, (count * gap) / (2 * Math.PI) + 4);
  return Array.from({ length: count }, (_, index) => {
    const angle = (index / count) * 2 * Math.PI - Math.PI / 2;
    return [Math.round(radius * Math.cos(angle)), Math.round(radius * Math.sin(angle))] as const;
  });
}

export const DWELL_MS = 60_000;
/** How long an off place stays on screen during the auto tour; also keeps camera lookups apart. */
export const SKIP_MS = 4_000;

export type Playback = 'connecting' | 'live' | 'off';

export interface AutoTourHooks {
  /** Go to the next place (and report it with arrived(false)). */
  readonly advance: () => void;
  /** A whole round had nothing live: the auto tour has stopped itself. */
  readonly gaveUp: () => void;
  /** How many places a round has. */
  readonly size: () => number;
}

/**
 * 자동으로 둘러보기: 60 seconds on a place once playback is confirmed, a short stay on one that is off, and a stop after
 * a round with nothing live. A place the viewer picked is never skipped.
 */
export class AutoTour {
  private enabled = false;
  private manual = true;
  private playback: Playback = 'connecting';
  private misses = 0;
  private timer: ReturnType<typeof setTimeout> | undefined;

  constructor(private readonly hooks: AutoTourHooks, private readonly dwellMs = DWELL_MS, private readonly skipMs = SKIP_MS) {}

  get on(): boolean {
    return this.enabled;
  }

  setOn(on: boolean): void {
    this.stop();
    this.enabled = on;
    this.misses = 0;
    // Turned on while looking at an off place: the viewer asked to move along.
    if (on && this.playback === 'off') this.manual = false;
    this.schedule();
  }

  /** A new place is being opened. */
  arrived(manual: boolean): void {
    this.stop();
    this.manual = manual;
    this.playback = 'connecting';
    if (manual) this.misses = 0;
  }

  report(playback: Playback): void {
    if (playback === this.playback) return;
    const previous = this.playback;
    this.playback = playback;
    // A player that reconnects for a moment does not restart the count of a place that was already confirmed.
    if (playback === 'connecting') return;
    if (playback === 'live') this.misses = 0;
    if (playback === 'off' || previous === 'off') this.stop();
    if (this.timer === undefined) this.schedule();
  }

  /** Ends the running timer (the page is hidden or the screen is left); the next report starts it again. */
  stop(): void {
    clearTimeout(this.timer);
    this.timer = undefined;
  }

  private schedule(): void {
    if (!this.enabled) return;
    if (this.playback === 'live') {
      this.timer = setTimeout(() => this.hooks.advance(), this.dwellMs);
      return;
    }
    if (this.playback !== 'off' || this.manual) return;
    this.misses += 1;
    if (this.misses >= this.hooks.size()) {
      this.enabled = false;
      this.hooks.gaveUp();
      return;
    }
    this.timer = setTimeout(() => this.hooks.advance(), this.skipMs);
  }
}

/** WMO weather interpretation codes, as Open-Meteo lists them. */
export function weatherText(code: number): string {
  if (code === 0) return '맑음';
  if (code === 1) return '대체로 맑음';
  if (code === 2) return '구름 조금';
  if (code === 3) return '흐림';
  if (code === 45 || code === 48) return '안개';
  if (code >= 51 && code <= 55) return '이슬비';
  if (code === 56 || code === 57) return '어는 이슬비';
  if (code >= 61 && code <= 65) return code === 65 ? '강한 비' : '비';
  if (code === 66 || code === 67) return '어는 비';
  if (code >= 71 && code <= 77) return code === 75 ? '많은 눈' : '눈';
  if (code >= 80 && code <= 82) return '소나기';
  if (code === 85 || code === 86) return '소낙눈';
  if (code >= 95) return '뇌우';
  return '';
}

export function temperatureText(celsius: number): string {
  const rounded = Math.round(celsius);
  return `${rounded === 0 ? 0 : rounded}°`;
}
