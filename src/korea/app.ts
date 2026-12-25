/**
 * The KoreaMonitor screen: one state, and the places it shows. It asks the server for the incident list about once a
 * minute while the tab is visible, and a refresh updates what changed in place: the map does not move, the selection
 * and the video stay, the list does not jump. Design: docs/superpowers/specs/2026-12-24-korea-monitor-design.md and
 * .claude/verify-evidence/korea-ui/DESIGN.md.
 */
import { safeStorageGet, safeStorageSet } from '@/utils/safe-storage';

import {
  fetchAllCameras,
  fetchIncidents,
  fetchNearbyCameras,
  type IncidentList,
  type KoreaIncident,
  type NearbyRoadCamera,
  type RoadCamera,
} from './api.ts';
import { CameraPlayer, type CameraRef, type CameraStatus } from './camera.ts';
import { el, fill } from './dom.ts';
import { kindIcon } from './icons.ts';
import { KoreaMap, NEARBY_RADIUS_M } from './map.ts';
import {
  ALL_KINDS,
  FILTER_KINDS,
  distanceText,
  describeSources,
  lastSuccessText,
  problemCause,
  formatKstClock,
  formatKstDate,
  headline,
  incidentSignature,
  kindCounts,
  noCameraReason,
  problemSources,
  provinceAlerts,
  reconcileSelection,
  shortCameraName,
  visibleIncidents,
  workingSourceLabels,
  type Kind,
  type Selection,
  type ViewFilter,
} from './model.ts';
import { renderDetailBody, renderDetailHead, renderRow, updateDetailTimes, updateRowTime } from './view.ts';

const REFRESH_MS = 60_000;
const TICK_MS = 30_000;
/** A return to the tab refreshes at once unless the last refresh was this recent. */
const RETURN_REFRESH_MIN_MS = 5_000;
const THEME_KEY = 'korea-monitor-theme';
const PROVINCES_URL = '/data/korea-provinces.geojson';

type NearbyState =
  | { readonly status: 'idle' }
  | { readonly status: 'loading' }
  | { readonly status: 'ready'; readonly cameras: NearbyRoadCamera[]; readonly listSize: number }
  | { readonly status: 'failed' };

function byId<T extends HTMLElement>(id: string): T {
  const node = document.getElementById(id);
  if (!node) throw new Error(`missing #${id}`);
  return node as T;
}

export class KoreaApp {
  private list: IncidentList | null = null;
  private lastOkAt = 0;
  private lastTryAt = 0;
  private failed = false;
  private loading = false;
  private refreshController: AbortController | null = null;
  private refreshTimer: number | undefined;

  private filter: { kinds: Set<Kind>; showConstruction: boolean } = { kinds: new Set(), showConstruction: false };
  private showAllCameras = false;
  private selection: Selection | null = null;
  private cameraOnly: RoadCamera | null = null;
  private nearby: NearbyState = { status: 'idle' };
  private nearbyToken = 0;
  private detailSignature = '';
  private map: KoreaMap | null = null;
  private mapMessage = '';
  private basemapProblem = false;
  /** False while another screen (구경) is shown: nothing is fetched and no video plays. */
  private active = false;
  private opened = false;
  /** Asked for from the 지역 통계 screen before the list or the outlines had arrived. */
  private wantedIncident = '';
  private wantedProvince = '';

  private readonly rows = new Map<string, { element: HTMLLIElement; signature: string }>();
  private readonly player: CameraPlayer;
  private readonly app = byId<HTMLElement>('app');

  constructor() {
    this.player = new CameraPlayer(byId('frame'), (status, camera) => this.onPlayerStatus(status, camera));
  }

  /* ---------------------------------------------------------------------------------------------------------- */
  /* Start                                                                                                      */
  /* ---------------------------------------------------------------------------------------------------------- */

  start(): void {
    this.applyTheme(this.storedTheme());
    this.buildLegend();
    this.bindControls();
    document.addEventListener('visibilitychange', () => this.onVisibility());
    window.setInterval(() => { if (this.active && !document.hidden) this.renderTimes(); }, TICK_MS);
  }

