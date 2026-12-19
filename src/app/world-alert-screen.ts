import type { Alert, GetAlertsResponse } from '@/services/alerts';
import { WorldAlertBar } from '@/components/world/WorldAlertBar';
import { WorldAlertEvidence } from '@/components/world/WorldAlertEvidence';
import { WorldAlertList } from '@/components/world/WorldAlertList';
import { WorldAlertPins } from '@/components/world/WorldAlertPins';
import {
  ALERT_DEFAULT_STATUSES, alertAgo, countByStatus, filterAlerts, isMappable,
} from '@/services/alerts-view';
import '@/styles/alert-list.css';

export interface AlertScreenHooks {
  projector(): ((lat: number, lon: number) => { x: number; y: number } | null) | null;
  /** Keep the point visible beside the open evidence panel. */
  focus(at: [number, number], panel: HTMLElement): void;
  endFocus(): void;
  openAnalysis(): void;
  retry(): void;
}

/**
 * The alert-centred first screen: filter chips, a pin layer on the 2D map, the newest-first list and the evidence
 * panel. It owns the selection and the filters; the host decides when it is shown and which slots hold each part.
 */
export class WorldAlertScreen {
  readonly bar: WorldAlertBar;
  readonly footer = document.createElement('div');
  readonly pins: WorldAlertPins;
  readonly list: WorldAlertList;
  readonly evidence: WorldAlertEvidence;
  private readonly footerText = document.createElement('span');
  private readonly statuses = new Set<string>(ALERT_DEFAULT_STATUSES);
  private kindFilter = 'all';
  private placeKey = '';
  private placeLabel = '';
  private data: GetAlertsResponse | null = null;
  private selectedId: string | null = null;
  private lastTrigger: HTMLElement | SVGElement | null = null;
  private shown = true;

  constructor(private readonly hooks: AlertScreenHooks) {
    this.bar = new WorldAlertBar({
      toggleStatus: (status) => {
        if (this.statuses.has(status)) this.statuses.delete(status); else this.statuses.add(status);
        this.refresh();
      },
      chooseKind: (id) => { this.kindFilter = id; this.refresh(); },
    });
    this.list = new WorldAlertList({
      select: (id, trigger) => this.select(id, trigger),
      clearPlace: () => { this.placeKey = ''; this.placeLabel = ''; this.refresh(); },
      retry: () => this.hooks.retry(),
    });
    this.pins = new WorldAlertPins(() => this.hooks.projector(), {
      select: (id, trigger) => this.select(id, trigger),
      openCluster: (ids, key) => this.openCluster(ids, key),
    });
    this.evidence = new WorldAlertEvidence(() => this.deselect(true));
    this.footer.className = 'wfs-alert-foot';
    this.footerText.className = 'wfs-alert-foot-text';
    const analysis = document.createElement('button');
    analysis.type = 'button';
    analysis.className = 'wfs-alert-analysis';
    analysis.textContent = '세계 분석 ▸';
    analysis.addEventListener('click', () => this.hooks.openAnalysis());
    this.footer.append(this.footerText, analysis);
    this.footerText.textContent = '경보 불러오는 중';
  }

  get selected(): string | null { return this.selectedId; }

  setData(raw: GetAlertsResponse): void {
    // An empty protobuf-JSON response may omit its empty lists.
    const data: GetAlertsResponse = { ...raw, alerts: Array.isArray(raw.alerts) ? raw.alerts : [], sources: Array.isArray(raw.sources) ? raw.sources : [] };
    this.data = data;
    if (this.selectedId && !data.alerts.some((alert) => alert.id === this.selectedId)) this.deselect(false);
    this.refresh();
  }

  showError(message = '경보를 불러오지 못했습니다'): void {
    this.list.showError(message);
    if (this.data) this.footerText.textContent = `${message} · 마지막으로 받은 목록을 보여 줍니다`;
    else this.footerText.textContent = message;
  }

  /** Alerts that pass the chips, newest update first. */
  visible(): Alert[] {
    return this.data ? filterAlerts(this.data.alerts, { statuses: this.statuses, kindFilter: this.kindFilter, placeKey: this.placeKey || undefined }) : [];
  }

  private refresh(now = Date.now()): void {
    const data = this.data;
    if (!data) return;
    const shown = this.visible();
    this.bar.update(countByStatus(data.alerts, this.kindFilter), this.statuses, this.kindFilter);
    this.list.render(shown, this.selectedId, { empty: !data.generatedAt, placeLabel: this.placeLabel, now });
    this.pins.setAlerts(shown, this.selectedId);
    const missing = (data.sources ?? []).filter((source) => source.status === 'missing').length;
    const unplaced = shown.filter((alert) => !isMappable(alert)).length;
    this.footerText.textContent = [
      data.generatedAt ? `수집 ${alertAgo(data.generatedAt, now)}` : '',
      `지도 ${shown.length - unplaced}건${unplaced ? ` · 위치 없음 ${unplaced}건(목록만)` : ''}`,
      missing ? `입력 ${missing}곳 자료 없음` : '',
      '상태는 규칙이 정하며 AI가 정하지 않습니다',
      '지명 © GeoNames(CC BY 4.0)',
    ].filter(Boolean).join(' · ');
  }

  /** Select by id from a pin or a row; the evidence panel replaces the list. */
  select(id: string, trigger: HTMLElement | SVGElement | null = null): void {
    const alert = this.data?.alerts.find((candidate) => candidate.id === id);
    if (!alert) return;
    this.selectedId = id;
    this.lastTrigger = trigger;
    this.evidence.show(alert);
    this.list.element.dataset.hidden = 'true';
    this.list.setSelected(id);
    this.pins.setSelected(id);
    this.evidence.element.dataset.open = 'true';
    this.evidence.focusHeading();
    if (isMappable(alert) && alert.place) this.hooks.focus([alert.place.lon, alert.place.lat], this.evidence.element);
  }

  /** Close the evidence panel. `restoreFocus` returns focus to the row or pin that opened it. */
  deselect(restoreFocus = false): void {
    if (!this.selectedId && this.evidence.element.hidden) return;
    const previous = this.selectedId;
    this.selectedId = null;
    this.evidence.hide();
    delete this.evidence.element.dataset.open;
    delete this.list.element.dataset.hidden;
    this.list.setSelected(null);
    this.pins.setSelected(null);
    this.hooks.endFocus();
    if (restoreFocus && previous) {
      const trigger = this.lastTrigger;
      if (trigger?.isConnected) trigger.focus({ preventScroll: true });
      else this.list.focusRow(previous);
    }
  }

  /** A pin cluster: show only the alerts at that place, in the list. */
  private openCluster(ids: string[], key: string): void {
    const first = this.data?.alerts.find((alert) => alert.id === ids[0]);
    this.placeKey = key;
    this.placeLabel = `${first?.place?.name || '이 위치'} ${ids.length}건`;
    this.deselect(false);
    this.refresh();
    this.list.setSheet('open');
  }

  /** On a phone the list is a sheet; a tap on the map folds it away so the pins are reachable. */
  collapseSheet(): void { this.list.setSheet('peek'); }

  setShown(shown: boolean): void {
    this.shown = shown;
    if (shown) this.pins.reproject();
    else this.deselect(false);
  }

  get isShown(): boolean { return this.shown; }

  move(): void { if (this.shown) this.pins.move(); }

  reproject(): void { if (this.shown) this.pins.reproject(); }

  destroy(): void {
    this.bar.element.remove();
    this.footer.remove();
    this.pins.destroy();
    this.list.destroy();
    this.evidence.destroy();
  }
}
