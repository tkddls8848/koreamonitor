/**
 * The map: MapLibre used directly. It draws the basemap, the province shapes, the alert shading and the 5 km ring as
 * map layers, and the incidents, the nearby cameras and the province badges as real buttons so the keyboard reaches
 * them. A refresh updates these in place: nothing here moves the view unless the viewer asks (a selection or a button).
 */
import * as maplibregl from 'maplibre-gl';
import maplibreWorkerUrl from 'maplibre-gl/dist/maplibre-gl-worker.mjs?worker&url';

import {
  ATTRIBUTION,
  LAYER_CAMERA_CLUSTER,
  LAYER_CAMERA_POINT,
  SOURCE_ALERTS,
  SOURCE_BASE,
  SOURCE_CAMERAS,
  SOURCE_PROVINCES,
  SOURCE_RING,
  applyPalette,
  createStyle,
  patternImage,
  readPalette,
} from './basemap.ts';
import { el } from './dom.ts';
import { KOREA_VIEW, circleRing, provinceCenter, readProvinceShapes, shapeBounds, zoomForRadius, type ProvinceShape } from './geo.ts';
import { MARK_SIZE, kindIcon } from './icons.ts';
import { distanceText, elapsedText, headline, isKind, type ProvinceAlert } from './model.ts';
import type { KoreaIncident, NearbyRoadCamera, RoadCamera } from './api.ts';

export const NEARBY_RADIUS_M = 5000;

export interface MapHandlers {
  readonly onSelectIncident: (id: string) => void;
  readonly onSelectProvince: (code: string) => void;
  readonly onSelectNearby: (camera: NearbyRoadCamera) => void;
  readonly onSelectCamera: (camera: RoadCamera) => void;
  /** True while the basemap tiles are failing; the shapes, markers and list still work. */
  readonly onBasemapProblem: (problem: boolean) => void;
}

/** Stacking of the marks: what matters most draws on top. */
const KIND_ORDER = ['공사', '대기', '기상', '통제', '고장', '재난', '지진', '교통사고'];

const reducedMotion = (): boolean => window.matchMedia('(prefers-reduced-motion: reduce)').matches;

interface IncidentMark {
  readonly marker: maplibregl.Marker;
  readonly button: HTMLButtonElement;
  readonly signature: string;
}

export class KoreaMap {
  private readonly incidentMarks = new Map<string, IncidentMark>();
  private readonly badgeMarkers = new Map<string, maplibregl.Marker>();
  private nearbyMarkers: maplibregl.Marker[] = [];
  private shapes: ProvinceShape[] = [];
  private alertsKey = '';
  private cameraListKey = '';
  private ready = false;
  private pending: Array<() => void> = [];
  private tilesFailing = false;
  private alertFeatures: unknown[] = [];

  private constructor(private readonly map: maplibregl.Map, private readonly handlers: MapHandlers, private readonly container: HTMLElement) {}

  /** Null when the browser cannot draw the map (no WebGL): the list and detail go on without it. */
  static create(container: HTMLElement, handlers: MapHandlers): KoreaMap | null {
    try {
      maplibregl.setWorkerUrl(maplibreWorkerUrl);
      const compact = window.matchMedia('(max-width: 768px)').matches;
      const map = new maplibregl.Map({
        container,
        style: createStyle(readPalette()),
        bounds: [[KOREA_VIEW.west, KOREA_VIEW.south], [KOREA_VIEW.east, KOREA_VIEW.north]],
        fitBoundsOptions: { padding: compact ? { top: 8, bottom: 30, left: 4, right: 4 } : 24 },
        attributionControl: false,
        maxPitch: 0,
        pitchWithRotate: false,
        dragRotate: false,
        touchPitch: false,
        minZoom: 5,
        maxZoom: 17,
        fadeDuration: 0,
      });
      map.touchZoomRotate.disableRotation();
      map.addControl(new maplibregl.AttributionControl({ compact, customAttribution: ATTRIBUTION }), 'bottom-right');
      // On a phone the attribution starts folded behind its (i) button, so it does not cover the small map.
      if (compact) container.querySelector('.maplibregl-ctrl-attrib')?.classList.remove('maplibregl-compact-show');
      const instance = new KoreaMap(map, handlers, container);
      instance.start();
      return instance;
    } catch {
      return null;
    }
  }