  /** Shows or leaves the incident screen. The map and the first list are only loaded once it has been shown. */
  setActive(active: boolean): void {
    if (active === this.active) return;
    this.active = active;
    if (!active) {
      byId('sources-panel').hidden = true;
      byId('sources-btn').setAttribute('aria-expanded', 'false');
      window.clearTimeout(this.refreshTimer);
      this.refreshController?.abort();
      this.player.hold();
      return;
    }
    if (!this.opened) {
      this.opened = true;
      this.open();
      return;
    }
    window.requestAnimationFrame(() => this.map?.resize());
    this.resumeRefreshing();
    this.player.resume();
  }

  private open(): void {
    this.map = KoreaMap.create(byId('map'), {
      onSelectIncident: (id) => this.select(id),
      onSelectProvince: (code) => this.selectProvince(code),
      onSelectNearby: (camera) => this.openNearby(camera),
      onSelectCamera: (camera) => this.selectCameraOnly(camera),
      onBasemapProblem: (problem) => {
        this.basemapProblem = problem;
        this.renderMapNote();
      },
    });
    if (this.map) {
      this.app.dataset.map = 'ready';
      void this.loadProvinces();
    } else {
      this.app.dataset.map = 'unavailable';
      this.mapMessage = '이 브라우저에서는 지도를 그릴 수 없습니다. 목록과 내용은 그대로 쓸 수 있습니다.';
    }
    this.renderAll();
    void this.refresh();
  }

  private async loadProvinces(): Promise<void> {
    try {
      const response = await fetch(PROVINCES_URL, { signal: AbortSignal.timeout(20_000) });
      if (!response.ok) throw new Error(String(response.status));
      this.map?.setProvinces(await response.json());
      this.renderMap();
      this.applyWantedProvince();
    } catch {
      // The basemap and the markers do not need the shapes; only the shading and badges of province alerts do.
      this.mapMessage = '시도 경계 파일을 받지 못해 특보 영역을 지도에 칠하지 못했습니다. 목록에는 그대로 있습니다.';
      this.renderMapNote();
    }
  }

  /* ---------------------------------------------------------------------------------------------------------- */
  /* Refreshing                                                                                                 */
  /* ---------------------------------------------------------------------------------------------------------- */

  async refresh(): Promise<void> {
    if (this.loading) return;
    this.loading = true;
    window.clearTimeout(this.refreshTimer);
    this.lastTryAt = Date.now();
    const controller = new AbortController();
    this.refreshController = controller;
    byId<HTMLButtonElement>('refresh-btn').setAttribute('aria-busy', 'true');
    try {
      const next = await fetchIncidents(controller.signal);
      this.list = next;
      this.lastOkAt = Date.now();
      this.failed = false;
      this.afterListChanged();
      if (this.wantedIncident) {
        const wanted = this.wantedIncident;
        this.wantedIncident = '';
        this.select(wanted);
      }
    } catch {
      // Only leaving the tab or the screen aborts it (a timeout is a separate signal), which is not a failure.
      if (controller.signal.aborted) return;
      this.failed = true;
    } finally {
      this.loading = false;
      byId('refresh-btn').removeAttribute('aria-busy');
      this.renderAll();
      this.schedule();
    }
  }

  private schedule(): void {
    window.clearTimeout(this.refreshTimer);
    if (document.hidden || !this.active) return;
    this.refreshTimer = window.setTimeout(() => void this.refresh(), REFRESH_MS);
  }

  private resumeRefreshing(): void {
    if (Date.now() - this.lastTryAt >= RETURN_REFRESH_MIN_MS) void this.refresh();
    else this.schedule();
    this.renderTimes();
  }

  private onVisibility(): void {
    if (!this.active) return;
    if (document.hidden) {
      window.clearTimeout(this.refreshTimer);
      this.refreshController?.abort();
      // Turning the tab away ends the video completely: no connection is left downloading.
      this.player.stop();
      return;
    }
    this.resumeRefreshing();
    if (this.player.camera && (this.selection || this.cameraOnly)) this.player.open(this.player.camera);
  }

  /** A new list has come in: the selection follows it, and only changed text is rebuilt. */
  private afterListChanged(): void {
    if (!this.list) return;
    const next = reconcileSelection(this.selection, this.list.incidents);
    if (next && this.selection && (next.ended !== this.selection.ended || incidentSignature(next.incident) !== incidentSignature(this.selection.incident))) {
      this.selection = next;
      this.renderDetailText();
    } else if (next) {
      this.selection = next;
    }
  }

