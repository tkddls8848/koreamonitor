/**
 * The map's look (DESIGN.md section 9): a quiet daytime or night road map with Korean names, drawn from OpenFreeMap's
 * open vector tiles (OpenMapTiles schema, OpenStreetMap data). Roads and places show as you zoom in; parks, shops and
 * buildings are left out. Province shapes and the layers the screen fills in (alerts, 5 km ring, cameras) are part of
 * the same style, so they draw even when the tiles do not arrive.
 *
 * Colours are read from the CSS variables of the active theme, so the stylesheet is the one place they are set.
 */
import type { ExpressionSpecification, LayerSpecification, StyleSpecification } from 'maplibre-gl';

export const TILES_URL = 'https://tiles.openfreemap.org/planet';
export const GLYPHS_URL = 'https://tiles.openfreemap.org/fonts/{fontstack}/{range}.pbf';
export const ATTRIBUTION = '<a href="https://openfreemap.org" target="_blank" rel="noopener">OpenFreeMap</a> © <a href="https://www.openmaptiles.org/" target="_blank" rel="noopener">OpenMapTiles</a> Data from <a href="https://www.openstreetmap.org/copyright" target="_blank" rel="noopener">OpenStreetMap</a>';

export const SOURCE_BASE = 'base';
export const SOURCE_PROVINCES = 'kr-provinces';
export const SOURCE_ALERTS = 'kr-alerts';
export const SOURCE_RING = 'kr-ring';
export const SOURCE_CAMERAS = 'kr-cameras';

export const LAYER_CAMERA_CLUSTER = 'kr-cam-cluster';
export const LAYER_CAMERA_POINT = 'kr-cam-point';

export interface Palette {
  readonly sea: string;
  readonly land: string;
  readonly waterLine: string;
  readonly roadMajor: string;
  readonly roadMid: string;
  readonly roadMinor: string;
  readonly label: string;
  readonly labelHalo: string;
  readonly seaLabel: string;
  readonly countryLine: string;
  readonly provinceLine: string;
  readonly warningFill: string;
  readonly warningStroke: string;
  readonly advisoryFill: string;
  readonly advisoryStroke: string;
  readonly warningPattern: string;
  readonly advisoryPattern: string;
  readonly cameraFill: string;
  readonly cameraRing: string;
  readonly accent: string;
}

/** The active theme's colours. Call after `data-theme` is set. */
export function readPalette(): Palette {
  const style = getComputedStyle(document.documentElement);
  const value = (name: string, fallback: string) => style.getPropertyValue(name).trim() || fallback;
  return {
    sea: value('--map-sea', '#D8E6EE'),
    land: value('--map-land', '#F8F9F8'),
    waterLine: value('--map-water-line', '#C3D6E1'),
    roadMajor: value('--map-road-major', '#A9C0B6'),
    roadMid: value('--map-road', '#BFD1CA'),
    roadMinor: value('--map-road-minor', '#D9E3DF'),
    label: value('--map-label', '#4C606B'),
    labelHalo: value('--map-label-halo', '#F8F9F8'),
    seaLabel: value('--map-sea-label', '#5E7B8B'),
    countryLine: value('--map-country-line', '#8FA3AF'),
    provinceLine: value('--map-border', '#A2B5C0'),
    warningFill: value('--warn-warning-fill', 'rgba(198,40,40,0.25)'),
    warningStroke: value('--warn-warning-stroke', '#A81E1E'),
    advisoryFill: value('--warn-advisory-fill', 'rgba(204,132,0,0.22)'),
    advisoryStroke: value('--warn-advisory-stroke', '#9C5F00'),
    warningPattern: value('--warn-warning-pattern', 'rgba(168,30,30,0.42)'),
    advisoryPattern: value('--warn-advisory-pattern', 'rgba(156,95,0,0.48)'),
    cameraFill: value('--map-cctv-bg', '#1F2B33'),
    cameraRing: value('--map-cctv-ring', '#FFFFFF'),
    accent: value('--brand-accent', '#006B51'),
  };
}

/** What each themed paint property of the style takes from the palette; `applyPalette` walks this. */
interface Binding {
  readonly layer: string;
  readonly property: string;
  readonly color: keyof Palette;
}

const BINDINGS: Binding[] = [];

