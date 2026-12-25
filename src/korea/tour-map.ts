/**
 * The 구경 screen's map: every shown place as a real button where it is, with a house for 동네 and a mountain for
 * 관광지. Places too close to tell apart are one counted mark that zooms in; at street zoom they fan out instead. The
 * look, the tiles and the province outlines are the incident map's (basemap.ts, geo.ts); the outlines and the marks
 * stay when the tiles fail. It lives only while the screen is shown: destroy() releases the map.
 */
import * as maplibregl from 'maplibre-gl';
import maplibreWorkerUrl from 'maplibre-gl/dist/maplibre-gl-worker.mjs?worker&url';

import { ATTRIBUTION, SOURCE_BASE, SOURCE_PROVINCES, applyPalette, createStyle, readPalette } from './basemap.ts';
import { el, svg } from './dom.ts';
import { KOREA_VIEW } from './geo.ts';
import { clusterPoints, fanOffsets, type Cluster } from './tour-model.ts';
import type { PlaceGroup, TourPlace } from './tour-places.ts';

/** Marks closer than this are merged: the width of a finger. */
const GAP = 46;
/** From this zoom on, places that still touch are spread round their spot instead of counted. */
const FAN_ZOOM = 13;
/** A name is written under a mark only when no other mark is this near. */
const LABEL_ROOM = { x: 104, y: 48 };
const EDGE = 28;

export interface TourMapHandlers {
  readonly onSelect: (place: TourPlace) => void;
  readonly onBasemapProblem: (problem: boolean) => void;
}

/** A house for 동네, a mountain under the sun for 관광지. */
export function groupIcon(group: PlaceGroup): SVGSVGElement {
  const path = group === '동네'
    ? 'M3 11.5 12 4l9 7.5M6 10v9.5h12V10M10 19.5v-5h4v5'
    : 'M2.5 19 9 8.5l4 6.5 2.5-3.5L21.5 19zM17 7.5a1.8 1.8 0 1 0 0-3.6 1.8 1.8 0 0 0 0 3.6z';
  return svg('svg', { class: 'kr-tm-icon', attrs: { viewBox: '0 0 24 24', 'aria-hidden': 'true', focusable: 'false' } },
    svg('path', { attrs: { d: path, fill: 'none', stroke: 'currentColor', 'stroke-width': 2, 'stroke-linecap': 'round', 'stroke-linejoin': 'round' } }));
}

interface Mark {
  readonly marker: maplibregl.Marker;
  readonly button: HTMLButtonElement;
  readonly ids: readonly string[];
}

const homeBounds: [[number, number], [number, number]] = [[KOREA_VIEW.west, KOREA_VIEW.south], [KOREA_VIEW.east, KOREA_VIEW.north]];
// Room above for the hint and the switches that lie on the map.
const homePadding = () => (window.matchMedia('(max-width: 768px)').matches ? { top: 96, bottom: 22, left: 10, right: 58 } : { top: 100, bottom: 34, left: 24, right: 24 });
const reducedMotion = (): boolean => window.matchMedia('(prefers-reduced-motion: reduce)').matches;

export class TourMap {
  private places: readonly TourPlace[] = [];
  private current: TourPlace | null = null;
  private readonly marks = new Map<string, Mark>();
  private here: maplibregl.Marker | null = null;
  private readonly tip = el('div', { class: 'kr-tm-tip', attrs: { 'aria-hidden': 'true' } });
  private readonly observers: Array<{ disconnect: () => void }> = [];
  private tilesFailing = false;

  private constructor(private readonly map: maplibregl.Map, private readonly handlers: TourMapHandlers, private readonly container: HTMLElement) {}

