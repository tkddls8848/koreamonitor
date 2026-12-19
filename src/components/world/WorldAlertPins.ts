import type { Alert } from '@/services/alerts';
import {
  ALERT_STATUS_LABEL, alertPinKey, alertPrecisionRing, isAlertStatus, isMappable, layoutPins, type AlertStatusKey,
} from '@/services/alerts-view';
import { visibleWorldCopies } from '../map/world-copies';

type Project = (lat: number, lon: number) => { x: number; y: number } | null;
const R = 7;

function svg<K extends keyof SVGElementTagNameMap>(tag: K, attributes: Record<string, string | number> = {}): SVGElementTagNameMap[K] {
  const element = document.createElementNS('http://www.w3.org/2000/svg', tag);
  for (const [name, value] of Object.entries(attributes)) element.setAttribute(name, String(value));
  return element;
}

/**
 * State-shaped alert pins over the 2D map. The state is encoded by shape as well as colour:
 * filled circle = confirmed, half-filled = likely, dashed circle = single, dashed + dot = party-only,
 * cross = contradicted, grey dashed = expired. A dashed boundary ring marks an approximate place
 * (country or region precision). Pins that share a place fan out; more than six collapse into a count badge.
 *
 * The SVG fills the map stage (inset 0) like the impact overlay, so it never changes the canvas size.
 */
export class WorldAlertPins {
  readonly element = svg('svg', { class: 'wfs-pins', 'aria-label': '경보 위치' });
  private readonly layer = svg('g');
  private alerts: Alert[] = [];
  private selectedId: string | null = null;
  private frame: number | null = null;
  private resize = typeof ResizeObserver === 'undefined' ? null : new ResizeObserver(() => this.reproject());
  private readonly nodes = new Map<string, SVGGElement>();

  constructor(
    private readonly projector: () => Project | null,
    private readonly actions: { select(id: string, trigger: SVGElement): void; openCluster(ids: string[], key: string): void },
  ) {
    this.element.append(this.layer);
    this.resize?.observe(this.element);
    this.element.addEventListener('click', (event) => this.activate(event.target));
    this.element.addEventListener('keydown', (event) => {
      if (event.key !== 'Enter' && event.key !== ' ') return;
      event.preventDefault();
      this.activate(event.target);
    });
  }

  private activate(target: EventTarget | null): void {
    const node = target instanceof Element ? target.closest<SVGGElement>('.wfs-pin') : null;
    if (!node) return;
    const cluster = node.dataset.cluster;
    if (cluster) this.actions.openCluster(cluster.split(','), node.dataset.key ?? '');
    else if (node.dataset.alertId) this.actions.select(node.dataset.alertId, node);
  }

  setAlerts(alerts: readonly Alert[], selectedId: string | null): void {
    this.alerts = alerts.filter(isMappable);
    this.selectedId = selectedId;
    this.reproject();
  }

  setSelected(id: string | null): void {
    this.selectedId = id;
    for (const node of this.layer.querySelectorAll<SVGGElement>('.wfs-pin')) {
      const on = node.dataset.alertId === id;
      node.classList.toggle('wfs-pin-selected', on);
      node.setAttribute('aria-pressed', String(on));
    }
  }

  move(): void { this.reproject(); }

  reproject(): void {
    if (this.frame !== null) return;
    this.frame = requestAnimationFrame(() => {
      this.frame = null;
      this.draw();
    });
  }

  private draw(): void {
    const project = this.projector();
    const rect = this.element.getBoundingClientRect();
    const width = rect.width;
    if (!project || !width || !rect.height) { this.layer.replaceChildren(); this.nodes.clear(); return; }
    const period = Math.abs((project(0, 180)?.x ?? 0) - (project(0, -180)?.x ?? 0));
    const byId = new Map(this.alerts.map((alert) => [alert.id, alert]));
    const placements = layoutPins(this.alerts.map((alert) => ({ id: alert.id, key: alertPinKey(alert) })));
    const wanted = new Set<string>();
    // Strongest state last so it draws on top of a fanned-out group.
    const order = (id: string) => { const status = byId.get(id)?.status ?? 'expired'; return isAlertStatus(status) ? 5 - ['confirmed', 'likely', 'single', 'party-only', 'contradicted', 'expired'].indexOf(status) : 0; };
    placements.sort((a, b) => order(a.id) - order(b.id));
    for (const placement of placements) {
      const alert = byId.get(placement.id);
      if (!alert) continue;
      const base = alert.place ? project(alert.place.lat, alert.place.lon) : null;
      if (!base) continue;
      const copies = visibleWorldCopies(base.x - 40, base.x + 40, width, period);
      for (const copy of copies) {
        const x = base.x + copy * period + placement.dx;
        const y = base.y + placement.dy;
        if (y < -30 || y > rect.height + 30) continue;
        const id = `${placement.id}@${copy}${placement.cluster ? `#${placement.cluster.ids.join('+')}` : ''}`;
        wanted.add(id);
        let node = this.nodes.get(id);
        if (!node) {
          node = placement.cluster ? this.clusterNode(placement.cluster, alertPinKey(alert), byId) : this.pinNode(alert);
          this.nodes.set(id, node);
          this.layer.append(node);
        }
        node.setAttribute('transform', `translate(${x} ${y})`);
        // The copy at index 0 stays in the tab order; mirrored world copies are pointer-only.
        node.setAttribute('tabindex', copy === 0 ? '0' : '-1');
        if (!placement.cluster) this.styleSelected(node, this.selectedId === placement.id);
      }
    }
    for (const [id, node] of this.nodes) {
      if (!wanted.has(id)) { node.remove(); this.nodes.delete(id); }
    }
  }

