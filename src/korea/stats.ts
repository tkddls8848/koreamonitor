/**
 * The 지역 통계 screen: an indicator painted on a map of the regions, their ranking, one region in detail and what is
 * happening there now. The map, the list and the detail always show the same indicator and period. Leaving the screen
 * ends every timer and request and releases the map.
 * Design: docs/superpowers/specs/2026-12-25-region-stats-design.md.
 */
import { safeStorageGet, safeStorageSet } from '@/utils/safe-storage';

import { cityOf, KOREA_CITIES } from '../../shared/korea-regions.ts';
import {
  fetchIncidents,
  fetchRegionIndicators,
  fetchRegionProfile,
  fetchRegionStats,
  type GetRegionProfileResponse,
  type GetRegionStatsResponse,
  type KoreaIncident,
  type ListRegionIndicatorsResponse,
} from './api.ts';
import { el, fill } from './dom.ts';
import type { ProvinceShape } from './geo.ts';
import { headline } from './model.ts';
import { renderChart } from './stats-chart.ts';
import { StatsMap, type RegionPaint } from './stats-map.ts';
import {
  attributionOf,
  colorKey,
  compareText,
  countText,
  DEFAULT_INDICATOR,
  formatNumber,
  fullName,
  hasValue,
  isInside,
  isKosis,
  isSido,
  legendSteps,
  listName,
  makeScale,
  NATION,
  peerCodes,
  periodDetail,
  periodText,
  placeOf,
  pointText,
  provinceCodeOf,
  rankRegions,
  readRegionShapes,
  regionName,
  searchRegions,
  shapesOf,
  sidoName,
  sidoOf,
  sidoShort,
  statsHash,
  statusNotice,
  valueText,
  type Scale,
  type StatsAddress,
} from './stats-model.ts';
import { PLACES } from './tour-places.ts';

type Indicator = ListRegionIndicatorsResponse['indicators'][number];
type Series = GetRegionStatsResponse['regions'][number];

const INDICATOR_KEY = 'korea-monitor-stats-indicator';
const PLAY_MS = 900;
const REFRESH_POLL_MS = 30_000;
const INCIDENT_POLL_MS = 2 * 60_000;
const SHOWN_INCIDENTS = 5;

export interface StatsOptions {
  /** The shown indicator or region changed; `push` adds a history entry, so back returns to the last region. */
  readonly onAddress: (hash: string, push: boolean) => void;
  readonly onOpenPlace: (id: string) => void;
  readonly onOpenIncident: (id: string) => void;
  readonly onOpenProvince: (provinceCode: string) => void;
}

interface Loaded {
  readonly stats: GetRegionStatsResponse;
  readonly series: ReadonlyMap<string, Series>;
  /** Fixed for the indicator, so the legend does not change while the months play. */
  readonly scales: { readonly sido: Scale; readonly sgg: Scale };
}

interface Boundaries {
  readonly sido: ProvinceShape[];
  readonly sgg: ProvinceShape[];
  readonly attribution: string;
}

function byId<T extends HTMLElement>(id: string): T {
  const node = document.getElementById(id);
  if (!node) throw new Error(`missing #${id}`);
  return node as T;
}

function prepare(stats: GetRegionStatsResponse, indicator: Indicator): Loaded {
  const series = new Map(stats.regions.map((entry) => [entry.code, entry]));
  if (stats.nation) series.set(NATION, stats.nation);
  const scale = (view: 'sido' | 'all') => makeScale(
    peerCodes(view, indicator.cityLevel).flatMap((code) => (series.get(code)?.points ?? []).filter((point) => point.state === 'value').map((point) => point.value)),
    indicator.kind === 'change',
  );
  return { stats, series, scales: { sido: scale('sido'), sgg: scale('all') } };
}

export class StatsScreen {
  private active = false;
  private built = false;
  private indicatorId = DEFAULT_INDICATOR;
  private code = NATION;
  /** The whole country in 시군구. */
  private all = false;
  /** The period on screen; '' is the newest. */
  private period = '';
  private list: ListRegionIndicatorsResponse | null = null;
  private readonly cache = new Map<string, Loaded>();
  private readonly profiles = new Map<string, GetRegionProfileResponse>();
  private boundaries: Boundaries | null = null;
  private incidents: KoreaIncident[] | null = null;
  private incidentsFailed = false;
  private map: StatsMap | null = null;
  private failed = false;
  private session = new AbortController();
  private playTimer: number | undefined;
  private refreshTimer: number | undefined;
  private incidentTimer: number | undefined;
  private readonly onVisibility = () => { if (document.hidden) this.stopPlaying(); };

  constructor(private readonly options: StatsOptions) {}