function bind(layer: LayerSpecification, bindings: ReadonlyArray<readonly [string, keyof Palette]>): LayerSpecification {
  for (const [property, color] of bindings) BINDINGS.push({ layer: layer.id, property, color });
  return layer;
}

const FONT_REGULAR = ['Noto Sans Regular'];
const FONT_BOLD = ['Noto Sans Bold'];

/** Korean name first; outside Korea, the local name. */
const NAME: ExpressionSpecification = ['coalesce', ['get', 'name:ko'], ['get', 'name']];

const classIn = (...classes: string[]): ExpressionSpecification => ['in', ['get', 'class'], ['literal', classes]];
const emptyCollection: GeoJSON.FeatureCollection = { type: 'FeatureCollection', features: [] };

/** The whole style. The data the screen supplies (provinces, alerts, ring, cameras) starts empty and is set later. */
export function createStyle(palette: Palette): StyleSpecification {
  BINDINGS.length = 0;
  const base = (id: string, type: LayerSpecification['type'], sourceLayer: string, rest: Record<string, unknown>) =>
    ({ id, type, source: SOURCE_BASE, 'source-layer': sourceLayer, ...rest }) as unknown as LayerSpecification;
  const road = (id: string, classes: string[], minzoom: number, color: keyof Palette, width: unknown) =>
    bind(base(id, 'line', 'transportation', {
      minzoom,
      filter: ['all', classIn(...classes), ['!', ['in', ['get', 'brunnel'], ['literal', ['tunnel']]]]],
      layout: { 'line-cap': 'round', 'line-join': 'round' },
      paint: { 'line-color': palette[color], 'line-width': width },
    }), [['line-color', color]]);

  const layers: LayerSpecification[] = [
    bind({ id: 'bg', type: 'background', paint: { 'background-color': palette.land } }, [['background-color', 'land']]),
    bind(base('water', 'fill', 'water', { paint: { 'fill-color': palette.sea } }), [['fill-color', 'sea']]),
    bind(base('waterway', 'line', 'waterway', {
      minzoom: 8, paint: { 'line-color': palette.waterLine, 'line-width': ['interpolate', ['linear'], ['zoom'], 8, 0.5, 14, 1.8] },
    }), [['line-color', 'waterLine']]),
    {
      id: 'alert-fill', type: 'fill', source: SOURCE_ALERTS,
      paint: { 'fill-color': ['match', ['get', 'level'], '경보', palette.warningFill, palette.advisoryFill] },
    } as LayerSpecification,
    {
      id: 'alert-pattern', type: 'fill', source: SOURCE_ALERTS,
      paint: { 'fill-pattern': ['match', ['get', 'level'], '경보', 'kr-hatch', 'kr-dots'] },
    } as LayerSpecification,
    bind({
      id: 'province-line', type: 'line', source: SOURCE_PROVINCES,
      paint: { 'line-color': palette.provinceLine, 'line-width': ['interpolate', ['linear'], ['zoom'], 5, 0.8, 10, 1.4], 'line-opacity': 0.9 },
    } as LayerSpecification, [['line-color', 'provinceLine']]),
    {
      id: 'alert-line-warning', type: 'line', source: SOURCE_ALERTS, filter: ['==', ['get', 'level'], '경보'],
      paint: { 'line-color': palette.warningStroke, 'line-width': 2.1 },
    } as LayerSpecification,
    {
      id: 'alert-line-advisory', type: 'line', source: SOURCE_ALERTS, filter: ['==', ['get', 'level'], '주의보'],
      paint: { 'line-color': palette.advisoryStroke, 'line-width': 1.55, 'line-dasharray': [5, 3] },
    } as LayerSpecification,
    road('road-minor', ['minor', 'service', 'track'], 13, 'roadMinor', ['interpolate', ['linear'], ['zoom'], 13, 0.6, 17, 3]),
    road('road-tertiary', ['tertiary'], 11.5, 'roadMinor', ['interpolate', ['linear'], ['zoom'], 11.5, 0.7, 17, 4]),
    road('road-secondary', ['secondary'], 9.5, 'roadMid', ['interpolate', ['linear'], ['zoom'], 9.5, 0.7, 17, 5]),
    road('road-primary', ['primary'], 8, 'roadMid', ['interpolate', ['linear'], ['zoom'], 8, 0.8, 17, 6]),
    road('road-trunk', ['trunk'], 5.5, 'roadMajor', ['interpolate', ['linear'], ['zoom'], 5.5, 0.8, 10, 1.6, 17, 8]),
    road('road-motorway', ['motorway'], 4.5, 'roadMajor', ['interpolate', ['linear'], ['zoom'], 4.5, 0.9, 10, 2, 17, 9]),
    bind(base('country-line', 'line', 'boundary', {
      filter: ['==', ['get', 'admin_level'], 2],
      paint: { 'line-color': palette.countryLine, 'line-width': 1.2, 'line-dasharray': [4, 2] },
    }), [['line-color', 'countryLine']]),
    {
      id: 'ring-fill', type: 'fill', source: SOURCE_RING, filter: ['==', ['geometry-type'], 'Polygon'],
      paint: { 'fill-color': palette.accent, 'fill-opacity': 0.07 },
    } as LayerSpecification,
    {
      id: 'ring-line', type: 'line', source: SOURCE_RING, filter: ['==', ['geometry-type'], 'Polygon'],
      paint: { 'line-color': palette.accent, 'line-width': 1.6, 'line-dasharray': [3, 2.5] },
    } as LayerSpecification,
    bind(base('label-water', 'symbol', 'water_name', {
      layout: { 'text-field': NAME, 'text-font': FONT_REGULAR, 'text-size': ['interpolate', ['linear'], ['zoom'], 4, 13, 9, 15], 'text-letter-spacing': 0.15 },
      paint: { 'text-color': palette.seaLabel, 'text-halo-color': palette.sea, 'text-halo-width': 1.2 },
    }), [['text-color', 'seaLabel'], ['text-halo-color', 'sea']]),
    bind(base('label-road', 'symbol', 'transportation_name', {
      minzoom: 11,
      filter: ['any', ['all', classIn('motorway', 'trunk'), ['>=', ['zoom'], 11]], ['all', classIn('primary', 'secondary'), ['>=', ['zoom'], 13]], ['>=', ['zoom'], 14.5]],
      layout: { 'symbol-placement': 'line', 'text-field': NAME, 'text-font': FONT_REGULAR, 'text-size': 11.5, 'text-letter-spacing': 0.04, 'symbol-spacing': 320 },
      paint: { 'text-color': palette.label, 'text-halo-color': palette.labelHalo, 'text-halo-width': 1.6 },
    }), [['text-color', 'label'], ['text-halo-color', 'labelHalo']]),
    bind(base('label-place-small', 'symbol', 'place', {
      minzoom: 9.5, filter: classIn('village', 'suburb', 'hamlet', 'neighbourhood', 'quarter', 'island'),
      layout: { 'text-field': NAME, 'text-font': FONT_REGULAR, 'text-size': ['interpolate', ['linear'], ['zoom'], 10, 12, 14, 14], 'text-max-width': 7 },
      paint: { 'text-color': palette.label, 'text-halo-color': palette.labelHalo, 'text-halo-width': 1.6 },
    }), [['text-color', 'label'], ['text-halo-color', 'labelHalo']]),
    bind(base('label-place-town', 'symbol', 'place', {
      minzoom: 6.5, filter: classIn('town'),
      layout: { 'text-field': NAME, 'text-font': FONT_REGULAR, 'text-size': ['interpolate', ['linear'], ['zoom'], 7, 12.5, 12, 15], 'text-max-width': 7 },
      paint: { 'text-color': palette.label, 'text-halo-color': palette.labelHalo, 'text-halo-width': 1.6 },
    }), [['text-color', 'label'], ['text-halo-color', 'labelHalo']]),
    bind(base('label-place-city', 'symbol', 'place', {
      minzoom: 4, filter: classIn('city'),
      layout: { 'text-field': NAME, 'text-font': FONT_BOLD, 'text-size': ['interpolate', ['linear'], ['zoom'], 5, 13.5, 11, 17], 'text-max-width': 7 },
      paint: { 'text-color': palette.label, 'text-halo-color': palette.labelHalo, 'text-halo-width': 1.8 },
    }), [['text-color', 'label'], ['text-halo-color', 'labelHalo']]),
    {
      id: LAYER_CAMERA_CLUSTER, type: 'circle', source: SOURCE_CAMERAS, filter: ['has', 'point_count'],
      paint: {
        'circle-color': palette.cameraFill, 'circle-stroke-color': palette.cameraRing, 'circle-stroke-width': 2,
        'circle-radius': ['step', ['get', 'point_count'], 13, 50, 16, 250, 20, 1000, 25],
      },
    } as LayerSpecification,
    {
      id: 'kr-cam-count', type: 'symbol', source: SOURCE_CAMERAS, filter: ['has', 'point_count'],
      layout: { 'text-field': ['get', 'point_count_abbreviated'], 'text-font': FONT_BOLD, 'text-size': 12, 'text-allow-overlap': true },
      paint: { 'text-color': palette.cameraRing },
    } as LayerSpecification,
    {
      id: LAYER_CAMERA_POINT, type: 'circle', source: SOURCE_CAMERAS, filter: ['!', ['has', 'point_count']],
      paint: { 'circle-color': palette.cameraFill, 'circle-stroke-color': palette.cameraRing, 'circle-stroke-width': 1.8, 'circle-radius': 5.5 },
    } as LayerSpecification,
  ];

  // Palette-driven layers that read the palette outside `bind` are repainted by name in applyPalette.
  return {
    version: 8,
    glyphs: GLYPHS_URL,
    sources: {
      [SOURCE_BASE]: { type: 'vector', url: TILES_URL, attribution: ATTRIBUTION },
      [SOURCE_PROVINCES]: { type: 'geojson', data: emptyCollection },
      [SOURCE_ALERTS]: { type: 'geojson', data: emptyCollection },
      [SOURCE_RING]: { type: 'geojson', data: emptyCollection },
      [SOURCE_CAMERAS]: { type: 'geojson', data: emptyCollection, cluster: true, clusterRadius: 46, clusterMaxZoom: 13 },
    },
    layers,
  } as unknown as StyleSpecification;
}

