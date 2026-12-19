import type { Alert } from '@/services/alerts';
import {
  ALERT_KIND_LABEL, ALERT_STATUS_LABEL, ALERT_STATUS_MARK, alertAgo, alertPlaceLine, alertSignalSummary, isAlertStatus, isMappable,
} from '@/services/alerts-view';

function node<K extends keyof HTMLElementTagNameMap>(tag: K, className: string, text?: string): HTMLElementTagNameMap[K] {
  const element = document.createElement(tag);
  element.className = className;
  if (text !== undefined) element.textContent = text;
  return element;
}

/**
 * Newest-first alert list beside the map. A row opens the evidence panel; the reason line says why the
 * rule engine chose the state. On a phone this is a bottom sheet with a handle.
 */
export class WorldAlertList {
  readonly element = node('aside', 'wfs-alert-list');
  private readonly sheetToggle = node('button', 'wfs-alert-sheet-toggle');
  private readonly title = node('h2', 'wfs-alert-list-title', '경보');
  private readonly count = node('span', 'wfs-alert-list-count');
  private readonly placeFilter = node('button', 'wfs-alert-place-filter');
  private readonly notice = node('p', 'wfs-alert-notice');
  private readonly list = node('ul', 'wfs-alert-rows');
  private selectedId: string | null = null;
  private hasData = false;

  constructor(private readonly actions: { select(id: string, trigger: HTMLElement): void; clearPlace(): void; retry(): void }) {
    this.element.setAttribute('aria-label', '경보 목록');
    this.element.dataset.sheet = 'peek';
    this.sheetToggle.type = 'button';
    this.sheetToggle.setAttribute('aria-controls', 'wfs-alert-rows');
    this.sheetToggle.addEventListener('click', () => this.setSheet(this.element.dataset.sheet === 'open' ? 'peek' : 'open'));
    this.list.id = 'wfs-alert-rows';
    this.list.setAttribute('aria-live', 'polite');
    this.placeFilter.type = 'button';
    this.placeFilter.hidden = true;
    this.placeFilter.addEventListener('click', () => this.actions.clearPlace());
    const header = node('header', 'wfs-alert-list-header');
    header.append(this.title, this.count, this.placeFilter);
    this.element.append(this.sheetToggle, header, this.notice, this.list);
    this.setSheet('peek');
    this.showLoading();
  }

  setSheet(state: 'peek' | 'open'): void {
    this.element.dataset.sheet = state;
    this.sheetToggle.textContent = state === 'open' ? '목록 접기' : '목록 펼치기';
    this.sheetToggle.setAttribute('aria-expanded', String(state === 'open'));
  }

  showLoading(): void {
    if (this.hasData) return;
    this.notice.hidden = false;
    this.notice.textContent = '경보 불러오는 중';
    this.list.replaceChildren();
  }

  /** A failed refresh keeps the rows already shown. */
  showError(message = '경보를 불러오지 못했습니다'): void {
    if (this.hasData) {
      this.notice.hidden = false;
      this.notice.textContent = `${message} · 마지막으로 받은 목록을 보여 줍니다`;
      return;
    }
    this.notice.hidden = false;
    this.notice.replaceChildren(document.createTextNode(`${message} `));
    const retry = node('button', 'wfs-alert-retry', '다시 시도');
    retry.type = 'button';
    retry.addEventListener('click', () => this.actions.retry());
    this.notice.append(retry);
    this.list.replaceChildren();
  }

  /** `shown` is already filtered and sorted. `empty` says whether no snapshot exists at all. */
  render(shown: readonly Alert[], selectedId: string | null, opts: { empty: boolean; placeLabel: string; now?: number }): void {
    this.hasData = true;
    this.selectedId = selectedId;
    const now = opts.now ?? Date.now();
    this.count.textContent = `${shown.length}건`;
    this.placeFilter.hidden = !opts.placeLabel;
    this.placeFilter.textContent = opts.placeLabel ? `${opts.placeLabel} ✕` : '';
    this.placeFilter.setAttribute('aria-label', opts.placeLabel ? `${opts.placeLabel} 필터 해제` : '');
    this.notice.hidden = shown.length > 0;
    this.notice.textContent = opts.empty ? '아직 수집된 경보가 없습니다' : '이 조건에 맞는 경보가 없습니다';
    this.list.replaceChildren(...shown.map((alert) => this.row(alert, now)));
  }

  setSelected(id: string | null): void {
    this.selectedId = id;
    for (const button of this.list.querySelectorAll<HTMLButtonElement>('.wfs-alert-row')) {
      button.setAttribute('aria-pressed', String(button.dataset.alertId === id));
    }
  }

  /** Move focus back to the row of an alert (after the evidence panel closes). */
  focusRow(id: string): void {
    this.list.querySelector<HTMLButtonElement>(`.wfs-alert-row[data-alert-id="${CSS.escape(id)}"]`)?.focus({ preventScroll: false });
  }

  private row(alert: Alert, now: number): HTMLLIElement {
    const item = node('li', 'wfs-alert-item');
    const status = isAlertStatus(alert.status) ? alert.status : 'expired';
    const button = node('button', 'wfs-alert-row');
    button.type = 'button';
    button.dataset.alertId = alert.id;
    button.dataset.status = status;
    button.dataset.kind = alert.kind;
    button.setAttribute('aria-pressed', String(alert.id === this.selectedId));
    const top = node('span', 'wfs-alert-row-top');
    const state = node('span', 'wfs-alert-state', `${ALERT_STATUS_MARK[status]} ${ALERT_STATUS_LABEL[status]}`);
    state.dataset.status = status;
    top.append(state);
    if (alert.disputed) top.append(node('span', 'wfs-alert-disputed', '논쟁 중'));
    top.append(node('span', 'wfs-alert-time', alertAgo(alert.lastSeenAt, now)));
    const meta = [ALERT_KIND_LABEL[alert.kind] ?? alert.kind, alertPlaceLine(alert), isMappable(alert) ? '' : '지도에 표시 안 됨'].filter(Boolean).join(' · ');
    button.append(top, node('span', 'wfs-alert-claim', alert.claimKo || alert.claimOriginal), node('span', 'wfs-alert-reason', alert.reasonKo),
      node('span', 'wfs-alert-meta', meta));
    const signals = alertSignalSummary(alert);
    if (signals) button.append(node('span', 'wfs-alert-signals', signals));
    button.addEventListener('click', () => this.actions.select(alert.id, button));
    item.append(button);
    return item;
  }

  destroy(): void {
    this.element.remove();
  }
}