  /** Null when the browser cannot draw a map (no WebGL). */
  static create(container: HTMLElement, handlers: TourMapHandlers): TourMap | null {
    try {
      maplibregl.setWorkerUrl(maplibreWorkerUrl);
      const compact = window.matchMedia('(max-width: 768px)').matches;
      const map = new maplibregl.Map({
        container,
        style: createStyle(readPalette()),
        bounds: homeBounds,
        fitBoundsOptions: { padding: homePadding() },
        attributionControl: false,
        keyboard: false,
        maxPitch: 0,
        pitchWithRotate: false,
        dragRotate: false,
        touchPitch: false,
        minZoom: 4.5,
        maxZoom: 16,
        fadeDuration: 0,
      });
      map.touchZoomRotate.disableRotation();
      map.addControl(new maplibregl.AttributionControl({ compact, customAttribution: ATTRIBUTION }), 'bottom-right');
      if (compact) container.querySelector('.maplibregl-ctrl-attrib')?.classList.remove('maplibregl-compact-show');
      const instance = new TourMap(map, handlers, container);
      instance.start();
      return instance;
    } catch {
      return null;
    }
  }

  private start(): void {
    const map = this.map;
    this.tip.hidden = true;
    this.container.append(this.tip);
    // The view is written on the element so a test can read it without reaching into the map.
    const publishView = () => {
      const center = map.getCenter();
      this.container.dataset.view = `${center.lat.toFixed(4)},${center.lng.toFixed(4)},${map.getZoom().toFixed(2)}`;
    };
    publishView();
    map.on('moveend', publishView);
    map.on('movestart', () => { this.tip.hidden = true; });
    map.on('zoomend', () => this.draw());
    map.on('error', (event) => {
      if ((event as { sourceId?: string }).sourceId === SOURCE_BASE) this.setTilesFailing(true);
    });
    map.on('sourcedata', (event) => {
      if (event.sourceId === SOURCE_BASE && 'tile' in event && event.tile) this.setTilesFailing(false);
    });
    const size = new ResizeObserver(() => {
      map.resize();
      this.draw();
    });
    size.observe(this.container);
    const theme = new MutationObserver(() => {
      if (map.isStyleLoaded()) applyPalette(map, readPalette());
      else void map.once('idle', () => applyPalette(map, readPalette()));
    });
    theme.observe(document.documentElement, { attributes: true, attributeFilter: ['data-theme'] });
    this.observers.push(size, theme);
  }

  private setTilesFailing(problem: boolean): void {
    if (this.tilesFailing === problem) return;
    this.tilesFailing = problem;
    this.handlers.onBasemapProblem(problem);
  }

  setProvinces(collection: unknown): void {
    const set = () => (this.map.getSource(SOURCE_PROVINCES) as maplibregl.GeoJSONSource | undefined)?.setData(collection as GeoJSON.FeatureCollection);
    if (this.map.getSource(SOURCE_PROVINCES)) set();
    else void this.map.once('load', set);
  }

  setPlaces(places: readonly TourPlace[]): void {
    this.places = places;
    this.draw();
  }

  /** Marks the playing place; `bring` pans to it when it is outside the view, keeping the zoom. */
  setCurrent(place: TourPlace, bring: boolean): void {
    this.current = place;
    this.tip.hidden = true;
    if (bring) {
      const point = this.map.project([place.lon, place.lat]);
      const { clientWidth, clientHeight } = this.container;
      if (point.x < EDGE || point.y < EDGE || point.x > clientWidth - EDGE || point.y > clientHeight - EDGE) {
        this.move({ center: [place.lon, place.lat], zoom: this.map.getZoom() });
      }
    }
    this.highlight();
  }

  /** The whole country again. */
  showAll(): void {
    this.map.resize();
    this.map.fitBounds(homeBounds, { padding: homePadding(), ...(reducedMotion() ? { animate: false } : { duration: 300 }) });
  }

  zoomBy(delta: number): void {
    if (reducedMotion()) this.map.jumpTo({ zoom: this.map.getZoom() + delta });
    else this.map.easeTo({ zoom: this.map.getZoom() + delta, duration: 200 });
  }

