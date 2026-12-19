import { ALERT_KIND_FILTERS, ALERT_STATUS_LABEL, ALERT_STATUS_MARK, ALERT_STATUS_ORDER } from '@/services/alerts-view';

function node<K extends keyof HTMLElementTagNameMap>(tag: K, className: string, text?: string): HTMLElementTagNameMap[K] {
  const element = document.createElement(tag);
  element.className = className;
  if (text !== undefined) element.textContent = text;
  return element;
}

/** Top bar of the alert screen: state chips (they are the filters) and kind chips. */
export class WorldAlertBar {
  readonly element = node('div', 'wfs-alert-bar');
  private readonly statusButtons = new Map<string, HTMLButtonElement>();
  private readonly kindButtons = new Map<string, HTMLButtonElement>();

  constructor(actions: { toggleStatus(status: string): void; chooseKind(id: string): void }) {
    const states = node('div', 'wfs-alert-chips');
    states.setAttribute('role', 'group');
    states.setAttribute('aria-label', '상태 필터');
    for (const status of ALERT_STATUS_ORDER) {
      const button = node('button', 'wfs-alert-chip');
      button.type = 'button';
      button.dataset.status = status;
      button.addEventListener('click', () => actions.toggleStatus(status));
      this.statusButtons.set(status, button);
      states.append(button);
    }
    const kinds = node('div', 'wfs-alert-chips wfs-alert-kinds');
    kinds.setAttribute('role', 'group');
    kinds.setAttribute('aria-label', '종류 필터');
    for (const entry of ALERT_KIND_FILTERS) {
      const button = node('button', 'wfs-alert-chip wfs-alert-kind', entry.label);
      button.type = 'button';
      button.dataset.kind = entry.id;
      button.addEventListener('click', () => actions.chooseKind(entry.id));
      this.kindButtons.set(entry.id, button);
      kinds.append(button);
    }
    this.element.append(states, node('span', 'wfs-alert-sep'), kinds);
  }

  update(counts: Record<string, number>, statuses: ReadonlySet<string>, kindFilter: string): void {
    for (const status of ALERT_STATUS_ORDER) {
      const button = this.statusButtons.get(status)!;
      button.textContent = `${ALERT_STATUS_MARK[status]} ${ALERT_STATUS_LABEL[status]} ${counts[status] ?? 0}`;
      button.setAttribute('aria-pressed', String(statuses.has(status)));
    }
    for (const [id, button] of this.kindButtons) button.setAttribute('aria-pressed', String(id === kindFilter));
  }
}