  show(address: StatsAddress): void {
    this.build();
    const before = `${this.indicatorId}/${this.code}`;
    const plain = address.indicator === null && address.code === null;
    this.indicatorId = address.indicator ?? (this.active ? this.indicatorId : safeStorageGet(INDICATOR_KEY) ?? DEFAULT_INDICATOR);
    if (!plain) this.code = address.code ?? NATION;
    if (this.active) {
      if (before !== `${this.indicatorId}/${this.code}`) {
        this.stopPlaying();
        this.render();
        void this.load();
      }
      this.options.onAddress(statsHash(this.indicatorId, this.code), false);
      return;
    }
    this.active = true;
    this.session = new AbortController();
    byId('stats').hidden = false;
    document.addEventListener('visibilitychange', this.onVisibility);
    this.options.onAddress(statsHash(this.indicatorId, this.code), false);
    this.render();
    // Back on the tab: a month published since the last visit is asked about.
    if (this.list) void this.checkForNewer();
    void this.load();
    void this.loadIncidents();
  }

  hide(): void {
    if (!this.active) return;
    this.active = false;
    byId('stats').hidden = true;
    document.removeEventListener('visibilitychange', this.onVisibility);
    this.stopPlaying();
    window.clearTimeout(this.refreshTimer);
    window.clearTimeout(this.incidentTimer);
    this.session.abort();
    this.map?.destroy();
    this.map = null;
  }

  /* ---------------------------------------------------------------------------------------------------------- */
  /* Loading                                                                                                    */
  /* ---------------------------------------------------------------------------------------------------------- */

  private async load(): Promise<void> {
    const { signal } = this.session;
    this.failed = false;
    void this.loadBoundaries();
    try {
      if (!this.list) {
        this.list = await fetchRegionIndicators(signal);
        this.schedulePoll();
      }
      this.render();
      if (!this.list.indicators.some((entry) => entry.id === this.indicatorId)) {
        this.indicatorId = DEFAULT_INDICATOR;
        this.options.onAddress(statsHash(this.indicatorId, this.code), false);
      }
      const indicator = this.indicator;
      if (indicator && !this.cache.has(indicator.id)) this.cache.set(indicator.id, prepare(await fetchRegionStats(indicator.id, signal), indicator));
    } catch {
      if (signal.aborted) return;
      this.failed = true;
    }
    if (signal.aborted) return;
    this.render();
    void this.loadProfile();
  }

  /** The profile of the picked region; for the nation, any region's answer carries the national figures. */
  private async loadProfile(): Promise<void> {
    const code = this.code === NATION ? '11' : this.code;
    if (this.profiles.has(code) || !this.list) return;
    const { signal } = this.session;
    try {
      const profile = await fetchRegionProfile(code, signal);
      if (signal.aborted) return;
      this.profiles.set(code, profile);
    } catch {
      return;
    }
    this.renderDetail();
  }

  private async loadBoundaries(): Promise<void> {
    if (this.boundaries) {
      this.mountMap();
      return;
    }
    const { signal } = this.session;
    try {
      const [sido, sgg] = await Promise.all(['/data/korea-sido.json', '/data/korea-sgg.json'].map(async (url) => {
        const response = await fetch(url, { signal });
        if (!response.ok) throw new Error(String(response.status));
        return response.json() as Promise<unknown>;
      }));
      this.boundaries = { sido: readRegionShapes(sido, 'sido'), sgg: readRegionShapes(sgg, 'sgg'), attribution: attributionOf(sgg) };
    } catch {
      if (!signal.aborted) byId('st-map-note').hidden = false;
      return;
    }
    if (!signal.aborted) this.mountMap();
  }

  private mountMap(): void {
    if (!this.boundaries || this.map) return;
    byId('st-map-note').hidden = true;
    byId('st-attribution').textContent = `지도 경계: ${this.boundaries.attribution}`;
    this.map = new StatsMap(byId('st-map'), this.boundaries.sido, this.boundaries.sgg, (code) => this.select(code));
    this.render();
  }

  private async loadIncidents(): Promise<void> {
    const { signal } = this.session;
    window.clearTimeout(this.incidentTimer);
    try {
      const list = await fetchIncidents(signal);
      this.incidents = list.incidents;
      this.incidentsFailed = false;
    } catch {
      if (signal.aborted) return;
      this.incidentsFailed = true;
    }
    if (signal.aborted) return;
    this.renderDetail();
    this.incidentTimer = window.setTimeout(() => void this.loadIncidents(), INCIDENT_POLL_MS);
  }

  /** While the server is fetching a newer month, ask again; take the new data when it has arrived. */
  private schedulePoll(): void {
    window.clearTimeout(this.refreshTimer);
    if (!this.list?.status?.refreshing && !this.list?.indicators.some((entry) => entry.fetchState === 'refreshing')) return;
    this.refreshTimer = window.setTimeout(() => void this.checkForNewer(), REFRESH_POLL_MS);
  }

