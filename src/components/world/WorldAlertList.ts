import type { Alert, GetAlertsResponse } from '@/services/alerts';
import {
  ALERT_DEFAULT_STATUSES, ALERT_KIND_FILTERS, ALERT_KIND_LABEL, ALERT_STANCE_LABEL, ALERT_STATUS_LABEL, ALERT_STATUS_MARK,
  ALERT_STATUS_ORDER, alertAgo, alertClock, alertSignalSummary, alertSourceLabel, filterAlerts, isAlertStatus, safeAlertUrl, ALERT_CLASS_LABEL,
} from '@/services/alerts-view';
import '@/styles/alert-list.css';

function node<K extends keyof HTMLElementTagNameMap>(tag: K, className: string, text?: string): HTMLElementTagNameMap[K] {
  const element = document.createElement(tag);
  element.className = className;
  if (text !== undefined) element.textContent = text;
  return element;
}

/**
 * Alert list beside the first-screen map. Every state comes from the rule engine
 * (shared/alert-state.js); this panel only shows it, with the reason and the sources.
 */
export class WorldAlertList {
  readonly element = node('aside', 'wfs-alerts');
  private readonly toggle = node('button', 'wfs-alerts-toggle');
  private readonly title = node('h2', 'wfs-alerts-title', '경보');
  private readonly total = node('span', 'wfs-alerts-total');
  private readonly body = node('div', 'wfs-alerts-body');
  private readonly statusChips = node('div', 'wfs-alerts-chips');
  private readonly kindChips = node('div', 'wfs-alerts-chips wfs-alerts-kinds');
  private readonly list = node('ul', 'wfs-alerts-list');
  private readonly notice = node('p', 'wfs-alerts-notice');
  private readonly footer = node('p', 'wfs-alerts-footer');
  private readonly statusButtons = new Map<string, HTMLButtonElement>();
  private readonly kindButtons = new Map<string, HTMLButtonElement>();
  private readonly statuses = new Set<string>(ALERT_DEFAULT_STATUSES);
  private kindFilter = 'all';
  private data: GetAlertsResponse | null = null;
  private collapsed = false;
  private hasData = false;

  constructor(private readonly onRetry: () => void = () => {}) {
    this.element.setAttribute('aria-label', '경보 목록');
    this.element.dataset.collapsed = 'false';
    this.toggle.type = 'button';
    this.toggle.addEventListener('click', () => this.setCollapsed(!this.collapsed));
    const header = node('header', 'wfs-alerts-header');
    header.append(this.title, this.total, this.toggle);
    this.body.id = 'wfs-alerts-body';
    this.toggle.setAttribute('aria-controls', this.body.id);
    this.statusChips.setAttribute('role', 'group');
    this.statusChips.setAttribute('aria-label', '상태 필터');
    this.kindChips.setAttribute('role', 'group');
    this.kindChips.setAttribute('aria-label', '종류 필터');
    for (const status of ALERT_STATUS_ORDER) {
      const button = node('button', 'wfs-alerts-chip');
      button.type = 'button';
      button.dataset.status = status;
      button.addEventListener('click', () => {
        if (this.statuses.has(status)) this.statuses.delete(status); else this.statuses.add(status);
        this.render();
      });
      this.statusButtons.set(status, button);
      this.statusChips.append(button);
    }
    for (const entry of ALERT_KIND_FILTERS) {
      const button = node('button', 'wfs-alerts-chip wfs-alerts-kind', entry.label);
      button.type = 'button';
      button.addEventListener('click', () => { this.kindFilter = entry.id; this.render(); });
      this.kindButtons.set(entry.id, button);
      this.kindChips.append(button);
    }
    this.list.setAttribute('aria-live', 'polite');
    this.body.append(this.statusChips, this.kindChips, this.notice, this.list, this.footer);
    this.element.append(header, this.body);
    this.setCollapsed(false);
    this.showLoading();
  }

  setCollapsed(collapsed: boolean): void {
    this.collapsed = collapsed;
    this.element.dataset.collapsed = String(collapsed);
    this.body.hidden = collapsed;
    this.toggle.textContent = collapsed ? '펼치기' : '접기';
    this.toggle.setAttribute('aria-expanded', String(!collapsed));
  }

  showLoading(): void {
    if (this.hasData) return;
    this.notice.hidden = false;
    this.notice.textContent = '경보 불러오는 중';
    this.list.replaceChildren();
  }

  /** A failed refresh keeps the list already shown. */
  showError(message = '경보를 불러오지 못했습니다'): void {
    if (this.hasData) {
      this.footer.textContent = `${message} · 마지막으로 받은 목록을 보여 줍니다`;
      return;
    }
    this.notice.hidden = false;
    this.notice.replaceChildren(document.createTextNode(`${message} `));
    const retry = node('button', 'wfs-alerts-retry', '다시 시도');
    retry.type = 'button';
    retry.addEventListener('click', () => this.onRetry());
    this.notice.append(retry);
    this.list.replaceChildren();
  }