  /* ---------------------------------------------------------------------------------------------------------- */
  /* Rendering                                                                                                  */
  /* ---------------------------------------------------------------------------------------------------------- */

  private get viewFilter(): ViewFilter {
    return this.filter;
  }

  private get shown(): KoreaIncident[] {
    return this.list ? visibleIncidents(this.list.incidents, this.viewFilter) : [];
  }

  private renderAll(): void {
    this.renderHeader();
    this.renderFilters();
    this.renderBanner();
    this.renderList();
    this.renderMap();
    this.renderMapNote();
  }

  private renderTimes(): void {
    this.renderHeader();
    this.renderList();
    this.renderMap();
    if (this.selection) updateDetailTimes(byId('detail-body'), this.selection.incident, Date.now());
  }

  private renderHeader(): void {
    const updated = byId('updated');
    updated.textContent = this.lastOkAt > 0 ? `${formatKstDate(this.lastOkAt, this.lastOkAt)} ${formatKstClock(this.lastOkAt)} 갱신` : (this.loading ? '불러오는 중' : '');
    const button = byId('sources-btn');
    const dot = byId('sources-dot');
    const label = byId('sources-label');
    const short = byId('sources-short');
    const sources = this.list?.sources ?? [];
    const problems = problemSources(sources);
    if (!this.list) {
      dot.dataset.tone = this.failed ? 'problem' : 'quiet';
      label.textContent = this.failed ? '서버 응답 없음' : '출처 확인 중';
    } else if (problems.length > 0) {
      dot.dataset.tone = 'problem';
      label.textContent = `출처 ${problems.length}곳 못 받음`;
    } else {
      const unset = sources.filter((source) => !source.optional && source.status === 'key_missing').length;
      dot.dataset.tone = unset > 0 ? 'quiet' : 'ok';
      label.textContent = unset > 0 ? `출처 ${unset}곳 키 설정 전` : '출처 정상';
    }
    button.dataset.tone = dot.dataset.tone ?? '';
    short.textContent = dot.dataset.tone === 'problem' ? '출처 이상' : dot.dataset.tone === 'quiet' ? '출처 확인' : '출처 정상';
    button.setAttribute('aria-label', label.textContent ?? '출처 상태');
    const now = Date.now();
    fill(byId('sources-list'), ...describeSources(sources, now).map((source) => el('li', { class: 'kr-source', data: { tone: source.tone } },
      el('span', { class: 'kr-dot', data: { tone: source.tone }, attrs: { 'aria-hidden': 'true' } }),
      el('span', { class: 'kr-source-name', text: source.label }),
      el('span', { class: 'kr-source-state', text: source.state }),
      source.note ? el('span', { class: 'kr-source-note', text: source.note }) : null,
    )));
  }

  private renderFilters(): void {
    const { counts, total, construction } = kindCounts(this.list?.incidents ?? [], this.filter.showConstruction);
    const host = byId('filter-kinds');
    if (host.childElementCount === 0) {
      host.append(this.filterButton('', '전체'), ...FILTER_KINDS.map((kind) => this.filterButton(kind, kind)));
    }
    for (const button of host.querySelectorAll<HTMLButtonElement>('button[data-kind]')) {
      const kind = button.dataset.kind ?? '';
      const count = kind === '' ? total : counts[kind as Kind] ?? 0;
      const pressed = kind === '' ? this.filter.kinds.size === 0 : this.filter.kinds.has(kind as Kind);
      button.setAttribute('aria-pressed', String(pressed));
      const number = button.querySelector('.kr-num');
      if (number) number.textContent = this.list ? String(count) : '';
      button.dataset.empty = this.list && count === 0 ? 'true' : 'false';
    }
    byId('works-count').textContent = this.list ? String(construction) : '';
    byId<HTMLInputElement>('sw-works').checked = this.filter.showConstruction;
    byId<HTMLInputElement>('sw-cameras').checked = this.showAllCameras;
  }

  private filterButton(kind: Kind | '', label: string): HTMLButtonElement {
    const button = el('button', { class: 'kr-filter', attrs: { type: 'button', 'aria-pressed': 'false' }, data: { kind } },
      kind ? kindIcon(kind, 13) : null, el('span', { text: label }), ' ', el('span', { class: 'kr-num' }));
    button.addEventListener('click', () => {
      if (kind === '') this.filter.kinds.clear();
      else if (this.filter.kinds.has(kind)) this.filter.kinds.delete(kind);
      else this.filter.kinds.add(kind);
      this.afterFilterChanged();
    });
    return button;
  }