  private async checkForNewer(): Promise<void> {
    const { signal } = this.session;
    try {
      const list = await fetchRegionIndicators(signal);
      if (signal.aborted) return;
      const shape = (answer: ListRegionIndicatorsResponse | null) => answer?.indicators.map((entry) => `${entry.periods.join()} ${entry.fetchState}`).join('|');
      const changed = list.status?.latestMonth !== this.list?.status?.latestMonth || (this.list?.status?.refreshing && !list.status?.refreshing)
        || shape(list) !== shape(this.list);
      this.list = list;
      if (changed) {
        this.cache.clear();
        this.profiles.clear();
        void this.load();
      }
      this.renderNotice();
    } catch {
      if (signal.aborted) return;
    }
    this.schedulePoll();
  }

  private retry(): void {
    this.list = null;
    this.cache.clear();
    this.profiles.clear();
    void this.load();
    void this.loadIncidents();
  }

  /* ---------------------------------------------------------------------------------------------------------- */
  /* What is on screen                                                                                          */
  /* ---------------------------------------------------------------------------------------------------------- */

  private get indicator(): Indicator | undefined {
    return this.list?.indicators.find((entry) => entry.id === this.indicatorId);
  }

  private get loaded(): Loaded | undefined {
    return this.cache.get(this.indicatorId);
  }

  private get view(): 'sido' | 'all' | string {
    if (this.all) return 'all';
    return this.code === NATION ? 'sido' : sidoOf(this.code);
  }

  private get periods(): readonly string[] {
    return this.loaded?.stats.periods ?? [];
  }

  private get index(): number {
    const at = this.periods.indexOf(this.period);
    return at >= 0 ? at : this.periods.length - 1;
  }

  private select(code: string): void {
    if (code === this.code) return;
    this.code = code;
    this.options.onAddress(statsHash(this.indicatorId, code), true);
    this.render();
    void this.loadProfile();
  }

  private choose(id: string): void {
    if (id === this.indicatorId) return;
    this.stopPlaying();
    this.indicatorId = id;
    safeStorageSet(INDICATOR_KEY, id);
    this.options.onAddress(statsHash(id, this.code), false);
    this.render();
    void this.load();
  }

  private setAll(on: boolean): void {
    this.all = on;
    this.render();
  }

  private setIndex(index: number): void {
    this.period = index >= this.periods.length - 1 ? '' : this.periods[index] ?? '';
    this.renderData();
  }

  private togglePlay(): void {
    if (this.playTimer !== undefined) {
      this.stopPlaying();
      return;
    }
    if (this.periods.length < 2) return;
    if (this.index >= this.periods.length - 1) this.setIndex(0);
    this.playTimer = window.setInterval(() => {
      this.setIndex(this.index + 1);
      if (this.index >= this.periods.length - 1) this.stopPlaying();
    }, PLAY_MS);
    this.renderTime();
  }

  private stopPlaying(): void {
    if (this.playTimer === undefined) return;
    window.clearInterval(this.playTimer);
    this.playTimer = undefined;
    if (this.built) this.renderTime();
  }

  /* ---------------------------------------------------------------------------------------------------------- */
  /* Rendering                                                                                                  */
  /* ---------------------------------------------------------------------------------------------------------- */

