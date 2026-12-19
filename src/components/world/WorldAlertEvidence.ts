import type { Alert, AlertSource } from '@/services/alerts';
import {
  ALERT_CLASS_LABEL, ALERT_KIND_LABEL, ALERT_STANCE_LABEL, ALERT_STATUS_LABEL, ALERT_STATUS_MARK, alertAgo, alertClock,
  alertPlaceLine, alertSignalSummary, alertSourceLabel, isAlertStatus, isMappable, safeAlertUrl,
} from '@/services/alerts-view';

function node<K extends keyof HTMLElementTagNameMap>(tag: K, className: string, text?: string): HTMLElementTagNameMap[K] {
  const element = document.createElement(tag);
  element.className = className;
  if (text !== undefined) element.textContent = text;
  return element;
}

type AxisResult = 'match' | 'none' | 'nodata';
interface Axis { id: string; label: string; result: AxisResult; text: string }

/**
 * The five evidence axes of spec 5.1. Report coverage counts the independent outlets. A physical axis shows one of
 * three different states: `일치 N건`, `관측했으나 없음`, `자료 없음`. Matching satellite, ship and quake data to a place
 * arrives with the cross-check phase, so those axes read "자료 없음" here; they are never shown as zero.
 */
export function evidenceAxes(alert: Alert): Axis[] {
  // A policy notice is its own official record; satellite, ship and quake data do not apply to it.
  if (alert.kind === 'policy') return [];
  const official = alert.sources.filter((source) => source.sourceClass === 'official').length;
  const news = alert.sources.filter((source) => source.sourceClass !== 'official');
  const families = new Set(news.filter((source) => source.independent).map((source) => source.family)).size;
  const ukmto = alert.kind === 'maritime' ? official : 0;
  const ioda = alert.kind === 'outage' ? official : 0;
  const nodata = (id: string, label: string): Axis => ({ id, label, result: 'nodata', text: '자료 없음 · 아직 연결 전' });
  return [
    news.length > 0
      ? { id: 'reports', label: '보도·통신', result: 'match', text: `일치 ${news.length}건 · 독립 계열 ${families}곳` }
      : nodata('reports', '보도·통신'),
    nodata('firms', '열점'),
    ukmto > 0 ? { id: 'maritime', label: '해운(UKMTO·AIS)', result: 'match', text: `일치 ${ukmto}건 · UKMTO 공식 기록` } : nodata('maritime', '해운(UKMTO·AIS)'),
    ioda > 0 ? { id: 'outage', label: '통신(IODA)', result: 'match', text: `일치 ${ioda}건 · IODA 측정` } : nodata('outage', '통신(IODA)'),
    nodata('quake', '지진(USGS)'),
  ];
}

/** Evidence panel for one alert: claim, state and reason, source timeline, axes, disputes and history. */
export class WorldAlertEvidence {
  readonly element = node('aside', 'wfs-alert-evidence');
  private readonly body = node('div', 'wfs-alert-evidence-body');
  private readonly back = node('button', 'wfs-alert-back', '← 목록');
  private currentId: string | null = null;

  constructor(private readonly onClose: () => void) {
    this.element.hidden = true;
    this.element.setAttribute('aria-label', '경보 근거');
    this.element.setAttribute('role', 'region');
    this.back.type = 'button';
    this.back.addEventListener('click', () => this.onClose());
    const header = node('header', 'wfs-alert-evidence-header');
    const close = node('button', 'wfs-alert-close', '닫기');
    close.type = 'button';
    close.addEventListener('click', () => this.onClose());
    header.append(this.back, close);
    this.element.append(header, this.body);
  }

  get id(): string | null { return this.currentId; }

  show(alert: Alert, now = Date.now()): void {
    this.currentId = alert.id;
    this.element.hidden = false;
    this.element.dataset.status = alert.status;
    this.body.replaceChildren(...this.sections(alert, now));
    this.body.scrollTop = 0;
  }

  hide(): void {
    this.currentId = null;
    this.element.hidden = true;
    this.body.replaceChildren();
  }

  focusHeading(): void {
    this.back.focus({ preventScroll: true });
  }