  destroy(): void {
    for (const observer of this.observers) observer.disconnect();
    this.marks.clear();
    this.map.remove();
    this.container.replaceChildren();
    delete this.container.dataset.view;
  }

  private move(options: { center: [number, number]; zoom: number }): void {
    if (reducedMotion()) this.map.jumpTo(options);
    else this.map.easeTo({ ...options, duration: 300 });
  }

  private draw(): void {
    const byId = new Map(this.places.map((place) => [place.id, place]));
    const points = this.places.map((place) => {
      const { x, y } = this.map.project([place.lon, place.lat]);
      return { id: place.id, x, y };
    });
    const clusters = clusterPoints(points, GAP);
    const fanned = this.map.getZoom() >= FAN_ZOOM;
    const wanted = new Map<string, { cluster: Cluster; offset: readonly [number, number] }>();
    for (const cluster of clusters) {
      if (cluster.ids.length === 1) wanted.set(cluster.ids[0]!, { cluster, offset: [0, 0] });
      else if (fanned) {
        const offsets = fanOffsets(cluster.ids.length, GAP);
        cluster.ids.forEach((id, index) => wanted.set(id, { cluster: { ids: [id], x: cluster.x, y: cluster.y }, offset: offsets[index]! }));
      } else wanted.set(cluster.ids.join(' '), { cluster, offset: [0, 0] });
    }
    for (const [key, mark] of this.marks) {
      if (wanted.has(key)) continue;
      mark.marker.remove();
      this.marks.delete(key);
    }
    for (const [key, { cluster, offset }] of wanted) {
      // A single place stands on its own point; a counted or fanned mark on the middle of its group.
      const single = cluster.ids.length === 1 ? byId.get(cluster.ids[0]!)! : null;
      const moved = offset[0] !== 0 || offset[1] !== 0;
      const at = single && !moved ? [single.lon, single.lat] as [number, number] : this.map.unproject([cluster.x, cluster.y]);
      let mark = this.marks.get(key);
      if (!mark) {
        const button = single ? this.placeButton(single) : this.clusterButton(cluster.ids.map((id) => byId.get(id)!));
        const marker = new maplibregl.Marker({ element: button, anchor: 'center' }).setLngLat(at).addTo(this.map);
        mark = { marker, button, ids: cluster.ids };
        this.marks.set(key, mark);
      }
      mark.marker.setLngLat(at).setOffset([offset[0], offset[1]]);
    }
    this.label();
    this.highlight();
  }

  private label(): void {
    const at = [...this.marks.values()].map((mark) => {
      const point = this.map.project(mark.marker.getLngLat());
      const offset = mark.marker.getOffset();
      return { mark, x: point.x + offset.x, y: point.y + offset.y };
    });
    for (const one of at) {
      const room = one.mark.ids.length === 1 && at.every((other) => other === one || Math.abs(other.x - one.x) >= LABEL_ROOM.x || Math.abs(other.y - one.y) >= LABEL_ROOM.y);
      one.mark.button.dataset.label = String(room);
    }
  }

  private placeButton(place: TourPlace): HTMLButtonElement {
    const button = el('button', {
      class: 'kr-tm', attrs: { type: 'button', 'aria-label': `${place.name}, ${place.group}: ${place.sees}` }, data: { id: place.id, group: place.group },
    }, el('span', { class: 'kr-tm-dot' }, groupIcon(place.group)), el('span', { class: 'kr-tm-name', text: place.name, attrs: { 'aria-hidden': 'true' } }));
    button.addEventListener('click', (event) => {
      event.stopPropagation();
      this.tip.hidden = true;
      this.handlers.onSelect(place);
    });
    this.explain(button, place.name, `${place.group} · ${place.sees}`);
    return button;
  }