  private build(): void {
    if (this.built) return;
    this.built = true;
    const button = (id: string, text: string, onClick: () => void, attrs: Record<string, string> = {}) => {
      const node = el('button', { class: 'kr-tour-btn', text, attrs: { type: 'button', id, ...attrs } });
      node.addEventListener('click', onClick);
      return node;
    };
    const select = el('select', { attrs: { id: 'st-select', 'aria-label': '지표 고르기' } });
    select.addEventListener('change', () => this.choose(select.value));
    const search = el('input', { attrs: { id: 'st-search', type: 'search', placeholder: '시도·시군구 이름 검색', autocomplete: 'off', 'aria-label': '지역 이름 검색', 'aria-controls': 'st-results' } });
    search.addEventListener('input', () => this.renderSearch());
    search.addEventListener('keydown', (event) => {
      if (event.key === 'Enter') {
        event.preventDefault();
        byId('st-results').querySelector<HTMLButtonElement>('button')?.click();
      } else if (event.key === 'ArrowDown') {
        event.preventDefault();
        byId('st-results').querySelector<HTMLButtonElement>('button')?.focus();
      } else if (event.key === 'Escape') this.closeSearch();
    });
    const results = el('ul', { class: 'kr-st-results', attrs: { id: 'st-results', 'aria-label': '검색 결과' } });
    results.hidden = true;
    results.addEventListener('keydown', (event) => {
      const items = [...results.querySelectorAll('button')];
      const at = items.indexOf(document.activeElement as HTMLButtonElement);
      if (event.key === 'ArrowDown' || event.key === 'ArrowUp') {
        event.preventDefault();
        const next = at + (event.key === 'ArrowDown' ? 1 : -1);
        if (next < 0) search.focus();
        else items[next]?.focus();
      } else if (event.key === 'Escape') {
        this.closeSearch();
        search.focus();
      }
    });
    const slider = el('input', { attrs: { id: 'st-slider', type: 'range', min: 0, step: 1, 'aria-label': '시점' } });
    slider.addEventListener('input', () => {
      this.stopPlaying();
      this.setIndex(Number(slider.value));
    });

    fill(byId('stats'),
      el('div', { class: 'kr-st-notice', attrs: { id: 'st-notice', role: 'status' } }),
      el('div', { class: 'kr-st-layout' },
        el('section', { class: 'kr-st-control', attrs: { 'aria-label': '지표와 지역 찾기' } },
          el('div', { class: 'kr-st-search' }, search, results),
          select,
          el('div', { class: 'kr-st-indicators', attrs: { id: 'st-indicators', role: 'radiogroup', 'aria-label': '지표' } })),
        el('section', { class: 'kr-st-center', attrs: { 'aria-label': '지역 지도' } },
          el('div', { class: 'kr-st-head' },
            el('div', { class: 'kr-st-title' }, el('h2', { attrs: { id: 'st-title' } }), el('p', { attrs: { id: 'st-scope' } }), el('p', { class: 'kr-st-source', attrs: { id: 'st-source' } })),
            el('div', { class: 'kr-st-scope-buttons' },
              button('st-home', '전국', () => {
                this.all = false;
                if (this.code === NATION) this.render();
                else this.select(NATION);
              }),
              button('st-all', '전국 시군구', () => this.setAll(!this.all), { 'aria-pressed': 'false' }))),
          el('div', { class: 'kr-st-map-pane' },
            el('div', { class: 'kr-st-map', attrs: { id: 'st-map' } }),
            el('p', { class: 'kr-st-map-note', attrs: { id: 'st-map-note' }, text: '경계 파일을 받지 못해 지도를 그리지 못했습니다. 순위와 상세는 그대로 쓸 수 있습니다.' })),
          el('div', { class: 'kr-st-legend', attrs: { id: 'st-legend', 'aria-label': '범례' } }),
          el('div', { class: 'kr-st-time', attrs: { id: 'st-time' } },
            button('st-play', '▶ 재생', () => this.togglePlay()),
            slider,
            el('output', { class: 'kr-num', attrs: { id: 'st-period', for: 'st-slider' } })),
          el('p', { class: 'kr-st-attribution', attrs: { id: 'st-attribution' } })),
        el('aside', { class: 'kr-st-detail', attrs: { id: 'st-detail', 'aria-label': '선택한 지역' } }),
        el('section', { class: 'kr-st-rank', attrs: { 'aria-label': '지역 순위' } },
          el('h3', { attrs: { id: 'st-rank-title' } }),
          el('p', { class: 'kr-st-rank-sub', attrs: { id: 'st-rank-sub' } }),
          el('ol', { attrs: { id: 'st-rank' } }))),
    );
    byId('st-map-note').hidden = true;
  }

  private render(): void {
    if (!this.active) return;
    this.renderNotice();
    this.renderIndicators();
    byId('st-home').setAttribute('aria-pressed', String(!this.all && this.code === NATION));
    byId('st-all').setAttribute('aria-pressed', String(this.all));
    this.renderData();
  }

  /** What changes with the period: the titles, the map, the list, the detail and the slider. */
  private renderData(): void {
    this.renderTitle();
    this.renderMap();
    this.renderLegend();
    this.renderTime();
    this.renderRanking();
    this.renderDetail();
  }

  private renderNotice(): void {
    const box = byId('st-notice');
    const notice = this.failed
      ? { tone: 'problem' as const, title: '서버에서 통계를 받지 못했습니다', text: '잠시 뒤 다시 시도해 주세요.' }
      : this.list ? statusNotice(this.list.status, this.list.indicators.some((entry) => entry.periods.length > 0), this.indicator)
        : { tone: 'info' as const, title: '통계를 불러오는 중입니다', text: '' };
    box.hidden = !notice;
    if (!notice) return;
    box.dataset.tone = notice.tone;
    const retry = notice.tone === 'problem' ? el('button', { class: 'kr-retry', text: '다시 시도', attrs: { type: 'button' } }) : null;
    retry?.addEventListener('click', () => this.retry());
    fill(box, el('strong', { text: notice.title }), el('span', { text: notice.text }), retry);
  }