  private start(): void {
    const map = this.map;
    // The view is written on the element so a test, or someone debugging, can read it without reaching into the map.
    const publishView = () => {
      const { lat, lon, zoom } = this.view();
      this.container.dataset.view = `${lat.toFixed(4)},${lon.toFixed(4)},${zoom.toFixed(2)}`;
    };
    map.on('moveend', publishView);
    map.on('load', () => {
      publishView();
      this.installPatterns();
      this.ready = true;
      for (const task of this.pending.splice(0)) task();
    });
    map.on('error', (event) => {
      const sourceId = (event as { sourceId?: string }).sourceId;
      if (sourceId === SOURCE_BASE) this.setTilesFailing(true);
    });
    map.on('sourcedata', (event) => {
      // A tile of the basemap arrived, so the tiles work again.
      if (event.sourceId === SOURCE_BASE && 'tile' in event && event.tile && this.tilesFailing) this.setTilesFailing(false);
    });
    map.on('click', LAYER_CAMERA_CLUSTER, (event) => {
      const feature = map.queryRenderedFeatures(event.point, { layers: [LAYER_CAMERA_CLUSTER] })[0];
      const clusterId = feature?.properties?.cluster_id as number | undefined;
      const source = map.getSource(SOURCE_CAMERAS) as maplibregl.GeoJSONSource | undefined;
      if (clusterId === undefined || !source || feature?.geometry.type !== 'Point') return;
      const center = feature.geometry.coordinates as [number, number];
      void source.getClusterExpansionZoom(clusterId).then((zoom) => this.moveTo({ center, zoom: zoom + 0.5 })).catch(() => undefined);
    });
    map.on('click', LAYER_CAMERA_POINT, (event) => {
      const properties = event.features?.[0]?.properties;
      const geometry = event.features?.[0]?.geometry;
      if (!properties || geometry?.type !== 'Point') return;
      const [lon, lat] = geometry.coordinates as [number, number];
      this.handlers.onSelectCamera({ id: String(properties.id), name: String(properties.name), agency: '', type: String(properties.type), lat, lon });
    });
    for (const layer of [LAYER_CAMERA_CLUSTER, LAYER_CAMERA_POINT]) {
      map.on('mouseenter', layer, () => { map.getCanvas().style.cursor = 'pointer'; });
      map.on('mouseleave', layer, () => { map.getCanvas().style.cursor = ''; });
    }
    new ResizeObserver(() => map.resize()).observe(this.container);
  }

  private whenReady(task: () => void): void {
    if (this.ready) task();
    else this.pending.push(task);
  }

  private setTilesFailing(problem: boolean): void {
    if (this.tilesFailing === problem) return;
    this.tilesFailing = problem;
    this.handlers.onBasemapProblem(problem);
  }

  private installPatterns(): void {
    const palette = readPalette();
    for (const [name, image] of [['kr-hatch', patternImage('hatch', palette.warningPattern)], ['kr-dots', patternImage('dots', palette.advisoryPattern)]] as const) {
      if (this.map.hasImage(name)) this.map.removeImage(name);
      this.map.addImage(name, image, { pixelRatio: 1 });
    }
  }

  /** After `data-theme` changed. */
  applyTheme(): void {
    this.whenReady(() => {
      applyPalette(this.map, readPalette());
      this.installPatterns();
    });
  }

  /** The province shapes, from the boundary file. */
  get hasProvinces(): boolean {
    return this.shapes.length > 0;
  }

  setProvinces(collection: unknown): void {
    this.shapes = readProvinceShapes(collection);
    this.whenReady(() => (this.map.getSource(SOURCE_PROVINCES) as maplibregl.GeoJSONSource | undefined)?.setData(collection as GeoJSON.FeatureCollection));
    this.alertsKey = '';
  }