  private afterFilterChanged(): void {
    this.renderFilters();
    this.renderList();
    this.renderMap();
  }

  private renderBanner(): void {
    const banner = byId('banner');
    const sources = this.list?.sources ?? [];
    const problems = problemSources(sources);
    const retry = el('button', { class: 'kr-retry', text: '다시 시도', attrs: { type: 'button' } });
    retry.addEventListener('click', () => void this.refresh());
    if (this.failed) {
      const last = this.lastOkAt > 0 ? ` 마지막으로 받은 ${formatKstClock(this.lastOkAt)} 자료를 보여 줍니다.` : '';
      banner.hidden = false;
      fill(banner, el('div', { class: 'kr-banner-text' },
        el('strong', { text: '서버에서 사건 자료를 받지 못했습니다.' }), last ? el('span', { text: last }) : null), retry);
      return;
    }
    if (problems.length === 0) {
      banner.hidden = true;
      fill(banner);
      return;
    }
    const now = Date.now();
    const names = problems.map((source) => source.label).join(', ');
    // One source with a known cause is named with it; with several, each cause sits beside its own name.
    const only = problems.length === 1 ? problems[0] : undefined;
    const cause = only ? problemCause(only) : '';
    const lasts = problems.map((source) => {
      const why = only ? '' : problemCause(source);
      return `${only ? '' : `${source.label} `}${why ? `(${why}) ` : ''}${lastSuccessText(source, now)}`;
    });
    const working = workingSourceLabels(sources).length;
    banner.hidden = false;
    fill(banner,
      el('div', { class: 'kr-banner-text' },
        el('strong', { text: cause ? `${names}: ${cause}` : `${names} 자료를 못 받았습니다` }),
        el('span', { text: `${lasts.join(', ')}. 나머지 ${working}개 출처 정상 표시 중` })),
      retry);
  }

  /** The list, by id: a row is rebuilt only when its incident changed, so a refresh neither jumps nor drops focus. */
  private renderList(): void {
    const now = Date.now();
    const shown = this.shown;
    const total = this.list?.incidents.length ?? 0;
    byId('list-title').textContent = `사건 목록 ${shown.length}건`;
    const list = byId('list');
    const wanted = new Set(shown.map((entry) => entry.id));
    for (const [id, row] of this.rows) {
      if (wanted.has(id)) continue;
      row.element.remove();
      this.rows.delete(id);
    }
    shown.forEach((entry, index) => {
      // A row is rebuilt only when its incident changed; the "5분 전" moves on with the clock in place.
      const signature = incidentSignature(entry);
      let row = this.rows.get(entry.id);
      if (!row || row.signature !== signature) {
        const element = renderRow(entry, now);
        if (row) row.element.replaceWith(element);
        row = { element, signature };
        this.rows.set(entry.id, row);
      } else {
        updateRowTime(row.element, entry, now);
      }
      const at = list.children[index];
      if (at !== row.element) list.insertBefore(row.element, at ?? null);
    });
    this.markSelectedRow(false);
    this.renderEmpty(shown.length, total);
  }

  private renderEmpty(shown: number, total: number): void {
    const empty = byId('empty');
    if (shown > 0) {
      empty.hidden = true;
      return;
    }
    empty.hidden = false;
    const sources = this.list?.sources ?? [];
    if (!this.list) {
      fill(empty, el('strong', { text: this.failed ? '사건 자료를 받지 못했습니다' : '사건 자료를 불러오는 중입니다' }),
        el('p', { text: this.failed ? '서버가 응답하지 않았습니다. 잠시 뒤 다시 시도해 주세요.' : '' }));
      return;
    }
    const working = workingSourceLabels(sources);
    if (working.length === 0) {
      fill(empty, el('strong', { text: '사건 자료를 받지 못했습니다' }), el('p', { text: '받아 온 출처가 하나도 없어 0건인지 알 수 없습니다. 위의 출처 상태를 확인해 주세요.' }));
      return;
    }
    if (total > 0) {
      const hiddenWorks = this.list.incidents.filter((entry) => entry.construction).length;
      fill(empty, el('strong', { text: '고른 종류의 사건이 지금은 없습니다' }),
        el('p', { text: hiddenWorks > 0 && !this.filter.showConstruction ? `공사 ${hiddenWorks}건은 숨겨져 있습니다. 위의 공사 보기를 켜면 보입니다.` : '종류 선택을 바꾸면 다른 사건이 보입니다.' }));
      return;
    }
    fill(empty, el('strong', { text: '표시할 사건이 지금은 없습니다' }), el('p', { text: `정상 수신한 출처: ${working.join(', ')}` }));
  }