  private renderIndicators(): void {
    const host = byId('st-indicators');
    const select = byId<HTMLSelectElement>('st-select');
    const indicators = this.list?.indicators ?? [];
    if (host.childElementCount === 0 && indicators.length > 0) {
      const groups = [...new Set(indicators.map((entry) => entry.group))];
      fill(host, ...groups.map((group) => el('div', { class: 'kr-st-group' },
        el('span', { class: 'kr-st-group-name', text: group }),
        el('div', {}, ...indicators.filter((entry) => entry.group === group).map((entry) => {
          const chip = el('button', { class: 'kr-st-chip', text: entry.name, attrs: { type: 'button', role: 'radio' }, data: { id: entry.id } });
          chip.addEventListener('click', () => this.choose(entry.id));
          return chip;
        })))));
      fill(select, ...groups.map((group) => el('optgroup', { attrs: { label: group } },
        ...indicators.filter((entry) => entry.group === group).map((entry) => el('option', { text: entry.name, attrs: { value: entry.id } })))));
    }
    for (const chip of host.querySelectorAll<HTMLButtonElement>('.kr-st-chip')) chip.setAttribute('aria-checked', String(chip.dataset.id === this.indicatorId));
    select.value = this.indicatorId;
  }

  private renderTitle(): void {
    const indicator = this.indicator;
    const period = this.periods[this.index] ?? '';
    fill(byId('st-title'), indicator?.name ?? '지역 통계', period ? el('span', { class: 'kr-st-when', text: ` ${periodText(period)}` }) : null);
    const view = this.view;
    const where = view === 'sido' ? '전국 시도' : view === 'all' ? '전국 시군구' : `${sidoName(view)} 시군구`;
    const unit = !indicator ? '' : indicator.unit.endsWith('명당') ? `단위: 인구 ${indicator.unit} ${indicator.countUnit}`
      : indicator.unit.endsWith('당') ? `단위: ${indicator.unit} ${indicator.countUnit}` : `단위: ${indicator.unit}`;
    const far = view === '28' ? ' · 옹진군의 먼 섬은 화면 밖' : '';
    byId('st-scope').textContent = indicator && period ? `${where} · ${unit} · ${periodDetail(indicator, period)}${far}` : where;
    fill(byId('st-source'), ...(indicator ? [
      el('span', { text: `자료: ${indicator.source} · ${indicator.basis}` }),
      el('a', { text: '공식 페이지', attrs: { href: indicator.sourceUrl, target: '_blank', rel: 'noopener noreferrer', 'aria-label': `${indicator.name} 자료의 공식 페이지 (새 창)` } }),
    ] : []));
  }

  private paintOf(code: string): RegionPaint {
    const indicator = this.indicator;
    const loaded = this.loaded;
    const view = this.view;
    const short = view === 'sido' ? sidoShort(code) : regionName(code).replace(/^.+?시 (?=.+구$)/, view === 'all' ? '' : '$&');
    const point = loaded?.series.get(code)?.points[this.index];
    const city = point?.state === 'city' ? `${KOREA_CITIES.get(cityOf(code))} 전체 ` : '';
    if (!indicator || !loaded) return { key: 'wait', label: short, value: '', title: fullName(code), detail: '불러오는 중' };
    if (!point) return { key: 'none', label: short, value: '', title: fullName(code), detail: '자료 없음' };
    if (!hasValue(point)) {
      const broken = point.state === 'not_comparable';
      return { key: broken ? 'broken' : 'none', label: short, value: broken ? '비교 불가' : '자료 없음', title: fullName(code), detail: `${pointText(indicator, point)}${point.reason ? ` · ${point.reason}` : ''}` };
    }
    const scale = view === 'sido' ? loaded.scales.sido : loaded.scales.sgg;
    const compact = indicator.kind === 'level' && point.value >= 10_000
      ? `${formatNumber(point.value / 10_000, point.value >= 1_000_000 ? 0 : 1)}만`
      : `${valueText(indicator, point.value)}${indicator.unit === '%' ? '%' : ''}`;
    return {
      key: colorKey(scale, point.value),
      label: short,
      value: compact,
      title: fullName(code),
      detail: `${city}${pointText(indicator, point)} · ${periodText(this.periods[this.index] ?? '')}`,
    };
  }

  private renderMap(): void {
    this.map?.show({ view: this.view, cityLevel: this.indicator?.cityLevel === true, selected: this.code, paint: (code) => this.paintOf(code) });
  }

  private renderLegend(): void {
    const legend = byId('st-legend');
    const indicator = this.indicator;
    const loaded = this.loaded;
    if (!indicator || !loaded || this.periods.length === 0) {
      fill(legend);
      return;
    }
    const scale = this.view === 'sido' ? loaded.scales.sido : loaded.scales.sgg;
    const swatch = (key: string, text: string) => el('li', {}, el('span', { class: 'kr-st-swatch', data: { key }, attrs: { 'aria-hidden': 'true' } }), el('span', { class: 'kr-num', text }));
    const codes = peerCodes(this.view, indicator.cityLevel);
    const states = new Set(codes.map((code) => loaded.series.get(code)?.points[this.index]?.state));
    fill(legend,
      el('ul', {}, ...legendSteps(scale, indicator).map((step) => swatch(step.key, step.label)),
        states.has('no_data') ? swatch('none', '자료 없음') : null,
        states.has('not_comparable') ? swatch('broken', '비교 불가') : null),
      el('p', { text: `${indicator.kind === 'change' ? '0을 가운데 두고 양쪽을 같게' : '값이 큰 곳 몇 군데에 쏠리지 않게'} 지역 수가 고르게 나눈 눈금${this.periods.length > 1 ? ' (모든 시점 공통)' : ''}` }),
    );
  }

