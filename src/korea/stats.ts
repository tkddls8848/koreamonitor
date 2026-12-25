/**
 * The 지역 통계 screen: how is a region changing. An indicator painted on a map of the regions beside one region in
 * detail; search, the other indicators and the ranking are under 더 보기. All show the same indicator and period.
 * Leaving the screen ends every timer and request and releases the map.
 * Design: docs/superpowers/specs/2026-12-25-region-stats-design.md.
 */
import { safeStorageGet, safeStorageSet } from '@/utils/safe-storage';

import { cityOf, KOREA_CITIES } from '../../shared/korea-regions.ts';
import {
  fetchIncidents,
  fetchRegionIndicators,
  fetchRegionStats,
  type GetRegionStatsResponse,
  type KoreaIncident,
  type ListRegionIndicatorsResponse,
} from './api.ts';
import { el, fill } from './dom.ts';
import type { ProvinceShape } from './geo.ts';
import { renderChart } from './stats-chart.ts';
import { StatsMap, type RegionPaint } from './stats-map.ts';
import {
  attributionOf,
  colorKey,
  compareText,
  DEFAULT_INDICATOR,
  formatNumber,
  fullName,
  hasValue,
  isInside,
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
  PRIMARY_INDICATORS,
  provinceCodeOf,
  rankRegions,
  readRegionShapes,
  regionName,
  searchRegions,
  sentenceText,
  shapesOf,
  sidoName,
  sidoOf,
  sidoShort,
  statsHash,
  statusNotice,
  valueText,
  whyOf,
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
  private readonly onKey = (event: KeyboardEvent) => {
    if (event.key !== 'Escape' || byId('st-more').hidden) return;
    event.preventDefault();
    this.setMore(false);
  };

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
    document.addEventListener('keydown', this.onKey);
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
    document.removeEventListener('keydown', this.onKey);
    this.setMore(false);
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
      await this.loadStats(this.indicatorId, signal);
    } catch {
      if (signal.aborted) return;
      this.failed = true;
    }
    if (signal.aborted) return;
    this.render();
    void this.loadParts();
  }

  private async loadStats(id: string, signal: AbortSignal): Promise<void> {
    const indicator = this.list?.indicators.find((entry) => entry.id === id);
    if (!indicator || this.cache.has(id)) return;
    const stats = await fetchRegionStats(id, signal);
    if (!signal.aborted) this.cache.set(id, prepare(stats, indicator));
  }

  /** The two parts of the population change, for the lines that say why; a part that did not come has no value. */
  private async loadParts(): Promise<void> {
    if (this.indicatorId !== DEFAULT_INDICATOR) return;
    const { signal } = this.session;
    await Promise.allSettled(['natural_change', 'net_migration'].map((id) => this.loadStats(id, signal)));
    if (!signal.aborted) this.renderDetail();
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
    this.setMore(false);
    if (code === this.code) return;
    this.code = code;
    this.options.onAddress(statsHash(this.indicatorId, code), true);
    this.render();
  }

  private choose(id: string): void {
    this.setMore(false);
    if (id === this.indicatorId) return;
    this.stopPlaying();
    this.indicatorId = id;
    safeStorageSet(INDICATOR_KEY, id);
    this.options.onAddress(statsHash(id, this.code), false);
    this.render();
    void this.load();
  }

  private setMore(open: boolean): void {
    const panel = byId('st-more');
    if (panel.hidden !== open) return;
    const inside = panel.contains(document.activeElement);
    panel.hidden = !open;
    byId('st-more-btn').setAttribute('aria-expanded', String(open));
    if (open) {
      this.renderRanking();
      byId('st-search').focus();
    } else {
      this.closeSearch();
      if (inside) byId('st-more-btn').focus();
    }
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
    const search = el('input', { attrs: { id: 'st-search', type: 'search', placeholder: '시도·시군구 이름 검색', autocomplete: 'off', 'aria-label': '지역 이름 검색', 'aria-controls': 'st-results' } });
    search.addEventListener('input', () => this.renderSearch());
    search.addEventListener('keydown', (event) => {
      if (event.key === 'Enter') {
        event.preventDefault();
        byId('st-results').querySelector<HTMLButtonElement>('button')?.click();
      } else if (event.key === 'ArrowDown') {
        event.preventDefault();
        byId('st-results').querySelector<HTMLButtonElement>('button')?.focus();
      }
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
      }
    });
    const slider = el('input', { attrs: { id: 'st-slider', type: 'range', min: 0, step: 1, 'aria-label': '시점' } });
    slider.addEventListener('input', () => {
      this.stopPlaying();
      this.setIndex(Number(slider.value));
    });

    const tabs = PRIMARY_INDICATORS.map(([id, name]) => {
      const tab = el('button', { class: 'kr-tour-btn', text: name, attrs: { type: 'button' }, data: { id } });
      tab.addEventListener('click', () => this.choose(id));
      return tab;
    });
    const more = button('st-more-btn', '더 보기', () => this.setMore(Boolean(byId('st-more').hidden)), { 'aria-expanded': 'false', 'aria-controls': 'st-more' });
    const panel = el('div', { class: 'kr-st-more', attrs: { id: 'st-more', role: 'dialog', 'aria-label': '지역 찾기, 다른 지표, 순위' } },
      el('div', { class: 'kr-st-search' }, search, results),
      el('div', { class: 'kr-st-more-cols' },
        el('div', { class: 'kr-st-indicators', attrs: { id: 'st-indicators', role: 'group', 'aria-label': '다른 지표' } }),
        el('section', { class: 'kr-st-rank', attrs: { 'aria-label': '지역 순위' } },
          el('h3', { attrs: { id: 'st-rank-title' } }),
          el('p', { class: 'kr-st-rank-sub', attrs: { id: 'st-rank-sub' } }),
          el('ol', { attrs: { id: 'st-rank' } }))));
    panel.hidden = true;

    fill(byId('stats'),
      el('div', { class: 'kr-st-notice', attrs: { id: 'st-notice', role: 'status' } }),
      el('nav', { class: 'kr-st-tabs', attrs: { id: 'st-tabs', 'aria-label': '지표' } }, ...tabs, more),
      el('div', { class: 'kr-st-layout' },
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
        panel),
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
    const primary = new Set<string>(PRIMARY_INDICATORS.map(([id]) => id));
    const indicators = (this.list?.indicators ?? []).filter((entry) => !primary.has(entry.id));
    if (host.childElementCount === 0 && indicators.length > 0) {
      const groups = [...new Set(indicators.map((entry) => entry.group))];
      fill(host, ...groups.map((group) => el('div', { class: 'kr-st-group' },
        el('span', { class: 'kr-st-group-name', text: group }),
        el('div', {}, ...indicators.filter((entry) => entry.group === group).map((entry) => {
          const chip = el('button', { class: 'kr-st-chip', text: entry.name, attrs: { type: 'button' }, data: { id: entry.id } });
          chip.addEventListener('click', () => this.choose(entry.id));
          return chip;
        })))));
    }
    for (const chip of byId('stats').querySelectorAll<HTMLButtonElement>('[data-id]:is(.kr-st-chip, .kr-st-tabs > button)')) {
      chip.setAttribute('aria-pressed', String(chip.dataset.id === this.indicatorId));
    }
    // 더 보기 names what it holds when that is on the map.
    const chosen = indicators.find((entry) => entry.id === this.indicatorId);
    const more = byId('st-more-btn');
    more.textContent = chosen ? `더 보기: ${chosen.name}` : '더 보기';
    more.dataset.current = String(Boolean(chosen));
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
      el('p', { text: `색마다 지역 수가 비슷한 눈금${this.periods.length > 1 ? ' · 모든 시점 같음' : ''}` }),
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
      const name = view === 'all' ? listName(row.code) : regionName(row.code);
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
    const open = host.querySelector('.kr-st-table')?.hasAttribute('open');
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
    const place = code === NATION ? null : placeOf(code, indicator.cityLevel, loaded.series, index);
    const city = point?.state === 'city' ? KOREA_CITIES.get(cityOf(code)) : undefined;
    const rank = place && place.rank > 0
      ? `${isSido(place.code) ? '시도' : '전국 시군구'} ${place.of}곳 중 ${place.rank}위${city ? ` (${city} 하나로 셈)` : ''}`
      : '';
    const compared = [code === NATION ? '' : compareText(indicator, point, nation[index], '전국'), rank].filter(Boolean).join(' · ');

    fill(host,
      head,
      el('p', { class: 'kr-st-big kr-num', attrs: { id: 'st-value' }, text: sentenceText(indicator, point) }),
      city ? el('p', { class: 'kr-st-muted', text: `${city} 전체 값입니다.` }) : null,
      compared ? el('p', { class: 'kr-st-compare kr-num', text: compared }) : null,
      point && !hasValue(point) && point.reason ? el('p', { class: 'kr-st-gap', text: point.reason }) : null,
      this.renderWhy(point, period),
      this.periods.length < 2
        ? el('p', { class: 'kr-st-muted', text: `${indicator.annual ? '연 1회 나오는 자료라' : '받은 시점이 하나라'} ${periodText(period)} 값만 있습니다.` })
        : renderChart({ indicator, periods: this.periods, name: code === NATION ? '전국' : city ?? regionName(code), points, nation: code === NATION || indicator.kind === 'level' ? null : nation, current: index }),
      this.renderHere(),
      el('p', { class: 'kr-st-about', text: `${indicator.meaning} ${indicator.limits}` }),
    );
    if (open) host.querySelector<HTMLDetailsElement>('.kr-st-table')!.open = true;
    host.scrollTop = scroll;
    if (focused) host.querySelector<HTMLElement>(`[data-focus="${focused}"]`)?.focus({ preventScroll: true });
  }

  /** For the population change only: what it was made of in the same 12 months. */
  private renderWhy(change: Series['points'][number] | undefined, month: string): HTMLElement | null {
    if (this.indicatorId !== DEFAULT_INDICATOR) return null;
    const at = (id: string) => {
      const part = this.cache.get(id);
      return part?.series.get(this.code)?.points[part.stats.periods.indexOf(month)];
    };
    const why = whyOf(this.code, change, at('natural_change'), at('net_migration'));
    if (!why) return null;
    return el('div', { class: 'kr-st-why kr-num' },
      why.rows.length > 0 ? el('dl', {}, ...why.rows.map(([name, value]) => el('div', {}, el('dt', { text: name }), el('dd', { text: value })))) : null,
      why.note ? el('p', { class: 'kr-st-muted', text: why.note }) : null);
  }

  private linkButton(text: string, onClick: () => void, key = text): HTMLButtonElement {
    const button = el('button', { class: 'kr-st-link', text, attrs: { type: 'button' }, data: { focus: key } });
    button.addEventListener('click', onClick);
    return button;
  }

  /** One line: the incidents and tour places inside the region now. A province-wide warning belongs to the 시도. */
  private renderHere(): HTMLElement {
    const code = this.code;
    const nation = code === NATION;
    const shapes = this.boundaries && !nation ? shapesOf(code, this.boundaries.sido, this.boundaries.sgg) : null;
    const within = (lon: number, lat: number) => shapes?.some((shape) => isInside(shape, lon, lat)) ?? false;
    const province = nation ? '' : provinceCodeOf(code);
    const parts: HTMLElement[] = [];
    /** A link to the one incident, or to the province on the incident map. */
    const add = (text: string, list: readonly KoreaIncident[], key: string) => {
      const open = () => (list.length === 1 && !nation ? this.options.onOpenIncident(list[0]!.id) : this.options.onOpenProvince(province));
      parts.push(list.length > 0 ? this.linkButton(text, open, key) : el('span', { text }));
    };

    if (!this.incidents) {
      parts.push(el('span', { text: this.incidentsFailed ? '사고·재난 받지 못함' : '사고·재난 확인 중' }));
    } else if (!nation && !shapes) {
      parts.push(el('span', { text: '경계가 없어 사고를 셀 수 없음' }));
    } else {
      const current = this.incidents.filter((entry) => !entry.construction && entry.hasCoordinates && (nation || within(entry.lon, entry.lat)));
      const warnings = this.incidents.filter((entry) => !entry.hasCoordinates && !entry.construction && entry.provinces.length > 0
        && (nation || entry.provinces.includes(province)));
      add(`사고·재난 ${formatNumber(current.length)}건${this.incidentsFailed ? ' (마지막 수신)' : ''}`, current, 'incidents');
      if (warnings.length > 0) add(`${nation ? '시도' : `${sidoShort(code)} 전체`} 특보 ${warnings.length}건`, warnings, 'warnings');
    }

    const places = nation ? PLACES : PLACES.filter((place) => within(place.lon, place.lat));
    if (nation || shapes) {
      const text = `풍경 ${places.length}곳`;
      const link = places.length > 0 ? this.linkButton(text, () => this.options.onOpenPlace(nation ? '' : places[0]!.id), 'tour') : el('span', { text });
      if (!nation) link.title = places.map((place) => place.name).join(', ');
      parts.push(link);
    }
    return el('p', { class: 'kr-st-here' }, el('strong', { text: '지금 이곳' }), ...parts);
  }
}