  private markSelectedRow(scroll: boolean): void {
    const id = this.selection?.incident.id ?? null;
    for (const [rowId, row] of this.rows) {
      const selected = rowId === id;
      row.element.setAttribute('aria-selected', String(selected));
      row.element.tabIndex = selected ? 0 : -1;
      if (selected && scroll) row.element.scrollIntoView({ block: 'nearest' });
    }
    if (id === null) {
      const first = byId('list').firstElementChild as HTMLElement | null;
      if (first && ![...this.rows.values()].some((row) => row.element.tabIndex === 0)) first.tabIndex = 0;
    }
  }

  private renderMap(): void {
    if (!this.map || !this.list) return;
    this.map.setIncidents(this.shown, this.selection?.incident.id ?? null, Date.now());
    this.map.setAlerts(provinceAlerts(this.shown));
  }

  private renderMapNote(): void {
    const note = byId('map-note');
    const message = this.mapMessage || (this.basemapProblem ? '배경 지도를 불러오지 못했습니다. 사건 위치, 시도 경계, 목록은 그대로 쓸 수 있습니다.' : '');
    note.hidden = message === '';
    note.textContent = message;
  }

  private buildLegend(): void {
    fill(byId('legend'), ...ALL_KINDS.map((kind) => el('span', { class: 'kr-legend-item', data: { kind } }, kindIcon(kind, 13), kind)));
  }

  /* ---------------------------------------------------------------------------------------------------------- */
  /* Selection                                                                                                  */
  /* ---------------------------------------------------------------------------------------------------------- */

  select(id: string): void {
    const entry = this.list?.incidents.find((candidate) => candidate.id === id);
    if (!entry) return;
    if (this.selection?.incident.id === id && !this.cameraOnly) {
      this.markSelectedRow(true);
      return;
    }
    this.cameraOnly = null;
    this.player.close();
    // The previous incident's ring and cameras go at once, not when the new ones arrive.
    this.map?.setNearby(null, [], null);
    this.selection = { incident: entry, ended: false };
    this.showDetail();
    this.renderDetailText();
    // The list shrinks when the detail opens, so the row is brought into view after that, whoever picked it.
    this.markSelectedRow(true);
    this.map?.setSelected(id);
    this.focusMap(entry);
    void this.loadNearby(entry);
  }

  /** Picks an incident named by another screen, now or when the first list arrives. */
  openIncident(id: string): void {
    if (this.list?.incidents.some((entry) => entry.id === id)) this.select(id);
    else this.wantedIncident = id;
  }

  /** Shows one province on the map, with nothing picked. */
  openProvince(code: string): void {
    this.closeDetail();
    this.wantedProvince = code;
    window.requestAnimationFrame(() => this.applyWantedProvince());
  }

  private applyWantedProvince(): void {
    if (!this.wantedProvince || !this.map || !this.map.hasProvinces) return;
    this.map.focusProvinces([this.wantedProvince]);
    this.wantedProvince = '';
  }

  /** A province badge or a click on a province: the first (highest level) incident reported for it. */
  private selectProvince(code: string): void {
    const inProvince = this.shown.filter((entry) => !entry.hasCoordinates && entry.provinces.includes(code));
    const first = inProvince.find((entry) => entry.level === '경보') ?? inProvince[0];
    if (first) this.select(first.id);
  }

  private focusMap(entry: KoreaIncident): void {
    if (!this.map) return;
    // On a phone the map shrinks first; the view is set once it has its new size.
    window.requestAnimationFrame(() => {
      if (entry.hasCoordinates) this.map?.focusPoint(entry.lat, entry.lon);
      else if (entry.provinces.length > 0) this.map?.focusProvinces(entry.provinces);
    });
  }

