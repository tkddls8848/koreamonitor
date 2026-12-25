/**
 * The 구경 screen: a map of the places, and one of them at a time as a large live video with its weather and the time.
 * Only the place the viewer stops on is opened, and leaving the screen, the tab or the place ends the video and every
 * timer. Design:
 * docs/superpowers/specs/2026-12-25-tour-mode-design.md.
 */
import { safeStorageGet, safeStorageSet } from '@/utils/safe-storage';

import { fetchPlaceWeather } from './api.ts';
import { el, fill } from './dom.ts';
import { formatKstClock } from './model.ts';
import { groupIcon, TourMap } from './tour-map.ts';
import { AutoTour, findPlace, neighbour, shownPlaces, temperatureText, weatherText } from './tour-model.ts';
import { OFFICIAL_SITES, PLACE_GROUPS, PLACES, type PlaceGroup, type TourPlace } from './tour-places.ts';
import { TourPlayer, type TourStatus } from './tour-player.ts';

/** A place is opened once the viewer has stayed on it this long, so quick previous/next presses look up only one camera. */
export const SETTLE_MS = 700;
const WEATHER_REFRESH_MS = 10 * 60_000;
const CLOCK_MS = 5_000;
const PLACE_KEY = 'korea-monitor-tour-place';
const GROUPS_KEY = 'korea-monitor-tour-groups';
const PROVINCES_URL = '/data/korea-provinces.geojson';
const HINT = '표시된 곳을 누르면 지금 풍경이 나옵니다';

/** The groups left switched on last time; both when nothing was stored. */
function storedGroups(): Set<PlaceGroup> {
  const stored = safeStorageGet(GROUPS_KEY);
  return new Set(stored === null ? PLACE_GROUPS : PLACE_GROUPS.filter((group) => stored.split(',').includes(group)));
}

function byId<T extends HTMLElement>(id: string): T {
  const node = document.getElementById(id);
  if (!node) throw new Error(`missing #${id}`);
  return node as T;
}

export interface TourOptions {
  /** The shown place changed, for the address bar. */
  readonly onPlace: (id: string) => void;
}

export class TourScreen {
  private active = false;
  private built = false;
  private place: TourPlace | null = null;
  private manual = true;
  private muted = true;
  private openTimer: number | undefined;
  private clockTimer: number | undefined;
  private weatherTimer: number | undefined;
  private weatherRequest: AbortController | null = null;
  private player: TourPlayer | null = null;
  private map: TourMap | null = null;
  private provinces: unknown = null;
  private tilesFailing = false;
  private readonly groups = storedGroups();
  private readonly auto = new AutoTour({
    advance: () => this.step(1, false),
    gaveUp: () => this.renderAuto('켜진 영상이 없어 자동 둘러보기를 멈췄습니다.'),
    size: () => shownPlaces(this.groups).length,
  });
  private readonly onKey = (event: KeyboardEvent) => this.handleKey(event);
  private readonly onVisibility = () => this.handleVisibility();

  constructor(private readonly options: TourOptions) {}

  /** Shows the screen at `placeId`, or where the viewer last was. */
  show(placeId: string | null): void {
    this.build();
    const wanted = findPlace(placeId);
    if (this.active) {
      if (wanted && wanted !== this.place) {
        this.showGroup(wanted.group);
        this.go(wanted, true);
      }
      else if (this.place) this.options.onPlace(this.place.id);
      return;
    }
    this.active = true;
    byId('tour').hidden = false;
    document.addEventListener('keydown', this.onKey);
    document.addEventListener('visibilitychange', this.onVisibility);
    this.startClock();
    this.openMap();
    if (wanted) this.showGroup(wanted.group);
    // The map opens on the whole country, so the first place is lit there without moving the view.
    this.go(wanted ?? this.place ?? findPlace(safeStorageGet(PLACE_KEY)) ?? shownPlaces(this.groups)[0] ?? (PLACES[0] as TourPlace), true, false);
  }

  /** Leaves the screen: the video, the lookup and every timer end. */
  hide(): void {
    if (!this.active) return;
    this.active = false;
    byId('tour').hidden = true;
    document.removeEventListener('keydown', this.onKey);
    document.removeEventListener('visibilitychange', this.onVisibility);
    this.halt();
    this.auto.setOn(false);
    this.renderAuto('');
    this.map?.destroy();
    this.map = null;
  }

  private openMap(): void {
    const container = byId('tour-map');
    this.tilesFailing = false;
    this.map = TourMap.create(container, {
      onSelect: (place) => this.go(place, true),
      onBasemapProblem: (problem) => {
        this.tilesFailing = problem;
        this.renderMapNote();
      },
    });
    this.renderFilters();
    if (!this.map) return;
    this.map.setPlaces(shownPlaces(this.groups));
    void this.loadProvinces();
  }