  private sections(alert: Alert, now: number): HTMLElement[] {
    const status = isAlertStatus(alert.status) ? alert.status : 'expired';
    const out: HTMLElement[] = [];

    const claim = node('section', 'wfs-alert-claim-block');
    const state = node('span', 'wfs-alert-state', `${ALERT_STATUS_MARK[status]} ${ALERT_STATUS_LABEL[status]}`);
    state.dataset.status = status;
    const heading = node('h3', 'wfs-alert-evidence-claim', alert.claimKo || alert.claimOriginal);
    claim.append(state);
    if (alert.disputed) claim.append(node('span', 'wfs-alert-disputed', '논쟁 중'));
    claim.append(heading);
    if (alert.claimOriginal && alert.claimOriginal !== alert.claimKo) claim.append(node('p', 'wfs-alert-original', `원문: ${alert.claimOriginal}`));
    claim.append(node('p', 'wfs-alert-reason', alert.reasonKo), node('p', 'wfs-alert-rule', `규칙 ${alert.statusRule}`));
    const when = [`최초 ${alertClock(alert.firstSeenAt)}`, `마지막 ${alertClock(alert.lastSeenAt)} (${alertAgo(alert.lastSeenAt, now)})`];
    if (alert.occurredAt > 0) when.push(`사건 ${alertClock(alert.occurredAt)}`);
    const where = `${ALERT_KIND_LABEL[alert.kind] ?? alert.kind} · ${alertPlaceLine(alert)}${isMappable(alert) ? '' : ' (지도에 표시하지 않고 목록에만 둡니다)'}`;
    claim.append(node('p', 'wfs-alert-where', where), node('p', 'wfs-alert-when', when.join(' · ')));
    const signals = alertSignalSummary(alert);
    if (signals) claim.append(node('p', 'wfs-alert-signals', signals));
    out.push(claim);

    const disputes = alert.sources.filter((source) => source.stance === 'contradicts');
    if (alert.disputed || status === 'contradicted' || disputes.length) {
      const block = node('section', 'wfs-alert-disputes');
      block.append(node('h4', 'wfs-alert-section-title', '반박·논쟁'));
      block.append(node('p', 'wfs-alert-dispute-note', status === 'contradicted' ? '반대 보도가 있어 반박됨으로 분류됐습니다.' : '반대 보도가 있지만 지지하는 독립 보도가 더 많아 상태는 유지됩니다.'));
      const list = node('ul', 'wfs-alert-timeline');
      for (const source of disputes) list.append(this.sourceLine(source));
      block.append(list);
      out.push(block);
    }

    const timeline = node('section', 'wfs-alert-sources');
    timeline.append(node('h4', 'wfs-alert-section-title', `출처 타임라인 · ${alert.sources.length}건`));
    const sorted = [...alert.sources].sort((a, b) => a.publishedAt - b.publishedAt);
    const list = node('ul', 'wfs-alert-timeline');
    list.setAttribute('aria-label', '출처');
    for (const source of sorted) list.append(this.sourceLine(source));
    timeline.append(list);
    out.push(timeline);

    const axes = node('section', 'wfs-alert-axes');
    axes.append(node('h4', 'wfs-alert-section-title', '근거 5축'));
    const axisList = node('ul', 'wfs-alert-axis-list');
    const axisRows = evidenceAxes(alert);
    if (!axisRows.length) axes.append(node('p', 'wfs-alert-axis-note', '정책 공시는 공식 1차 출처가 곧 근거입니다. 위성·선박·지진 근거는 해당 없음입니다.'));
    for (const axis of axisRows) {
      const row = node('li', 'wfs-alert-axis');
      row.dataset.result = axis.result;
      row.append(node('span', 'wfs-alert-axis-label', axis.label), node('span', 'wfs-alert-axis-text', axis.text));
      axisList.append(row);
    }
    if (axisRows.length) axes.append(axisList);
    out.push(axes);

    if (alert.history.length) {
      const history = node('details', 'wfs-alert-history');
      history.append(node('summary', 'wfs-alert-history-summary', `상태 이력 ${alert.history.length}건`));
      const entries = node('ul', 'wfs-alert-history-list');
      for (const entry of alert.history) {
        const from = entry.from && isAlertStatus(entry.from) ? ALERT_STATUS_LABEL[entry.from] : '처음';
        const to = isAlertStatus(entry.to) ? ALERT_STATUS_LABEL[entry.to] : entry.to;
        entries.append(node('li', 'wfs-alert-history-item', `${alertClock(entry.at)} · ${from} → ${to} · ${entry.ruleId}`));
      }
      history.append(entries);
      out.push(history);
    }
    return out;
  }

  private sourceLine(source: AlertSource): HTMLLIElement {
    const line = node('li', 'wfs-alert-source');
    line.dataset.independent = String(source.independent);
    line.dataset.stance = source.stance;
    const href = safeAlertUrl(source.url);
    const name = href ? node('a', 'wfs-alert-source-name', alertSourceLabel(source)) : node('span', 'wfs-alert-source-name', alertSourceLabel(source));
    if (name instanceof HTMLAnchorElement) { name.href = href; name.target = '_blank'; name.rel = 'noopener noreferrer'; }
    const tags = [ALERT_CLASS_LABEL[source.sourceClass] ?? source.sourceClass, ALERT_STANCE_LABEL[source.stance] ?? '',
      source.independent ? '독립 출처로 계산' : '', source.inWindow ? '' : '72시간 이후 보도', source.aiExtracted ? 'AI 추출' : '']
      .filter(Boolean).join(' · ');
    line.append(name, node('span', 'wfs-alert-source-time', alertClock(source.publishedAt)), node('span', 'wfs-alert-source-tags', tags));
    if (source.title) line.append(node('span', 'wfs-alert-source-title', source.title));
    return line;
  }

  destroy(): void {
    this.element.remove();
  }
}