  private showDetail(): void {
    this.app.dataset.selected = 'true';
    byId('detail').hidden = false;
    const label = byId('map-label');
    label.hidden = false;
    label.replaceChildren(el('strong', { text: this.selection ? headline(this.selection.incident) : this.cameraOnly?.name ?? '' }), ' 선택됨');
    byId('detail-scroll').scrollTop = 0;
  }

  closeDetail(): void {
    if (!this.selection && !this.cameraOnly) return;
    const closed = this.selection?.incident.id ?? null;
    this.selection = null;
    this.cameraOnly = null;
    this.nearbyToken += 1;
    this.nearby = { status: 'idle' };
    this.detailSignature = '';
    this.player.close();
    this.app.dataset.selected = 'false';
    byId('detail').hidden = true;
    byId('map-label').hidden = true;
    this.map?.setNearby(null, [], null);
    this.map?.setSelected(null);
    this.markSelectedRow(false);
    window.requestAnimationFrame(() => {
      this.map?.resize();
      const row = closed ? this.rows.get(closed)?.element : null;
      row?.focus({ preventScroll: true });
    });
  }

  private selectCameraOnly(camera: RoadCamera): void {
    this.selection = null;
    this.cameraOnly = camera;
    this.nearbyToken += 1;
    this.nearby = { status: 'idle' };
    this.markSelectedRow(false);
    this.map?.setSelected(null);
    this.map?.setNearby(null, [], null);
    this.showDetail();
    fill(byId('detail-head'), el('span', { class: 'kr-kind', data: { kind: 'cctv' }, text: '도로 CCTV' }), el('h2', { class: 'kr-detail-title', text: camera.name }));
    fill(byId('detail-body'), el('p', { class: 'kr-text', text: '지도에서 직접 고른 카메라입니다. 사건과는 관계없습니다.' }));
    this.renderCctv();
    this.player.open({ id: camera.id, name: camera.name });
  }

  /* ---------------------------------------------------------------------------------------------------------- */
  /* Detail                                                                                                     */
  /* ---------------------------------------------------------------------------------------------------------- */

  /** The head and the words of the detail. The video below is not touched. */
  private renderDetailText(): void {
    const selection = this.selection;
    if (!selection) return;
    const now = Date.now();
    const signature = `${incidentSignature(selection.incident)}|${selection.ended}`;
    if (signature === this.detailSignature) return;
    this.detailSignature = signature;
    fill(byId('detail-head'), ...renderDetailHead(selection.incident));
    fill(byId('detail-body'), ...renderDetailBody(selection.incident, selection.ended, now));
    byId('map-label').replaceChildren(el('strong', { text: headline(selection.incident) }), selection.ended ? ' 끝난 사건' : ' 선택됨');
  }

  private async loadNearby(entry: KoreaIncident): Promise<void> {
    const token = ++this.nearbyToken;
    if (!entry.hasCoordinates) {
      this.nearby = { status: 'idle' };
      this.renderCctv();
      return;
    }
    this.nearby = { status: 'loading' };
    this.renderCctv();
    try {
      const result = await fetchNearbyCameras(entry.lat, entry.lon);
      if (token !== this.nearbyToken) return;
      this.nearby = { status: 'ready', cameras: result.cameras, listSize: result.listSize };
      this.renderCctv();
      this.map?.setNearby({ lat: entry.lat, lon: entry.lon }, result.cameras, result.cameras[0]?.id ?? null);
      const first = result.cameras[0];
      if (first) this.player.open({ id: first.id, name: first.name });
    } catch {
      if (token !== this.nearbyToken) return;
      this.nearby = { status: 'failed' };
      this.renderCctv();
    }
  }

  private openNearby(camera: NearbyRoadCamera): void {
    this.player.open({ id: camera.id, name: camera.name });
  }