  /** The province outlines, which keep the marks on a country when the tiles do not arrive. */
  private async loadProvinces(): Promise<void> {
    try {
      if (!this.provinces) {
        const response = await fetch(PROVINCES_URL, { signal: AbortSignal.timeout(20_000) });
        if (!response.ok) return;
        this.provinces = await response.json();
      }
      this.map?.setProvinces(this.provinces);
    } catch {
      // The tiles still draw the country; only the fallback outlines are missing.
    }
  }

  private showGroup(group: PlaceGroup): void {
    if (!this.groups.has(group)) this.setGroup(group, true);
  }

  private setGroup(group: PlaceGroup, on: boolean): void {
    if (on) this.groups.add(group);
    else this.groups.delete(group);
    safeStorageSet(GROUPS_KEY, [...this.groups].join(','));
    const input = byId('tour-filters').querySelector<HTMLInputElement>(`input[data-group="${group}"]`);
    if (input) input.checked = on;
    this.map?.setPlaces(shownPlaces(this.groups));
    this.renderFilters();
  }

  private renderFilters(): void {
    const none = shownPlaces(this.groups).length === 0;
    byId<HTMLButtonElement>('tour-prev').disabled = none;
    byId<HTMLButtonElement>('tour-next').disabled = none;
    this.renderMapNote();
    if (!this.map) this.renderPlaceList();
  }

  private renderMapNote(): void {
    const none = shownPlaces(this.groups).length === 0;
    byId('tour-hint').textContent = none ? '동네와 관광지를 모두 꺼서 표시할 곳이 없습니다' : HINT;
    const note = byId('tour-map-note');
    note.textContent = this.tilesFailing ? '배경 지도를 받지 못해 시도 경계 위에 표시합니다.' : '';
    note.hidden = !this.tilesFailing;
  }

  /** Without WebGL there is no map: the places are listed where it would be. */
  private renderPlaceList(): void {
    fill(byId('tour-map'), el('ul', { class: 'kr-tour-fallback' }, ...shownPlaces(this.groups).map((place) => {
      const button = el('button', { class: 'kr-tour-btn', text: `${place.name} (${place.group})`, attrs: { type: 'button' }, data: { id: place.id } });
      button.addEventListener('click', () => this.go(place, true));
      return el('li', {}, button);
    })));
  }

  private build(): void {
    if (this.built) return;
    this.built = true;
    this.player = new TourPlayer(byId('tour-frame'), {
      onStatus: (status) => this.onStatus(status),
      onMuted: (muted) => this.renderSound(muted),
      onSound: (available) => { byId('tour-sound').hidden = !available; },
    });
    byId('tour-prev').addEventListener('click', () => this.step(-1, true));
    byId('tour-next').addEventListener('click', () => this.step(1, true));
    byId('tour-auto').addEventListener('click', () => {
      this.auto.setOn(!this.auto.on);
      this.renderAuto('');
    });
    byId('tour-sound').addEventListener('click', () => {
      this.player?.setMuted(!this.muted);
      this.renderSound(!this.muted);
    });
    const full = byId('tour-full');
    full.hidden = !document.fullscreenEnabled;
    full.addEventListener('click', () => { void byId('tour-stage').requestFullscreen().catch(() => {}); });
    fill(byId('tour-filters'), ...PLACE_GROUPS.map((group) => {
      const input = el('input', { attrs: { type: 'checkbox' }, data: { group } });
      input.checked = this.groups.has(group);
      input.addEventListener('change', () => this.setGroup(group, input.checked));
      return el('label', { class: 'kr-switch', data: { group } }, input,
        el('span', { class: 'kr-track', attrs: { 'aria-hidden': 'true' } }),
        el('span', { class: 'kr-tm-dot' }, groupIcon(group)),
        el('span', { class: 'kr-switch-text', text: group }));
    }));
    byId('tour-zoom-in').addEventListener('click', () => this.map?.zoomBy(1));
    byId('tour-zoom-out').addEventListener('click', () => this.map?.zoomBy(-1));
    byId('tour-zoom-all').addEventListener('click', () => this.map?.showAll());
    const link = (text: string, href: string) => el('a', { text, attrs: { href, target: '_blank', rel: 'noopener noreferrer' } });
    fill(byId('tour-official'), ...OFFICIAL_SITES.map((site) => el('li', {},
      link(site.name, site.url),
      site.policyUrl ? link('저작권정책', site.policyUrl) : null,
      el('span', { text: site.places }),
    )));
  }

  private step(step: 1 | -1, manual: boolean): void {
    const next = this.place ? neighbour(this.place, step, shownPlaces(this.groups)) : null;
    if (next) this.go(next, manual);
  }