interface PaintTarget {
  setPaintProperty(layer: string, name: string, value: unknown): unknown;
  getLayer(id: string): unknown;
}

/** Repaints the style for the palette of the current theme. */
export function applyPalette(map: PaintTarget, palette: Palette): void {
  const set = (layer: string, property: string, value: unknown) => {
    if (map.getLayer(layer)) map.setPaintProperty(layer, property, value);
  };
  for (const { layer, property, color } of BINDINGS) set(layer, property, palette[color]);
  set('alert-fill', 'fill-color', ['match', ['get', 'level'], '경보', palette.warningFill, palette.advisoryFill]);
  set('alert-line-warning', 'line-color', palette.warningStroke);
  set('alert-line-advisory', 'line-color', palette.advisoryStroke);
  set('ring-fill', 'fill-color', palette.accent);
  set('ring-line', 'line-color', palette.accent);
  set(LAYER_CAMERA_CLUSTER, 'circle-color', palette.cameraFill);
  set(LAYER_CAMERA_CLUSTER, 'circle-stroke-color', palette.cameraRing);
  set('kr-cam-count', 'text-color', palette.cameraRing);
  set(LAYER_CAMERA_POINT, 'circle-color', palette.cameraFill);
  set(LAYER_CAMERA_POINT, 'circle-stroke-color', palette.cameraRing);
}

/** A 10x10 tile for a fill pattern: 45 degree hatching for 경보, dots for 주의보. */
export function patternImage(kind: 'hatch' | 'dots', color: string): ImageData {
  const size = 10;
  const canvas = document.createElement('canvas');
  canvas.width = size;
  canvas.height = size;
  const context = canvas.getContext('2d');
  if (!context) return new ImageData(size, size);
  context.strokeStyle = color;
  context.fillStyle = color;
  if (kind === 'hatch') {
    context.lineWidth = 1.4;
    context.beginPath();
    for (const k of [0, size, size * 2]) {
      context.moveTo(k + 1, -1);
      context.lineTo(-1, k + 1);
    }
    context.stroke();
  } else {
    for (const [x, y] of [[2.5, 2.5], [7.5, 7.5]] as const) {
      context.beginPath();
      context.arc(x, y, 1.15, 0, Math.PI * 2);
      context.fill();
    }
  }
  return context.getImageData(0, 0, size, size);
}