  private renderTime(): void {
    const indicator = this.indicator;
    const periods = this.periods;
    const time = byId('st-time');
    time.hidden = !indicator || periods.length === 0;
    if (time.hidden || !indicator) return;
    const single = periods.length < 2;
    byId('st-play').hidden = single;
    const slider = byId<HTMLInputElement>('st-slider');
    slider.hidden = single;
    slider.max = String(periods.length - 1);
    slider.value = String(this.index);
    const period = periods[this.index] ?? '';
    slider.setAttribute('aria-valuetext', periodText(period));
    byId('st-period').textContent = indicator.annual ? `${periodText(period)} 자료 (연 1회)` : periodText(period);
    const playing = this.playTimer !== undefined;
    byId('st-play').textContent = playing ? '❚❚ 멈춤' : '▶ 재생';
    byId('st-play').setAttribute('aria-pressed', String(playing));
  }

  private renderSearch(): void {
    const results = byId('st-results');
    const query = byId<HTMLInputElement>('st-search').value;
    const matches = searchRegions(query);
    results.hidden = query.trim() === '';
    fill(results, ...(matches.length === 0 ? [el('li', { class: 'kr-st-nothing', text: '그런 이름의 지역이 없습니다' })] : matches.map((match) => {
      const option = el('button', { text: match.name, attrs: { type: 'button' }, data: { code: match.code } });
      option.addEventListener('click', () => {
        this.closeSearch();
        this.select(match.code);
      });
      return el('li', {}, option);
    })));
  }

  private closeSearch(): void {
    byId<HTMLInputElement>('st-search').value = '';
    byId('st-results').hidden = true;
  }

  private renderRanking(): void {
    const list = byId('st-rank');
    const indicator = this.indicator;
    const loaded = this.loaded;
    const view = this.view;
    const where = view === 'sido' ? '시도' : view === 'all' ? '전국 시군구' : `${sidoShort(view)} 시군구`;
    if (!indicator || !loaded || this.periods.length === 0) {
      byId('st-rank-title').textContent = `${where} 순위`;
      byId('st-rank-sub').textContent = loaded || this.failed ? '자료가 없습니다' : '불러오는 중입니다';
      fill(list);
      return;
    }
    const rows = rankRegions(peerCodes(view, indicator.cityLevel), loaded.series, this.index);
    byId('st-rank-title').textContent = `${where} 순위 ${rows.length}곳`;
    byId('st-rank-sub').textContent = `${periodText(this.periods[this.index] ?? '')} · ${indicator.kind === 'change' ? '증가가 큰 곳부터' : '값이 큰 곳부터'}`;
    const picked = indicator.cityLevel && cityOf(this.code) ? cityOf(this.code) : this.code;
    const top = list.scrollTop;
    const focused = list.contains(document.activeElement) ? (document.activeElement as HTMLElement).dataset.code : undefined;
    fill(list, ...rows.map((row) => {
      const name = view === 'sido' ? regionName(row.code) : view === 'all' ? listName(row.code) : regionName(row.code);
      const item = el('button', { attrs: { type: 'button', 'aria-current': row.code === picked ? 'true' : undefined }, data: { code: row.code } },
        el('span', { class: 'kr-st-place kr-num', text: row.rank > 0 ? String(row.rank) : '–' }),
        el('span', { class: 'kr-st-name', text: indicator.cityLevel && KOREA_CITIES.has(row.code) ? `${name} 전체` : name }),
        el('span', { class: 'kr-st-value kr-num', text: pointText(indicator, row.point) }));
      item.addEventListener('click', () => this.select(row.code));
      return el('li', {}, item);
    }));
    list.scrollTop = top;
    if (focused) list.querySelector<HTMLElement>(`[data-code="${focused}"]`)?.focus({ preventScroll: true });
    // The picked row is brought into the list's own view; the page does not move.
    const current = list.querySelector<HTMLElement>('[aria-current="true"]');
    if (current && this.playTimer === undefined && list.scrollHeight > list.clientHeight) {
      const offset = current.getBoundingClientRect().top - list.getBoundingClientRect().top;
      if (offset < 0 || offset > list.clientHeight - current.offsetHeight) list.scrollTop += offset - list.clientHeight / 3;
    }
  }