  /** The camera section: why there is none, or the tabs and the player. */
  private renderCctv(): void {
    const note = byId('cctv-note');
    const none = byId('cctv-none');
    const tabs = byId('cctv-tabs');
    const player = byId('player');
    const count = byId('cctv-count');
    const showMessage = (text: string) => {
      none.hidden = false;
      none.textContent = text;
      note.hidden = true;
      tabs.replaceChildren();
      player.hidden = true;
      count.textContent = '';
    };
    if (this.cameraOnly) {
      none.hidden = true;
      note.hidden = true;
      tabs.replaceChildren();
      count.textContent = '';
      player.hidden = false;
      return;
    }
    const entry = this.selection?.incident;
    if (!entry) return;
    if (!entry.hasCoordinates) {
      showMessage(noCameraReason(entry));
      return;
    }
    switch (this.nearby.status) {
      case 'loading':
        showMessage('가까운 카메라를 찾는 중입니다.');
        return;
      case 'failed':
        showMessage('가까운 카메라 목록을 받지 못했습니다. 이 사건을 다시 누르면 다시 찾습니다.');
        return;
      case 'idle':
        return;
      case 'ready':
        break;
    }
    const { cameras, listSize } = this.nearby;
    if (cameras.length === 0) {
      showMessage(listSize === 0
        ? '도로 CCTV 목록을 아직 받지 못했습니다. 목록을 모으면 가까운 카메라를 찾을 수 있습니다.'
        : `반경 ${NEARBY_RADIUS_M / 1000} km 안에 연결할 수 있는 도로 CCTV가 지금은 없습니다.`);
      return;
    }
    none.hidden = true;
    note.hidden = false;
    count.textContent = `${NEARBY_RADIUS_M / 1000} km 안 ${cameras.length}대, 가까운 순`;
    player.hidden = false;
    fill(tabs, ...cameras.map((camera, index) => {
      const active = this.player.camera?.id === camera.id || (!this.player.camera && index === 0);
      const tab = el('button', {
        class: 'kr-cam-tab', attrs: { type: 'button', role: 'tab', 'aria-selected': String(active) }, data: { id: camera.id },
      }, el('span', { class: 'kr-cam-n', text: String(index + 1) }), el('span', { class: 'kr-cam-name', text: shortCameraName(camera.name) }), ' ', el('span', { class: 'kr-num', text: distanceText(camera.distanceM) }));
      tab.title = `${camera.name} (${distanceText(camera.distanceM)})`;
      tab.addEventListener('click', () => this.player.open({ id: camera.id, name: camera.name }));
      return tab;
    }));
  }

  private onPlayerStatus(status: CameraStatus, camera: CameraRef): void {
    const nearby = this.nearby.status === 'ready' ? this.nearby.cameras : [];
    const index = nearby.findIndex((candidate) => candidate.id === camera.id);
    const meters = nearby[index]?.distanceM;
    byId('player-name').textContent = `${camera.name}${meters !== undefined ? ` (${distanceText(meters)})` : ''}`;
    const state = byId('player-state');
    state.dataset.phase = status.phase;
    // "실시간" is written only when the player has confirmed live playback.
    state.textContent = status.phase === 'live' ? '실시간' : status.phase === 'failed' ? '재생 실패' : '연결 중';
    const fail = byId('player-fail');
    byId('frame').hidden = status.phase === 'failed';
    if (status.phase === 'failed') {
      fail.hidden = false;
      const retry = el('button', { class: 'kr-retry', text: '다시 시도', attrs: { type: 'button' } });
      retry.addEventListener('click', () => this.player.retry());
      const nextCamera = nearby.find((candidate) => candidate.id !== camera.id && nearby.indexOf(candidate) > Math.max(index, -1)) ?? nearby.find((candidate) => candidate.id !== camera.id);
      const next = nextCamera ? el('button', { class: 'kr-retry', text: `${nextCamera.name} (${distanceText(nextCamera.distanceM)}) 열기`, attrs: { type: 'button' } }) : null;
      next?.addEventListener('click', () => this.player.open({ id: nextCamera?.id ?? '', name: nextCamera?.name ?? '' }));
      fill(fail, el('strong', { text: '이 카메라 영상을 재생하지 못했습니다' }), el('p', { text: status.reason }), el('div', { class: 'kr-fail-actions' }, retry, next));
    } else {
      fail.hidden = true;
      fill(fail);
    }
    for (const tab of byId('cctv-tabs').querySelectorAll<HTMLButtonElement>('.kr-cam-tab')) tab.setAttribute('aria-selected', String(tab.dataset.id === camera.id));
    this.map?.setActiveNearby(camera.id);
  }

  /* ---------------------------------------------------------------------------------------------------------- */
  /* Controls                                                                                                   */
  /* ---------------------------------------------------------------------------------------------------------- */