  private clusterButton(members: readonly TourPlace[]): HTMLButtonElement {
    const names = members.map((place) => place.name).join(', ');
    const groups = new Set(members.map((place) => place.group));
    const button = el('button', {
      class: 'kr-tm kr-tm-cluster', attrs: { type: 'button', 'aria-label': `풍경 ${members.length}곳: ${names}. 누르면 확대합니다` }, data: { ids: members.map((place) => place.id).join(' ') },
    }, el('span', { class: 'kr-tm-dot' },
      ...[...groups].map((group) => groupIcon(group)),
      el('span', { class: 'kr-tm-count kr-num', text: String(members.length) })));
    button.addEventListener('click', (event) => {
      event.stopPropagation();
      this.tip.hidden = true;
      this.zoomInto(members, event.detail === 0);
    });
    this.explain(button, `${members.length}곳 · 누르면 확대`, names);
    return button;
  }

  private zoomInto(members: readonly TourPlace[], fromKeyboard: boolean): void {
    const lons = members.map((place) => place.lon);
    const lats = members.map((place) => place.lat);
    const bounds: [[number, number], [number, number]] = [[Math.min(...lons), Math.min(...lats)], [Math.max(...lons), Math.max(...lats)]];
    const fit = this.map.cameraForBounds(bounds, { padding: 56, maxZoom: 14 });
    // Always closer than now, so that pressing a counted mark does something.
    const zoom = Math.max(fit?.zoom ?? 0, this.map.getZoom() + 1.5);
    const center: [number, number] = [(bounds[0][0] + bounds[1][0]) / 2, (bounds[0][1] + bounds[1][1]) / 2];
    if (fromKeyboard) {
      void this.map.once('moveend', () => {
        const ids = new Set(members.map((place) => place.id));
        [...this.marks.values()].find((mark) => mark.ids.some((id) => ids.has(id)))?.button.focus();
      });
    }
    this.move({ center, zoom });
  }

  private explain(button: HTMLButtonElement, title: string, text: string): void {
    const show = () => {
      this.tip.replaceChildren(el('strong', { text: title }), el('span', { text }));
      this.tip.hidden = false;
      const box = button.getBoundingClientRect();
      const frame = this.container.getBoundingClientRect();
      const left = Math.min(Math.max(6, box.left - frame.left + box.width / 2 - this.tip.offsetWidth / 2), frame.width - this.tip.offsetWidth - 6);
      const above = box.top - frame.top - this.tip.offsetHeight - 6;
      this.tip.style.left = `${Math.max(6, left)}px`;
      this.tip.style.top = `${above >= 6 ? above : box.bottom - frame.top + 6}px`;
    };
    const hide = () => { this.tip.hidden = true; };
    button.addEventListener('pointerenter', (event) => { if (event.pointerType !== 'touch') show(); });
    button.addEventListener('pointerleave', hide);
    button.addEventListener('focus', () => { if (button.matches(':focus-visible')) show(); });
    button.addEventListener('blur', hide);
  }

  /** The playing place is lit where it is drawn, and a flag over that spot names it. */
  private highlight(): void {
    const current = this.current;
    let holder: Mark | null = null;
    for (const mark of this.marks.values()) {
      const playing = current !== null && mark.ids.includes(current.id);
      mark.button.dataset.current = String(playing);
      if (playing) {
        holder = mark;
        mark.button.setAttribute('aria-current', 'true');
      } else mark.button.removeAttribute('aria-current');
    }
    if (!current) return;
    if (!this.here) {
      const flag = el('div', { class: 'kr-tm-here', attrs: { 'aria-hidden': 'true' } });
      this.here = new maplibregl.Marker({ element: flag, anchor: 'bottom' });
    }
    const flag = this.here.getElement();
    flag.textContent = `지금 보는 곳 · ${current.name}`;
    const at = holder ? holder.marker.getLngLat() : new maplibregl.LngLat(current.lon, current.lat);
    const offset = holder ? holder.marker.getOffset() : { x: 0, y: 0 };
    this.here.setLngLat(at).setOffset([offset.x, offset.y - 22]).addTo(this.map);
  }
}