  private renderDetail(): void {
    if (!this.active) return;
    const host = byId('st-detail');
    const indicator = this.indicator;
    const loaded = this.loaded;
    const code = this.code;
    const head = el('div', { class: 'kr-st-detail-head' },
      code !== NATION && !isSido(code) && code !== '36110' ? this.linkButton(`${sidoName(code)} 전체`, () => this.select(sidoOf(code))) : null,
      el('h2', { text: code === NATION ? '전국' : fullName(code) }));
    const open = new Set([...host.querySelectorAll('details[open]')].map((node) => node.className));
    const scroll = host.dataset.code === code ? host.scrollTop : 0;
    const focused = host.contains(document.activeElement) ? (document.activeElement as HTMLElement).dataset.focus : undefined;
    host.dataset.code = code;
    if (!indicator || !loaded || this.periods.length === 0) {
      fill(host, head, el('p', { class: 'kr-st-muted', text: loaded || this.failed ? '통계 값이 아직 없습니다.' : '통계를 불러오는 중입니다.' }), this.renderHere());
      return;
    }
    const index = this.index;
    const period = this.periods[index] ?? '';
    const points = loaded.series.get(code)?.points ?? [];
    const point = points[index];
    const nation = loaded.stats.nation?.points ?? [];
    const comparisons = code === NATION ? [] : [
      compareText(indicator, point, nation[index], '전국'),
      !isSido(code) && code !== '36110' ? compareText(indicator, point, loaded.series.get(sidoOf(code))?.points[index], sidoShort(code)) : '',
    ].filter(Boolean);
    const place = code === NATION ? null : placeOf(code, indicator.cityLevel, loaded.series, index);
    const city = point?.state === 'city' ? KOREA_CITIES.get(cityOf(code)) : indicator.cityLevel && KOREA_CITIES.has(code) ? regionName(code) : undefined;
    const rank = place && place.rank > 0
      ? `${isSido(place.code) ? '시도' : '전국 시군구'} ${place.of}곳 중 ${place.rank}위${city && point?.state === 'city' ? ` (${city} 하나로 셈)` : ''}`
      : '';
    const profile = this.profiles.get(code === NATION ? '11' : code);
    const counted = point ? countText(indicator, point) : '';

    fill(host,
      head,
      el('div', { class: 'kr-st-figure' },
        el('p', { class: 'kr-st-figure-name', text: `${indicator.name} · ${periodDetail(indicator, period)}${city ? ` · ${city} 전체 값` : ''}` }),
        el('p', { class: 'kr-st-big kr-num', attrs: { id: 'st-value' }, text: pointText(indicator, point) }),
        counted ? el('p', { class: 'kr-num', text: counted }) : null,
        ...comparisons.map((text) => el('p', { class: 'kr-st-compare kr-num', text })),
        rank ? el('p', { class: 'kr-st-rankline kr-num', text: rank }) : null,
        point && !hasValue(point) && point.reason ? el('p', { class: 'kr-st-gap', text: point.reason }) : null),
      this.periods.length < 2
        ? el('p', { class: 'kr-st-muted', text: `${indicator.annual ? '연 1회 나오는 자료라' : '받은 시점이 하나라'} ${periodText(period)} 값만 있습니다.` })
        : renderChart({ indicator, periods: this.periods, name: code === NATION ? '전국' : city ?? regionName(code), points, nation: code === NATION || indicator.kind === 'level' ? null : nation, current: index }),
      this.renderHere(),
      this.renderOthers(profile),
      el('section', { class: 'kr-st-about' },
        el('h3', { text: '뜻과 한계' }),
        el('p', { text: indicator.meaning }),
        el('p', { text: indicator.limits }),
        ...(profile?.found && code !== NATION ? profile.breaks.map((text) => el('p', { text })) : []),
        el('p', { class: 'kr-st-muted', text: `출처: ${indicator.source} (${indicator.publication}) · ${isKosis(indicator) ? 'KOSIS 국가통계포털 제공 · ' : ''}${periodDetail(indicator, period)}` })),
    );
    for (const name of open) {
      const details = host.getElementsByClassName(name)[0] as HTMLDetailsElement | undefined;
      if (details) details.open = true;
    }
    host.scrollTop = scroll;
    if (focused) host.querySelector<HTMLElement>(`[data-focus="${focused}"]`)?.focus({ preventScroll: true });
  }

  private linkButton(text: string, onClick: () => void, key = text): HTMLButtonElement {
    const button = el('button', { class: 'kr-st-link', text, attrs: { type: 'button' }, data: { focus: key } });
    button.addEventListener('click', onClick);
    return button;
  }