  /** Shades and badges the provinces under a warning or alert; the highest level paints, the badge counts. */
  setAlerts(alerts: ReadonlyMap<string, ProvinceAlert>): void {
    const key = JSON.stringify([...alerts.values()]);
    if (key === this.alertsKey) return;
    this.alertsKey = key;
    this.alertFeatures = this.shapes.filter((shape) => alerts.has(shape.code)).map((shape) => ({
      type: 'Feature',
      properties: { code: shape.code, level: alerts.get(shape.code)?.level },
      geometry: { type: 'MultiPolygon', coordinates: shape.polygons },
    }));
    this.whenReady(() => (this.map.getSource(SOURCE_ALERTS) as maplibregl.GeoJSONSource | undefined)
      ?.setData({ type: 'FeatureCollection', features: this.alertFeatures } as GeoJSON.FeatureCollection));
    for (const [code, marker] of this.badgeMarkers) {
      if (!alerts.has(code)) {
        marker.remove();
        this.badgeMarkers.delete(code);
      }
    }
    for (const shape of this.shapes) {
      const alert = alerts.get(shape.code);
      if (!alert) continue;
      const text = `${alert.level} ${alert.count}건`;
      const label = `${shape.name} ${text}`;
      const existing = this.badgeMarkers.get(shape.code);
      if (existing) {
        const button = existing.getElement();
        button.textContent = text;
        button.setAttribute('aria-label', label);
        button.dataset.level = alert.level;
        continue;
      }
      const button = el('button', { class: 'kr-badge', text, attrs: { type: 'button', 'aria-label': label, title: `${label}: 누르면 목록의 해당 항목을 엽니다` }, data: { level: alert.level } });
      button.addEventListener('click', (event) => {
        event.stopPropagation();
        this.handlers.onSelectProvince(shape.code);
      });
      const marker = new maplibregl.Marker({ element: button, anchor: 'center' }).setLngLat(provinceCenter(shape) as [number, number]).addTo(this.map);
      this.badgeMarkers.set(shape.code, marker);
    }
  }

  /** The incident marks, in place: only what changed is touched. */
  setIncidents(shown: readonly KoreaIncident[], selectedId: string | null, now: number): void {
    const wanted = new Set<string>();
    for (const entry of shown) {
      if (!entry.hasCoordinates || !isKind(entry.kind)) continue;
      wanted.add(entry.id);
      const label = `${entry.kind} ${headline(entry)} ${elapsedText(entry, now)}`.trim();
      const signature = `${entry.kind}|${entry.lat}|${entry.lon}|${headline(entry)}`;
      const existing = this.incidentMarks.get(entry.id);
      if (existing && existing.signature === signature) {
        // Same mark: only its spoken label moves on with the clock.
        existing.button.setAttribute('aria-label', label);
        existing.button.title = label;
        continue;
      }
      existing?.marker.remove();
      const size = MARK_SIZE[entry.kind];
      const button = el('button', { class: 'kr-marker', attrs: { type: 'button', 'aria-label': label, title: label }, data: { kind: entry.kind, id: entry.id } }, kindIcon(entry.kind, size, true));
      button.style.width = `${size}px`;
      button.style.height = `${size}px`;
      button.style.zIndex = String(10 + KIND_ORDER.indexOf(entry.kind));
      button.addEventListener('click', (event) => {
        event.stopPropagation();
        this.handlers.onSelectIncident(entry.id);
      });
      const marker = new maplibregl.Marker({ element: button, anchor: 'center' }).setLngLat([entry.lon, entry.lat]).addTo(this.map);
      this.incidentMarks.set(entry.id, { marker, button, signature });
    }
    for (const [id, mark] of this.incidentMarks) {
      if (wanted.has(id)) continue;
      mark.marker.remove();
      this.incidentMarks.delete(id);
    }
    this.setSelected(selectedId);
  }

  setSelected(id: string | null): void {
    for (const [markId, mark] of this.incidentMarks) {
      const selected = markId === id;
      mark.button.dataset.selected = selected ? 'true' : 'false';
      mark.button.setAttribute('aria-pressed', String(selected));
      if (selected) mark.button.style.zIndex = '60';
      else mark.button.style.zIndex = String(10 + KIND_ORDER.indexOf(mark.button.dataset.kind ?? ''));
    }
  }