  private go(place: TourPlace, manual: boolean, bring = true): void {
    this.halt();
    this.place = place;
    this.manual = manual;
    this.muted = true;
    this.auto.arrived(manual);
    safeStorageSet(PLACE_KEY, place.id);
    this.options.onPlace(place.id);
    this.renderPlace(place);
    this.map?.setCurrent(place, bring);
    this.onStatus({ phase: 'connecting' });
    if (document.hidden) return;
    this.startClock();
    this.openTimer = window.setTimeout(() => {
      this.player?.open(place);
      this.loadWeather(place);
    }, SETTLE_MS);
  }

  /** Ends the video, the pending open, the weather request and the timers. */
  private halt(): void {
    window.clearTimeout(this.openTimer);
    window.clearTimeout(this.weatherTimer);
    window.clearInterval(this.clockTimer);
    this.clockTimer = undefined;
    this.weatherRequest?.abort();
    this.weatherRequest = null;
    this.auto.stop();
    this.player?.close();
  }

  private handleVisibility(): void {
    if (document.hidden) this.halt();
    else if (this.place) this.go(this.place, this.manual, false);
  }

  private handleKey(event: KeyboardEvent): void {
    if (event.altKey || event.ctrlKey || event.metaKey || event.shiftKey) return;
    if (event.key !== 'ArrowLeft' && event.key !== 'ArrowRight') return;
    event.preventDefault();
    this.step(event.key === 'ArrowRight' ? 1 : -1, true);
  }

  private startClock(): void {
    if (this.clockTimer !== undefined) return;
    const tick = () => { byId('tour-clock').textContent = formatKstClock(Date.now()); };
    tick();
    this.clockTimer = window.setInterval(tick, CLOCK_MS);
  }

  private loadWeather(place: TourPlace): void {
    const request = new AbortController();
    this.weatherRequest = request;
    const current = () => this.weatherRequest === request;
    const failed = () => { byId('tour-weather').textContent = '받지 못했습니다'; };
    fetchPlaceWeather(place.lat, place.lon, request.signal).then((weather) => {
      if (!current()) return;
      if (!weather.available) {
        failed();
        return;
      }
      byId('tour-weather').textContent = `${temperatureText(weather.temperatureC)} ${weatherText(weather.weatherCode)}`.trim();
      byId('tour-sunrise').textContent = formatKstClock(weather.sunriseAt);
      byId('tour-sunset').textContent = formatKstClock(weather.sunsetAt);
    }).catch(() => {
      if (current()) failed();
    }).finally(() => {
      if (current()) this.weatherTimer = window.setTimeout(() => this.loadWeather(place), WEATHER_REFRESH_MS);
    });
  }

  private renderPlace(place: TourPlace): void {
    byId('tour-name').textContent = place.name;
    byId('tour-region').textContent = place.estimated ? `${place.region} (위치는 어림)` : place.region;
    byId('tour-sees').textContent = place.sees;
    fill(byId('tour-provider'), el('a', { text: place.provider, attrs: { href: place.officialUrl, target: '_blank', rel: 'noopener noreferrer' } }));
    byId('tour-weather').textContent = '불러오는 중';
    byId('tour-sunrise').textContent = '';
    byId('tour-sunset').textContent = '';
    this.renderSound(true);
    this.renderAuto('');
  }

  private onStatus(status: TourStatus): void {
    const state = byId('tour-state');
    state.dataset.phase = status.phase;
    // "실시간" is written only when the player has confirmed live playback.
    state.textContent = { connecting: '연결 중', live: '실시간', unverified: '실시간인지 확인 못 함', off: '꺼져 있음' }[status.phase];
    const notice = byId('tour-notice');
    // A notice only ever stands where the player was removed; it never covers a player.
    notice.hidden = status.phase !== 'off';
    if (status.phase === 'off') {
      const retry = el('button', { class: 'kr-retry', text: '다시 시도', attrs: { type: 'button' } });
      retry.addEventListener('click', () => { if (this.place) this.go(this.place, true); });
      const next = el('button', { class: 'kr-retry', text: '다음 장소', attrs: { type: 'button' } });
      next.addEventListener('click', () => this.step(1, true));
      fill(notice, el('strong', { text: '이 영상은 지금 꺼져 있습니다' }), el('p', { text: status.reason }), el('div', { class: 'kr-fail-actions' }, retry, next));
    } else {
      fill(notice);
    }
    this.auto.report(status.phase === 'live' ? 'live' : status.phase === 'connecting' ? 'connecting' : 'off');
  }

  private renderSound(muted: boolean): void {
    this.muted = muted;
    const button = byId('tour-sound');
    button.textContent = muted ? '소리 켜기' : '소리 끄기';
    button.setAttribute('aria-pressed', String(!muted));
  }

  private renderAuto(message: string): void {
    byId('tour-auto').setAttribute('aria-pressed', String(this.auto.on));
    const note = byId('tour-auto-note');
    note.textContent = message || (this.auto.on ? '재생되는 장소마다 60초씩 보여 주고 다음으로 넘어갑니다.' : '');
    note.hidden = note.textContent === '';
  }
}