  /** The other figures of this region at their newest period; pressing one shows it. */
  private renderOthers(profile: GetRegionProfileResponse | undefined): HTMLElement {
    const section = el('section', { class: 'kr-st-others' }, el('h3', { text: '다른 지표' }));
    if (!profile || !this.list) {
      section.append(el('p', { class: 'kr-st-muted', text: '불러오는 중입니다.' }));
      return section;
    }
    const nation = this.code === NATION;
    const rows = profile.entries.flatMap((entry) => {
      const indicator = this.list?.indicators.find((candidate) => candidate.id === entry.indicator);
      if (!indicator || indicator.id === this.indicatorId || !entry.period) return [];
      const point = nation ? entry.nation : entry.point;
      const note = [
        periodText(entry.period),
        point?.state === 'city' ? `${profile.cityName} 전체` : '',
        !nation && entry.rank > 0 ? `${entry.rank}위/${entry.rankOf}곳` : '',
      ].filter(Boolean).join(' · ');
      const button = el('button', { attrs: { type: 'button' }, data: { focus: `other-${indicator.id}`, id: indicator.id } },
        el('span', { class: 'kr-st-name', text: indicator.name }),
        el('span', { class: 'kr-st-value kr-num', text: pointText(indicator, point) }),
        el('span', { class: 'kr-st-note kr-num', text: note }));
      button.addEventListener('click', () => this.choose(indicator.id));
      return [el('li', {}, button)];
    });
    section.append(el('ul', {}, ...rows));
    return section;
  }

  /** The incidents and the tour places inside the region now. A province-wide warning belongs to the 시도, not to a 시군구. */
  private renderHere(): HTMLElement {
    const code = this.code;
    const section = el('section', { class: 'kr-st-here' }, el('h3', { text: '지금 이곳' }));
    const shapes = this.boundaries && code !== NATION ? shapesOf(code, this.boundaries.sido, this.boundaries.sgg) : null;
    const within = (lon: number, lat: number) => code === NATION || (shapes?.some((shape) => isInside(shape, lon, lat)) ?? false);
    const province = code === NATION ? '' : provinceCodeOf(code);

    if (!this.incidents) {
      section.append(el('p', { class: 'kr-st-muted', text: this.incidentsFailed ? '사고·재난 자료를 받지 못했습니다.' : '사고·재난을 확인하는 중입니다.' }));
    } else if (code !== NATION && !shapes) {
      section.append(el('p', { class: 'kr-st-muted', text: '경계 파일이 없어 이 지역의 사고를 셀 수 없습니다.' }));
    } else {
      const inside = this.incidents.filter((entry) => entry.hasCoordinates && within(entry.lon, entry.lat));
      const current = inside.filter((entry) => !entry.construction);
      const works = inside.length - current.length;
      const warnings = this.incidents.filter((entry) => !entry.hasCoordinates && !entry.construction && entry.provinces.length > 0
        && (code === NATION || entry.provinces.includes(province)));
      const item = (entry: KoreaIncident) => el('li', {}, this.linkButton(`${entry.kind} · ${headline(entry)}`, () => this.options.onOpenIncident(entry.id), entry.id));
      section.append(el('p', { class: 'kr-st-count', attrs: { id: 'st-incidents' }, text: `${this.incidentsFailed ? '마지막으로 받은 자료: ' : ''}현재 사고·재난 ${formatNumber(current.length)}건${works > 0 ? ` (공사 ${formatNumber(works)}건은 따로)` : ''}` }));
      if (current.length > 0) section.append(el('ul', {}, ...current.slice(0, SHOWN_INCIDENTS).map(item)));
      if (warnings.length > 0) {
        section.append(el('p', { class: 'kr-st-count', text: code === NATION ? `시도 단위 특보 ${warnings.length}건` : `${sidoName(code)}(시도 전체) 특보 ${warnings.length}건` }));
        if (code !== NATION) section.append(el('ul', {}, ...warnings.slice(0, SHOWN_INCIDENTS).map(item)));
      }
      if (province && (current.length > SHOWN_INCIDENTS || warnings.length > SHOWN_INCIDENTS)) {
        section.append(this.linkButton(`사고·재난 지도에서 ${sidoShort(code)} 보기`, () => this.options.onOpenProvince(province), 'province'));
      }
    }

    const places = code === NATION || !shapes ? [] : PLACES.filter((place) => within(place.lon, place.lat));
    section.append(el('p', { class: 'kr-st-count', text: code === NATION ? `구경할 수 있는 곳 ${PLACES.length}곳` : `구경할 수 있는 곳 ${places.length}곳` }));
    if (code === NATION) section.append(this.linkButton('구경 탭에서 보기', () => this.options.onOpenPlace(''), 'tour'));
    else if (places.length > 0) section.append(el('ul', { class: 'kr-st-places' }, ...places.map((place) => el('li', {}, this.linkButton(place.name, () => this.options.onOpenPlace(place.id), place.id)))));
    return section;
  }
}