  setData(data: GetAlertsResponse): void {
    this.data = data;
    this.hasData = true;
    this.render();
  }

  destroy(): void {
    this.element.remove();
  }

  private render(now = Date.now()): void {
    const data = this.data;
    if (!data) return;
    const byStatus = data.summary?.byStatus ?? {};
    this.total.textContent = `${data.summary?.total ?? data.alerts.length}건`;
    for (const status of ALERT_STATUS_ORDER) {
      const button = this.statusButtons.get(status)!;
      const on = this.statuses.has(status);
      button.textContent = `${ALERT_STATUS_MARK[status]} ${ALERT_STATUS_LABEL[status]} ${byStatus[status] ?? 0}`;
      button.setAttribute('aria-pressed', String(on));
    }
    for (const [id, button] of this.kindButtons) button.setAttribute('aria-pressed', String(id === this.kindFilter));
    const shown = filterAlerts(data.alerts, { statuses: this.statuses, kindFilter: this.kindFilter });
    this.list.replaceChildren(...shown.map((alert) => this.row(alert, now)));
    this.notice.hidden = shown.length > 0;
    this.notice.textContent = !data.generatedAt ? '아직 수집된 경보가 없습니다' : '이 조건에 맞는 경보가 없습니다';
    const missing = (data.sources ?? []).filter((source) => source.status === 'missing').length;
    this.footer.textContent = [
      data.generatedAt ? `수집 ${alertAgo(data.generatedAt, now)}` : '',
      missing ? `입력 ${missing}곳 자료 없음` : '',
      '상태는 규칙으로 정하며 AI가 정하지 않습니다',
    ].filter(Boolean).join(' · ');
  }

  private row(alert: Alert, now: number): HTMLLIElement {
    const item = node('li', 'wfs-alerts-item');
    const details = node('details', 'wfs-alerts-details');
    const summary = node('summary', 'wfs-alerts-summary');
    const status = isAlertStatus(alert.status) ? alert.status : 'expired';
    item.dataset.status = status;
    item.dataset.kind = alert.kind;
    const chip = node('span', 'wfs-alerts-state', `${ALERT_STATUS_MARK[status]} ${ALERT_STATUS_LABEL[status]}`);
    chip.dataset.status = status;
    const claim = node('span', 'wfs-alerts-claim', alert.claimKo || alert.claimOriginal);
    const reason = node('span', 'wfs-alerts-reason', alert.reasonKo);
    const place = alert.place?.name ? `${alert.place.name}${alert.place.precision === 'country' ? ' (국가 단위)' : ''}` : '';
    const meta = node('span', 'wfs-alerts-meta', [ALERT_KIND_LABEL[alert.kind] ?? alert.kind, place, alertAgo(alert.lastSeenAt, now)].filter(Boolean).join(' · '));
    summary.append(chip);
    if (alert.disputed) summary.append(node('span', 'wfs-alerts-disputed', '논쟁 중'));
    summary.append(claim, reason, meta);
    const signals = alertSignalSummary(alert);
    if (signals) summary.append(node('span', 'wfs-alerts-signals', signals));
    const sources = node('ul', 'wfs-alerts-sources');
    sources.setAttribute('aria-label', '출처');
    for (const source of alert.sources) {
      const line = node('li', 'wfs-alerts-source');
      line.dataset.independent = String(source.independent);
      const href = safeAlertUrl(source.url);
      const name = href ? node('a', 'wfs-alerts-source-name', alertSourceLabel(source)) : node('span', 'wfs-alerts-source-name', alertSourceLabel(source));
      if (name instanceof HTMLAnchorElement) { name.href = href; name.target = '_blank'; name.rel = 'noopener noreferrer'; }
      const tags = [ALERT_CLASS_LABEL[source.sourceClass] ?? source.sourceClass, ALERT_STANCE_LABEL[source.stance] ?? '',
        source.independent ? '독립 출처로 계산' : '', source.inWindow ? '' : '72시간 이후 보도', source.aiExtracted ? 'AI 추출' : '']
        .filter(Boolean).join(' · ');
      line.append(name, node('span', 'wfs-alerts-source-time', alertClock(source.publishedAt)), node('span', 'wfs-alerts-source-tags', tags));
      if (source.title) line.append(node('span', 'wfs-alerts-source-title', source.title));
      sources.append(line);
    }
    details.append(summary, sources);
    const rule = node('p', 'wfs-alerts-rule', `규칙 ${alert.statusRule}`);
    details.append(rule);
    item.append(details);
    return item;
  }
}