  private styleSelected(node: SVGGElement, on: boolean): void {
    node.classList.toggle('wfs-pin-selected', on);
    node.setAttribute('aria-pressed', String(on));
  }

  private pinNode(alert: Alert): SVGGElement {
    const status: AlertStatusKey = isAlertStatus(alert.status) ? alert.status : 'expired';
    const node = svg('g', {
      class: 'wfs-pin', 'data-status': status, 'data-alert-id': alert.id, 'data-precision': alert.place?.precision ?? 'none',
      role: 'button', tabindex: 0, 'aria-pressed': 'false',
      'aria-label': `${ALERT_STATUS_LABEL[status]} · ${alert.claimKo || alert.claimOriginal}`,
    });
    const title = svg('title');
    title.textContent = `${ALERT_STATUS_LABEL[status]} · ${alert.claimKo || alert.claimOriginal}`;
    const ring = alertPrecisionRing(alert.place?.precision ?? 'none');
    node.append(title);
    if (ring) node.append(svg('circle', { class: 'wfs-pin-approx', r: ring }));
    node.append(svg('circle', { class: 'wfs-pin-hit', r: 13 }), svg('circle', { class: 'wfs-pin-halo', r: R + 4 }));
    switch (status) {
      case 'confirmed':
        node.append(svg('circle', { class: 'wfs-pin-body wfs-pin-filled', r: R }));
        break;
      case 'likely':
        node.append(svg('path', { class: 'wfs-pin-half', d: `M0 ${-R}A${R} ${R} 0 0 0 0 ${R}Z` }), svg('circle', { class: 'wfs-pin-body', r: R }));
        break;
      case 'contradicted':
        node.append(svg('path', { class: 'wfs-pin-cross', d: `M${-R + 1} ${-R + 1}L${R - 1} ${R - 1}M${R - 1} ${-R + 1}L${-R + 1} ${R - 1}` }));
        break;
      case 'party-only':
        node.append(svg('circle', { class: 'wfs-pin-body wfs-pin-dashed', r: R }), svg('circle', { class: 'wfs-pin-dot', r: 2 }));
        break;
      default:
        node.append(svg('circle', { class: 'wfs-pin-body wfs-pin-dashed', r: status === 'expired' ? R - 1 : R }));
    }
    return node;
  }

  private clusterNode(cluster: { count: number; ids: string[] }, key: string, byId: Map<string, Alert>): SVGGElement {
    const rank = ['confirmed', 'likely', 'single', 'party-only', 'contradicted', 'expired'];
    const top = cluster.ids.map((id) => byId.get(id)?.status ?? 'expired').sort((a, b) => rank.indexOf(a) - rank.indexOf(b))[0] ?? 'expired';
    const node = svg('g', {
      class: 'wfs-pin wfs-pin-cluster', 'data-status': top, 'data-cluster': cluster.ids.join(','), 'data-key': key,
      role: 'button', tabindex: 0, 'aria-label': `이 위치의 경보 ${cluster.count}건 모아 보기`,
    });
    const title = svg('title');
    title.textContent = `이 위치의 경보 ${cluster.count}건 · 눌러서 목록으로 보기`;
    const label = svg('text', { class: 'wfs-pin-count', 'text-anchor': 'middle', 'dominant-baseline': 'central' });
    label.textContent = String(cluster.count);
    node.append(title, svg('circle', { class: 'wfs-pin-hit', r: 15 }), svg('circle', { class: 'wfs-pin-body wfs-pin-cluster-body', r: 12 }), label);
    return node;
  }

  destroy(): void {
    this.resize?.disconnect();
    if (this.frame !== null) cancelAnimationFrame(this.frame);
    this.element.remove();
  }
}