  /** The ring and the cameras for the selected incident; null clears them. */
  setNearby(center: { lat: number; lon: number } | null, cameras: readonly NearbyRoadCamera[], activeId: string | null): void {
    for (const marker of this.nearbyMarkers) marker.remove();
    this.nearbyMarkers = [];
    this.whenReady(() => (this.map.getSource(SOURCE_RING) as maplibregl.GeoJSONSource | undefined)?.setData(center
      ? { type: 'FeatureCollection', features: [{ type: 'Feature', properties: {}, geometry: { type: 'Polygon', coordinates: [circleRing(center.lat, center.lon, NEARBY_RADIUS_M)] } }] } as unknown as GeoJSON.FeatureCollection
      : { type: 'FeatureCollection', features: [] }));
    if (!center) return;
    cameras.forEach((camera, index) => {
      const label = `카메라 ${index + 1} ${camera.name} ${distanceText(camera.distanceM)}`;
      const button = el('button', { class: 'kr-cam-marker', text: String(index + 1), attrs: { type: 'button', 'aria-label': label, title: label }, data: { active: camera.id === activeId ? 'true' : 'false', id: camera.id } });
      button.addEventListener('click', (event) => {
        event.stopPropagation();
        this.handlers.onSelectNearby(camera);
      });
      this.nearbyMarkers.push(new maplibregl.Marker({ element: button, anchor: 'center' }).setLngLat([camera.lon, camera.lat]).addTo(this.map));
    });
  }

  setActiveNearby(activeId: string | null): void {
    for (const marker of this.nearbyMarkers) {
      const button = marker.getElement();
      button.dataset.active = button.dataset.id === activeId ? 'true' : 'false';
    }
  }

  /** Every stored camera, clustered; null hides them. */
  setAllCameras(cameras: readonly RoadCamera[] | null): void {
    const key = cameras ? String(cameras.length) : '';
    if (key === this.cameraListKey) return;
    this.cameraListKey = key;
    this.whenReady(() => (this.map.getSource(SOURCE_CAMERAS) as maplibregl.GeoJSONSource | undefined)?.setData({
      type: 'FeatureCollection',
      features: (cameras ?? []).map((camera) => ({
        type: 'Feature', properties: { id: camera.id, name: camera.name, type: camera.type }, geometry: { type: 'Point', coordinates: [camera.lon, camera.lat] },
      })),
    } as GeoJSON.FeatureCollection));
  }

  private moveTo(options: { center: [number, number]; zoom: number }): void {
    if (reducedMotion()) this.map.jumpTo(options);
    else this.map.easeTo({ ...options, duration: 260 });
  }

  /** Centres a point incident at a zoom where the 5 km ring fits the pane. */
  focusPoint(lat: number, lon: number): void {
    this.map.resize();
    const { clientWidth, clientHeight } = this.container;
    this.moveTo({ center: [lon, lat], zoom: zoomForRadius(lat, NEARBY_RADIUS_M, clientWidth, clientHeight) });
  }

  /** Fits the provinces an area incident covers. */
  focusProvinces(codes: readonly string[]): void {
    const bounds = shapeBounds(this.shapes.filter((shape) => codes.includes(shape.code)));
    if (!bounds) return;
    this.map.resize();
    const options = { padding: 28, maxZoom: 9 };
    const target = [[bounds.west, bounds.south], [bounds.east, bounds.north]] as [[number, number], [number, number]];
    if (reducedMotion()) this.map.fitBounds(target, { ...options, animate: false });
    else this.map.fitBounds(target, { ...options, duration: 260 });
  }

  /** The whole country again. */
  showAll(): void {
    this.map.resize();
    const target = [[KOREA_VIEW.west, KOREA_VIEW.south], [KOREA_VIEW.east, KOREA_VIEW.north]] as [[number, number], [number, number]];
    const compact = window.matchMedia('(max-width: 768px)').matches;
    const padding = compact ? { top: 8, bottom: 30, left: 4, right: 4 } : 24;
    if (reducedMotion()) this.map.fitBounds(target, { padding, animate: false });
    else this.map.fitBounds(target, { padding, duration: 260 });
  }

  zoomBy(delta: number): void {
    if (reducedMotion()) this.map.jumpTo({ zoom: this.map.getZoom() + delta });
    else this.map.easeTo({ zoom: this.map.getZoom() + delta, duration: 200 });
  }

  /** Where the camera currently is, for tests and the live check. */
  view(): { lat: number; lon: number; zoom: number } {
    const center = this.map.getCenter();
    return { lat: center.lat, lon: center.lng, zoom: this.map.getZoom() };
  }

  resize(): void {
    this.map.resize();
  }
}