  private bindControls(): void {
    byId('refresh-btn').addEventListener('click', () => void this.refresh());
    byId('theme-btn').addEventListener('click', () => this.applyTheme(document.documentElement.dataset.theme === 'dark' ? 'light' : 'dark', true));
    byId('close-btn').addEventListener('click', () => this.closeDetail());
    byId('back-btn').addEventListener('click', () => this.closeDetail());
    byId('zoom-in').addEventListener('click', () => this.map?.zoomBy(1));
    byId('zoom-out').addEventListener('click', () => this.map?.zoomBy(-1));
    byId('zoom-all').addEventListener('click', () => this.map?.showAll());
    byId<HTMLInputElement>('sw-works').addEventListener('change', (event) => {
      this.filter.showConstruction = (event.target as HTMLInputElement).checked;
      this.afterFilterChanged();
    });
    byId<HTMLInputElement>('sw-cameras').addEventListener('change', (event) => void this.toggleAllCameras((event.target as HTMLInputElement).checked));
    const sourcesButton = byId('sources-btn');
    const panel = byId('sources-panel');
    sourcesButton.addEventListener('click', () => {
      panel.hidden = !panel.hidden;
      sourcesButton.setAttribute('aria-expanded', String(!panel.hidden));
    });
    document.addEventListener('click', (event) => {
      if (panel.hidden || (event.target instanceof Node && (panel.contains(event.target) || sourcesButton.contains(event.target)))) return;
      panel.hidden = true;
      sourcesButton.setAttribute('aria-expanded', 'false');
    });
    const list = byId('list');
    list.addEventListener('click', (event) => {
      const row = (event.target as HTMLElement).closest<HTMLElement>('.kr-row');
      if (row?.dataset.id) this.select(row.dataset.id);
    });
    list.addEventListener('keydown', (event) => this.onListKey(event));
    document.addEventListener('keydown', (event) => {
      if (event.key !== 'Escape' || !this.active) return;
      if (!byId('sources-panel').hidden) {
        byId('sources-panel').hidden = true;
        byId('sources-btn').setAttribute('aria-expanded', 'false');
        byId('sources-btn').focus();
      } else {
        this.closeDetail();
      }
    });
  }

  private onListKey(event: KeyboardEvent): void {
    const row = (event.target as HTMLElement).closest<HTMLElement>('.kr-row');
    if (!row) return;
    if (event.key === 'Enter' || event.key === ' ') {
      event.preventDefault();
      if (row.dataset.id) this.select(row.dataset.id);
      return;
    }
    const step = event.key === 'ArrowDown' ? 1 : event.key === 'ArrowUp' ? -1 : 0;
    const target = event.key === 'Home' ? byId('list').firstElementChild : event.key === 'End' ? byId('list').lastElementChild
      : step === 1 ? row.nextElementSibling : step === -1 ? row.previousElementSibling : null;
    if (!(target instanceof HTMLElement)) return;
    event.preventDefault();
    for (const other of byId('list').children) (other as HTMLElement).tabIndex = -1;
    target.tabIndex = 0;
    target.focus();
  }

  private async toggleAllCameras(on: boolean): Promise<void> {
    this.showAllCameras = on;
    if (!on) {
      this.map?.setAllCameras(null);
      this.mapMessage = '';
      this.renderMapNote();
      return;
    }
    try {
      this.map?.setAllCameras(await fetchAllCameras());
      if (!this.showAllCameras) this.map?.setAllCameras(null);
    } catch {
      this.showAllCameras = false;
      byId<HTMLInputElement>('sw-cameras').checked = false;
      this.mapMessage = '전체 CCTV 목록을 받지 못했습니다. 잠시 뒤 다시 켜 보세요.';
      this.renderMapNote();
    }
  }

  private storedTheme(): 'light' | 'dark' {
    return safeStorageGet(THEME_KEY) === 'dark' ? 'dark' : 'light';
  }

  private applyTheme(theme: 'light' | 'dark', store = false): void {
    document.documentElement.dataset.theme = theme;
    const button = byId('theme-btn');
    button.textContent = theme === 'dark' ? '주간' : '야간';
    button.setAttribute('aria-pressed', String(theme === 'dark'));
    // Storage is best effort: without it the theme still changes for this visit.
    if (store) safeStorageSet(THEME_KEY, theme);
    this.map?.applyTheme();
  }
}

