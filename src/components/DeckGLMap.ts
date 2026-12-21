import { bindMapControlDisclosure } from './map-control-disclosure';
import { MapDistanceControl } from './map-distance-control';
/**
 * DeckGLMap - WebGL-accelerated map visualization for desktop
 * Uses deck.gl for high-performance rendering of large datasets
 * Mobile devices gracefully degrade to the D3/SVG-based Map component
 */
import { MapLibreOverlay } from '@deck.gl/maplibre';
import type { Layer, LayersList, PickingInfo } from '@deck.gl/core';
import { GeoJsonLayer, ScatterplotLayer, PathLayer, IconLayer, TextLayer, PolygonLayer } from '@deck.gl/layers';
import type { IconLayerProps } from '@deck.gl/layers';
import * as maplibregl from 'maplibre-gl';
import maplibreWorkerUrl from 'maplibre-gl/dist/maplibre-gl-worker.mjs?worker&url';
import type { StyleSpecification } from 'maplibre-gl';
import type { FocusFitBounds } from '@/utils/focus-map';
import { FALLBACK_DARK_STYLE, FALLBACK_LIGHT_STYLE, getMapProvider, getMapTheme, isLightMapTheme } from '@/config/basemap';
import { getStyleForProvider } from '@/config/basemap-styles';
import Supercluster from 'supercluster';
import { createRoadCameraIndex, ROAD_CAMERA_CLUSTER_MAX_ZOOM, ROAD_CAMERA_LIST_LIMIT, type RoadCameraCluster, type RoadCameraIndex, type RoadCameraMarker } from './road-camera-clusters';
import type { RoadCamera } from '../../shared/road-cctv';
import type {
  MapLayers,
  Hotspot,
  NewsItem,
  NewsLocationMarker,
  InternetOutage,
  RelatedAsset,
  AssetType,
  AisDisruptionEvent,
  AisDensityZone,
  SocialUnrestEvent,
  AIDataCenter,
  MilitaryFlight,
  MilitaryVessel,
  MilitaryFlightCluster,
  MilitaryVesselCluster,
  NaturalEvent,
  UcdpGeoEvent,
  MapProtestCluster,
  MapDatacenterCluster,
  CyberThreat,
  MilitaryBaseEnriched,
  NuclearFacility,
} from '@/types';
import { fetchMilitaryBases, type MilitaryBaseCluster as ServerBaseCluster } from '@/services/military-bases';
import type { AirportDelayAlert, PositionSample } from '@/services/aviation';
import { fetchAircraftPositions } from '@/services/aviation';
import { type IranEvent, getIranEventColor, getIranEventRadius } from '@/services/conflict';
import { getMilitaryBaseColor } from '@/config/military-base-colors';
import { DECK_POINT_LAYER_CATEGORY, categoryForDeckLayerId, categoryGlyphForLayer, categoryGlyphSizePx, markerPixelRadius } from '@/config/map-layer-glyphs';
import { getCategoryGlyphAtlas, type CategoryGlyphAtlas } from './map-category-glyph-atlas';
import { getMineralColor } from '@/config/mineral-colors';
import { getWindColor } from '@/config/wind-colors';
import { CII_LEVEL_COLORS, type CiiLevel } from '@/config/cii-colors';
import type { GpsJamHex } from '@/services/gps-interference';
import { continuousTrack, pointNear, sweptSwath, type FootprintRing, type FrameBounds, type OrbitalTarget, type PassTrack, type TrackPoint } from '@/services/orbital/track-geometry';
import type { TrafficAnomaly as ProtoTrafficAnomaly, DdosLocationHit } from '@/generated/client/worldmonitor/infrastructure/v1/service_client';
import type { CrossBorderData, CrossBorderPoint, DisplacementFlow, InternalDisplacementData, InternalDisplacementRegion, InternalDisplacementRoute } from '@/services/displacement';
import type { Earthquake } from '@/services/earthquakes';
import type { ClimateAnomaly } from '@/services/climate';
import { ArcLayer } from '@deck.gl/layers';
import type { WeatherAlert } from '@/services/weather';
import { escapeHtml } from '@/utils/sanitize';
import { installLongPressContextMenu } from '@/utils/long-press';
import { corroborationLabelHtml } from '@/utils/corroboration-flag';
import {
  derivePipelinePublicBadge,
  type PipelineEvidenceInput,
  type PipelinePublicBadge,
} from '@/shared/pipeline-evidence';
import { getCachedPipelineRegistries } from '@/shared/pipeline-registry-store';
import {
  deriveStoragePublicBadge,
  type StorageEvidenceInput,
  type StoragePublicBadge,
} from '@/shared/storage-evidence';
import { getCachedStorageFacilityRegistry } from '@/shared/storage-facility-registry-store';
import { getCachedFuelShortageRegistry } from '@/shared/fuel-shortage-registry-store';
// getCountryCentroid is imported lower in the file alongside other
// country-geometry helpers; don't re-import it here.
import { tokenizeForMatch, matchKeyword, matchesAnyKeyword, findMatchingKeywords } from '@/utils/keyword-match';
import { getLocale, initI18n, t } from '@/services/i18n';
import type { ReservoirLevel } from '@/services/climate';
import { getCSSColor } from '@/utils/theme-colors';
import { isHollowStatus, reservoirHeadline, reservoirTone, reservoirToneRgb, statusLabel as reservoirStatusLabel } from './reservoir-levels-view';
import { statusLabel as popupStatusLabel, storageFacilityTypeLabel } from './map-popup-i18n';
import { debounce, rafSchedule, getCurrentTheme } from '@/utils/index';
import { createIdleAwareFrameProvider } from '@/utils/idle-aware-frame-provider';
import { isInputPending, scheduleYield } from '@/utils/after-paint';
import { showLayerWarning } from '@/utils/layer-warning';
import { ukmtoIncidentLabel, type UkmtoMapIncident } from '../../shared/ukmto-incidents';
import { localizeMapLabels } from '@/utils/map-locale';
import { markLcpDebug, recordDeckLayersDebug } from '@/utils/lcp-debug';
import { improveBasemapLabels } from '@/config/basemap-labels';
import type { WorldMapView, ThemeName } from '@/types/world-overview';
import { buildWorldHotspotLayer, buildWorldOverviewLayers } from './map/world-overview-layers';
import {
  createCountryHoverQueryController,
  resolveCountryForPointerInteraction,
  shouldRenderTradeAnimationFrame,
  shouldRunInputSensitiveMapWork,
  type CountryHoverQueryController,
} from './map/input-delay-interactions';
import { getCachedMilitaryBases, preloadMilitaryBases } from '@/services/military-base-config';
import {
  INTEL_HOTSPOTS,
  CONFLICT_ZONES,
  PIPELINES,
  PIPELINE_COLORS,
  STRATEGIC_WATERWAYS,
  SITE_VARIANT,
  PORTS,
  STOCK_EXCHANGES,
  FINANCIAL_CENTERS,
  CENTRAL_BANKS,
  COMMODITY_HUBS,
  GULF_INVESTMENTS,
  MINING_SITES,
  PROCESSING_PLANTS,
  COMMODITY_PORTS as COMMODITY_GEO_PORTS,
} from '@/config';
// Tech-geo + ai-datacenters + geo-map tables imported directly so their chunks stay
// off the eager @/config barrel and load only with this lazy renderer (#4404).
import { AI_DATA_CENTERS } from '@/config/ai-datacenters';
import { NUCLEAR_FACILITIES, ECONOMIC_CENTERS, CRITICAL_MINERALS, SANCTIONED_COUNTRIES_ALPHA2 } from '@/config/geo-map';
import type { GulfInvestment } from '@/types';
import { resolveTradeRouteSegments, TRADE_ROUTES as TRADE_ROUTES_LIST, type TradeRouteSegment, type TradeRouteStatus } from '@/config/trade-routes';
import type { ScenarioVisualState } from '@/config/scenario-templates';
import {
  getLayersForVariant,
  resolveLayerLabel,
  bindLayerSearch,
  getLayerExplanation,
  hasCuratedLayerExplanation,
  LAYER_REGISTRY,
  MAP_LAYER_GROUPS,
  MAP_LAYER_PRESETS,
  type MapVariant,
} from '@/config/map-layer-definitions';
import { layerExplanationLookup, renderLayerExplanationCard } from '@/utils/layer-explanation-card';
import { MapPopup, type PopupType } from './MapPopup';
import { renderMilitaryVesselTooltipHtml } from './deckgl-tooltip-renderers';
import type { GetChokepointStatusResponse } from '@/services/supply-chain';
import type { ChinaCorridorControlTower } from '../../shared/china-corridor-control-towers';
import {
  projectChinaCorridorOverlay,
  type ChinaCorridorOverlayProjection,
} from './map/china-corridor-overlay';
import {
  updateHotspotEscalation,
  getHotspotEscalation,
  setMilitaryData,
  setCIIGetter,
  setGeoAlertGetter,
} from '@/services/hotspot-escalation';
import { getCachedCountryScoreValue } from '@/services/cached-risk-scores';
import { getAlertsNearLocation } from '@/services/geo-convergence';
import type { RenewableInstallation } from '@/services/renewable-installations';
import {
  canonicalizeCountryCode,
  getCountriesGeoJson,
  getCountryAtCoordinates,
  getCountryBbox,
  getCountryCentroid,
} from '@/services/country-geometry';
import type { DiseaseOutbreakItem } from '@/services/disease-outbreaks';
import type { FeatureCollection, Geometry } from 'geojson';

import { setTrustedHtml, trustedHtml } from '@/utils/dom-utils';
import { summarizeRenderTiming, formatRenderTiming } from '@/components/map/render-timing';
import { DeferredHeavyCommit } from '@/components/map/deferred-layer-commit';
import { createDeckLoopRecovery } from '@/components/map/deck-loop-recovery';
import { ZoomHintGuard } from '@/components/map/zoom-hint-guard';
import { NOTAM_AIRSPACE_COLORS, notamAirspaceTooltip } from '@/components/map/notam-airspace-style';
import { NO2_ACTIVITY_LEGEND, no2ActivityFill, no2ActivityTooltip, NO2_ACTIVITY_COLORS } from '@/components/map/no2-activity-style';
import type { No2ActivityRegionView, No2ActivitySnapshot } from '@/services/economic/no2-activity';
import type { NotamAirspaceRestriction } from '@/services/notam-airspace';
import {
  type BBox,
  type BoundedFeature,
  culledIndices,
  geometryBounds,
  simplifyGeometry,
  zoomToSimplifyTolerance,
} from '@/components/map/conflict-zone-cull';
import {
  createCountryClickGestureTracker,
  finishCountryClickGesture,
  markCountryClickDrag,
  refreshCountryClickDragSuppression,
  shouldSuppressCountryClick,
  startCountryClickGesture,
  updateCountryClickGestureDrag,
  type CountryClickGestureTracker,
} from './map-interaction-guard';

/** deck.gl accessor shape: (datum, objectInfo) => value. */
type GlyphAccessor<T> = (d: unknown, info: unknown) => T;

export type TimeRange = '1h' | '6h' | '24h' | '48h' | '7d' | 'all';
export type DeckMapView = 'global' | 'america' | 'mena' | 'eu' | 'asia' | 'latam' | 'africa' | 'oceania';

export interface CountryClickPayload {
  shiftKey?: boolean;
  lat: number;
  lon: number;
  code?: string;
  name?: string;
}

interface DeckMapState {
  zoom: number;
  pan: { x: number; y: number };
  view: DeckMapView;
  layers: MapLayers;
  timeRange: TimeRange;
}

interface DeckGLMapOptions {
  chrome?: boolean;
  worldOverviewMode?: boolean;
  onProjectionChange?: () => void;
  mapLibreWorkerUrl?: string;
  /**
   * Fired when MapLibre cannot be (re)constructed after the initial ready
   * handshake — e.g. WebGL2 lost mid-session while recreating the fallback
   * basemap. MapContainer uses this to degrade to the SVG renderer.
   */
  onFatalError?: (error: unknown) => void;
}

interface HotspotWithBreaking extends Hotspot {
  hasBreaking?: boolean;
}


// View presets with longitude, latitude, zoom
const VIEW_PRESETS: Record<DeckMapView, { longitude: number; latitude: number; zoom: number }> = {
  global: { longitude: 0, latitude: 20, zoom: 1.5 },
  america: { longitude: -95, latitude: 38, zoom: 3 },
  mena: { longitude: 45, latitude: 28, zoom: 3.5 },
  eu: { longitude: 15, latitude: 50, zoom: 3.5 },
  asia: { longitude: 105, latitude: 35, zoom: 3 },
  latam: { longitude: -60, latitude: -15, zoom: 3 },
  africa: { longitude: 20, latitude: 5, zoom: 3 },
  oceania: { longitude: 135, latitude: -25, zoom: 3.5 },
};

const VIEWPORT_MOVEMENT_EVENT_KEY = 'worldMonitorViewportGeneration';

// Dashboard focus outline (#10453). The colour is the focus bar's accent
// (--green in main.css) for the basemap's brightness.
const FOCUS_CHOSEN_FILL_LAYER = 'country-focus-chosen-fill';
const FOCUS_CHOSEN_BORDER_LAYER = 'country-focus-chosen-border';
const FOCUS_NEIGHBOUR_BORDER_LAYER = 'country-focus-neighbour-border';
const FOCUS_OUTLINE_COLOR = { dark: '#44ff88', light: '#16a34a' } as const;
const FOCUS_OUTLINE_STYLE = {
  chosen: { width: 2, opacity: 0.95, fillOpacity: 0.06 },
  neighbour: { width: 1, opacity: 0.45 },
} as const;
function focusCodeFilter(codes: readonly string[]): maplibregl.FilterSpecification {
  return ['in', ['get', 'ISO3166-1-Alpha-2'], ['literal', [...codes]]] as maplibregl.FilterSpecification;
}

function focusFitPadding(container: HTMLElement): number {
  const size = Math.min(container.clientWidth || 0, container.clientHeight || 0);
  // Keep a frame on a phone-sized map without leaving MapLibre too little
  // room to fit at all.
  return size > 0 && size < 400 ? 20 : 40;
}

function lngLatOf(center: maplibregl.LngLatLike): { lng: number; lat: number } | null {
  if (Array.isArray(center)) return { lng: center[0], lat: center[1] };
  const c = center as { lng?: number; lon?: number; lat: number };
  const lng = c.lng ?? c.lon;
  return typeof lng === 'number' && Number.isFinite(lng) && Number.isFinite(c.lat) ? { lng, lat: c.lat } : null;
}
const DECK_IDLE_FRAME_INTERVAL_MS = 250;
const DECK_ACTIVE_FRAME_WINDOW_MS = 300;
// 'render' covers every map frame, including repaints deck itself requests.
const DECK_FRAME_WAKE_EVENTS = ['render', 'movestart', 'mousemove', 'mousedown', 'wheel', 'touchstart', 'click', 'resize'] as const;

type ViewportMovementEventData = {
  worldMonitorViewportGeneration?: unknown;
};

// Zoom thresholds for layer visibility and labels (matches old Map.ts)
// Zoom-dependent layer visibility and labels
const LAYER_ZOOM_THRESHOLDS: Partial<Record<keyof MapLayers, { minZoom: number; showLabels?: number }>> = {
  bases: { minZoom: 3, showLabels: 5 },
  nuclear: { minZoom: 3 },
  conflicts: { minZoom: 1, showLabels: 3 },
  economic: { minZoom: 3 },
  natural: { minZoom: 1, showLabels: 2 },
  datacenters: { minZoom: 5 },
  gulfInvestments: { minZoom: 2, showLabels: 5 },
};
// Export for external use
export { LAYER_ZOOM_THRESHOLDS };

// Theme-aware overlay color function — refreshed each buildLayers() call
function getOverlayColors() {
  const isLight = getCurrentTheme() === 'light';
  return {
    // Threat dots: IDENTICAL in both modes (user locked decision)
    hotspotHigh: [255, 68, 68, 200] as [number, number, number, number],
    hotspotElevated: [255, 165, 0, 200] as [number, number, number, number],
    hotspotLow: [255, 255, 0, 180] as [number, number, number, number],

    // Conflict zone fills: more transparent in light mode
    conflict: isLight
      ? [255, 0, 0, 60] as [number, number, number, number]
      : [255, 0, 0, 100] as [number, number, number, number],

    // Infrastructure/category markers: darker variants in light mode for map readability
    base: [0, 150, 255, 200] as [number, number, number, number],
    nuclear: isLight
      ? [180, 120, 0, 220] as [number, number, number, number]
      : [255, 215, 0, 200] as [number, number, number, number],
    datacenter: isLight
      ? [13, 148, 136, 200] as [number, number, number, number]
      : [0, 255, 200, 180] as [number, number, number, number],
    earthquake: [255, 100, 50, 200] as [number, number, number, number],
    vesselMilitary: [255, 100, 100, 220] as [number, number, number, number],
    protest: [255, 150, 0, 200] as [number, number, number, number],
    outage: [255, 50, 50, 180] as [number, number, number, number],
    trafficAnomaly: [255, 160, 0, 200] as [number, number, number, number],
    ddosHit: [180, 0, 255, 200] as [number, number, number, number],
    weather: [100, 150, 255, 180] as [number, number, number, number],
    startupHub: isLight
      ? [22, 163, 74, 220] as [number, number, number, number]
      : [0, 255, 150, 200] as [number, number, number, number],
    techHQ: [100, 200, 255, 200] as [number, number, number, number],
    accelerator: isLight
      ? [180, 120, 0, 220] as [number, number, number, number]
      : [255, 200, 0, 200] as [number, number, number, number],
    cloudRegion: [150, 100, 255, 180] as [number, number, number, number],
    stockExchange: isLight
      ? [20, 120, 200, 220] as [number, number, number, number]
      : [80, 200, 255, 210] as [number, number, number, number],
    financialCenter: isLight
      ? [0, 150, 110, 215] as [number, number, number, number]
      : [0, 220, 150, 200] as [number, number, number, number],
    centralBank: isLight
      ? [180, 120, 0, 220] as [number, number, number, number]
      : [255, 210, 80, 210] as [number, number, number, number],
    commodityHub: isLight
      ? [190, 95, 40, 220] as [number, number, number, number]
      : [255, 150, 80, 200] as [number, number, number, number],
    gulfInvestmentSA: [0, 168, 107, 220] as [number, number, number, number],
    gulfInvestmentUAE: [255, 0, 100, 220] as [number, number, number, number],
    ucdpStateBased: [255, 50, 50, 200] as [number, number, number, number],
    ucdpNonState: [255, 165, 0, 200] as [number, number, number, number],
    ucdpOneSided: [255, 255, 0, 200] as [number, number, number, number],
  };
}
// Initialize and refresh on every buildLayers() call
let COLORS = getOverlayColors();

// Marker shapes in a 32×32 box, drawn white so the icon layers tint them (mask: true).
// deck.gl fetches an icon atlas given as a URL, and CSP checks that fetch as
// connect-src. MCP Apps hosts allow data: images but not data: fetches, so the
// atlases are canvases, which deck.gl uploads without a request.
const MARKER_SHAPES = {
  square: 'M5 2H27A3 3 0 0 1 30 5V27A3 3 0 0 1 27 30H5A3 3 0 0 1 2 27V5A3 3 0 0 1 5 2Z',
  triangleUp: 'M16 2L30 28H2Z',
  hexagon: 'M16 2L28 9V23L16 30L4 23V9Z',
  plane: 'M16 2 L17.5 10 L17 12 L27 17 L27 19 L17 16 L17 24 L20 26.5 L20 28 L16 27 L12 28 L12 26.5 L15 24 L15 16 L5 19 L5 17 L15 12 L14.5 10 Z',
} as const;
const markerIconCanvases = new Map<keyof typeof MARKER_SHAPES, HTMLCanvasElement>();

/**
 * deck.gl's image props upload any browser image object, a canvas included
 * (createTexture in @deck.gl/core), but IconLayer types iconAtlas as string | Texture.
 */
function canvasAtlas(canvas: HTMLCanvasElement): IconLayerProps['iconAtlas'] {
  return canvas as unknown as IconLayerProps['iconAtlas'];
}

function markerIcon(shape: keyof typeof MARKER_SHAPES): IconLayerProps['iconAtlas'] {
  let canvas = markerIconCanvases.get(shape);
  if (!canvas) {
    canvas = document.createElement('canvas');
    canvas.width = 32;
    canvas.height = 32;
    const ctx = canvas.getContext('2d');
    if (ctx && typeof Path2D !== 'undefined') {
      ctx.fillStyle = 'white';
      ctx.fill(new Path2D(MARKER_SHAPES[shape]));
    }
    markerIconCanvases.set(shape, canvas);
  }
  return canvasAtlas(canvas);
}

const BASES_ICON_MAPPING = { triangleUp: { x: 0, y: 0, width: 32, height: 32, mask: true } };
const NUCLEAR_ICON_MAPPING = { hexagon: { x: 0, y: 0, width: 32, height: 32, mask: true } };
const DATACENTER_ICON_MAPPING = { square: { x: 0, y: 0, width: 32, height: 32, mask: true } };
const AIRCRAFT_ICON_MAPPING = { plane: { x: 0, y: 0, width: 32, height: 32, mask: true } };

const CONFLICT_COUNTRY_ISO: Record<string, string[]> = {
  iran: ['IR'],
  ukraine: ['UA'],
  sudan: ['SD'],
  myanmar: ['MM'],
};

// Altitude-based color gradient matching Wingbits' color scheme.
// Transitions cyan (sea level) → yellow-green → orange → red (cruise altitude).
const ALTITUDE_COLOR_STOPS: Array<{ alt: number; r: number; g: number; b: number }> = [
  { alt: 0,      r: 0,   g: 217, b: 255 },
  { alt: 5000,   r: 50,  g: 250, b: 160 },
  { alt: 10000,  r: 200, g: 230, b: 60  },
  { alt: 20000,  r: 255, g: 165, b: 30  },
  { alt: 30000,  r: 255, g: 100, b: 35  },
  { alt: 40000,  r: 235, g: 50,  b: 55  },
  { alt: 45000,  r: 210, g: 40,  b: 70  },
];

function altitudeToColor(altFt: number): [number, number, number] {
  const stops = ALTITUDE_COLOR_STOPS;
  const alt = Number.isFinite(altFt) ? altFt : 0;
  if (alt <= stops[0]!.alt) return [stops[0]!.r, stops[0]!.g, stops[0]!.b];
  const last = stops[stops.length - 1]!;
  if (alt >= last.alt) return [last.r, last.g, last.b];
  for (let i = 1; i < stops.length; i++) {
    const hi = stops[i]!;
    const lo = stops[i - 1]!;
    if (alt <= hi.alt) {
      const t = (alt - lo.alt) / (hi.alt - lo.alt);
      return [
        Math.round(lo.r + (hi.r - lo.r) * t),
        Math.round(lo.g + (hi.g - lo.g) * t),
        Math.round(lo.b + (hi.b - lo.b) * t),
      ];
    }
  }
  return [last.r, last.g, last.b]; // unreachable: exhaustive bracket search above satisfies TS
}

function ensureClosedRing(ring: [number, number][]): [number, number][] {
  if (ring.length < 2) return ring;
  const first = ring[0]!;
  const last = ring[ring.length - 1]!;
  if (first[0] === last[0] && first[1] === last[1]) return ring;
  return [...ring, first];
}

/** Module-level Map from routeId → waypoint IDs. Built once, reused across all layer renders. */
const ROUTE_WAYPOINTS_MAP = new Map<string, string[]>(
  TRADE_ROUTES_LIST.map(r => [r.id, r.waypoints]),
);

interface TripData {
  path: [number, number][];
  phase: number;
  color: [number, number, number, number];
  width: number;
}

type HighlightedMarker = { id: string; lon: number; lat: number; name: string; score: number };

/** GpsJamHex with its H3 cell boundary precomputed once at ingestion (see setGpsJamming). */
type GpsJamHexWithPolygon = GpsJamHex & { polygon: [number, number][] };

interface BypassArcDatum {
  source: [number, number];
  target: [number, number];
}

function interpolateGreatCircle(
  start: [number, number],
  end: [number, number],
  numPoints: number,
): [number, number][] {
  const toRad = (d: number) => d * Math.PI / 180;
  const toDeg = (r: number) => r * 180 / Math.PI;
  const [lon1, lat1] = [toRad(start[0]), toRad(start[1])];
  const [lon2, lat2] = [toRad(end[0]), toRad(end[1])];
  const d = 2 * Math.asin(Math.sqrt(
    Math.sin((lat2 - lat1) / 2) ** 2 +
    Math.cos(lat1) * Math.cos(lat2) * Math.sin((lon2 - lon1) / 2) ** 2,
  ));
  if (d < 1e-10) return [start, end];
  const points: [number, number][] = [];
  for (let i = 0; i <= numPoints; i++) {
    const f = i / numPoints;
    const A = Math.sin((1 - f) * d) / Math.sin(d);
    const B = Math.sin(f * d) / Math.sin(d);
    const x = A * Math.cos(lat1) * Math.cos(lon1) + B * Math.cos(lat2) * Math.cos(lon2);
    const y = A * Math.cos(lat1) * Math.sin(lon1) + B * Math.cos(lat2) * Math.sin(lon2);
    const z = A * Math.sin(lat1) + B * Math.sin(lat2);
    points.push([toDeg(Math.atan2(y, x)), toDeg(Math.atan2(z, Math.sqrt(x * x + y * y)))]);
  }
  return points;
}

function positionAlongPath(path: [number, number][], progress: number): [number, number] {
  if (path.length === 0) return [0, 0];
  if (path.length === 1) return path[0]!;
  const clamped = Math.max(0, Math.min(1, progress));
  const scaled = clamped * (path.length - 1);
  const index = Math.min(path.length - 2, Math.floor(scaled));
  const fraction = scaled - index;
  const [lonA, latA] = path[index]!;
  const [lonB, latB] = path[index + 1]!;
  // Unwrap longitude across the antimeridian so the lerp takes the short way:
  // great-circle samples can straddle ±180 (e.g. 176 → -176), and a raw lerp
  // would sweep the dot across the whole map to ~0°E for that segment (#4396).
  let deltaLon = lonB - lonA;
  if (deltaLon > 180) deltaLon -= 360;
  else if (deltaLon < -180) deltaLon += 360;
  let lon = lonA + deltaLon * fraction;
  if (lon > 180) lon -= 360;
  else if (lon < -180) lon += 360;
  return [lon, latA + (latB - latA) * fraction];
}

const ORBITAL_TRACK_MARKER_LAYER_ID = 'orbital-track-marker-layer';
const ORBITAL_SWEPT_LAYER_ID = 'orbital-swept-layer';
const ORBITAL_LEADING_EDGE_LAYER_ID = 'orbital-leading-edge-layer';
const ORBITAL_REPLAY_LAYER_IDS = new Set([ORBITAL_SWEPT_LAYER_ID, ORBITAL_LEADING_EDGE_LAYER_ID, ORBITAL_TRACK_MARKER_LAYER_ID]);
/** The Orbital Watch accent, text and background tokens as deck.gl RGB. */
/** Reads an Orbital Watch colour token per render, so a theme switch repaints the orbital overlay. */
function orbitalRgba(token: '--ow-mark' | '--ow-text' | '--ow-dim' | '--ow-panel', alpha: number): [number, number, number, number] {
  const hex = getCSSColor(token).replace(/^#([\da-f])([\da-f])([\da-f])$/i, '#$1$1$2$2$3$3');
  const m = /^#([\da-f]{2})([\da-f]{2})([\da-f]{2})$/i.exec(hex);
  return m ? [parseInt(m[1]!, 16), parseInt(m[2]!, 16), parseInt(m[3]!, 16), alpha] : [128, 128, 128, alpha];
}
const ORBITAL_RETICLE = { pickable: false } as const;

/**
 * Flat map only: the constructor options stop drag rotation and tilt, and this
 * stops the two-finger twist and Shift+arrow rotation. Pinch zoom and
 * arrow-key panning stay. The map has no compass to undo a stray bearing.
 */
function disableMapRotation(map: maplibregl.Map): void {
  map.touchZoomRotate.disableRotation();
  map.keyboard.disableRotation();
}

function deckLayerId(layer: LayersList[number]): string | null {
  return layer && !Array.isArray(layer) && typeof layer === 'object' ? (layer as Layer).id : null;
}

const PREFERS_REDUCED_MOTION_QUERY = '(prefers-reduced-motion: reduce)';
const TRADE_ANIMATION_CYCLE = 1000;
const TRADE_ANIMATION_SPEED = 0.3;
const TRADE_ANIMATION_MAX_DELTA_MS = 100;
const TRADE_GC_INTERPOLATION_POINTS = 20;
const CHOKEPOINT_PULSE_FREQ = 0.01;
const CHOKEPOINT_PULSE_AMP = 0.3;

function stableTradeRoutePhase(routeId: string): number {
  let hash = 2166136261;
  for (let i = 0; i < routeId.length; i++) {
    const codeUnit = routeId.charCodeAt(i);
    hash ^= codeUnit & 0xff;
    hash = Math.imul(hash, 16777619);
    hash ^= (codeUnit >> 8) & 0xff;
    hash = Math.imul(hash, 16777619);
  }
  return ((hash >>> 0) / 0x100000000) * TRADE_ANIMATION_CYCLE;
}

// Process-wide guard so the window error listener for the deck.gl/maplibre
// interleaved-mode render race is installed exactly once even if a hot-reload
// or recreateWithFallback rebuilds the map.
let __deckInterleavedRaceFilterInstalled = false;

const DECK_INTERLEAVED_RACE_MESSAGE_RE = /Cannot read properties of null \(reading 'id'\)|null is not an object \(evaluating '[\w.]+\.id'\)/;
const DECK_INTERLEAVED_RACE_SOURCE_RE = /(?:^|[/(])deck-stack-[A-Za-z0-9_-]+\.js/;

/**
 * Swallow the well-known deck.gl 9.x + maplibre-gl 5.x interleaved-mode race:
 *
 *   Uncaught TypeError: Cannot read properties of null (reading 'id')
 *     at DeckRenderer._drawLayers (deck-stack-*.js)
 *     at LayerManager.renderLayers
 *     at MapLibre painter.renderLayer (maplibre-*.js)
 *
 * Trigger: setProps({layers}) → deck _resolveLayers calls maplibre.removeLayer
 * for a layer that's being swapped → maplibre schedules a triggerRepaint that
 * fires the next frame → that repaint runs deck's `render()` via maplibre's
 * custom-layer hook → deck iterates the layer list and hits a layer that was
 * finalized between resolveLayers and renderLayers.
 *
 * MapLibreOverlay's own onError is bypassed because maplibre — not deck — owns
 * the render-loop callstack here (deck doesn't see the throw, so onError is
 * never invoked). The next frame renders cleanly with no user-visible
 * artifact, so swallowing here is safe.
 *
 * Sentry's beforeSend in main.ts already filters this exact pattern for
 * telemetry, but the browser still logs "Uncaught TypeError" to the console
 * — this listener suppresses that.
 *
 * Narrow on BOTH the message shape AND deck-stack chunk evidence so an
 * unrelated null-id crash in first-party code still surfaces. Some browsers
 * surface the exception through Sentry's rAF wrapper, so ev.filename can point
 * at sentry-*.js while ev.error.stack still contains deck-stack-*.js.
 */
function installDeckInterleavedRaceFilter(): void {
  if (__deckInterleavedRaceFilterInstalled) return;
  __deckInterleavedRaceFilterInstalled = true;
  window.addEventListener('error', (ev) => {
    const msg = ev.error?.message ?? ev.message ?? '';
    const file = ev.filename ?? '';
    const stack = typeof ev.error?.stack === 'string' ? ev.error.stack : '';
    const source = `${file}\n${stack}`;
    if (
      DECK_INTERLEAVED_RACE_MESSAGE_RE.test(msg)
      && DECK_INTERLEAVED_RACE_SOURCE_RE.test(source)
    ) {
      ev.preventDefault();
      ev.stopImmediatePropagation();
      if (import.meta.env.DEV) {
        console.warn('[DeckGLMap] swallowed interleaved-mode render race (deck.gl/maplibre)');
      }
    }
  }, { capture: true });
}

/** Every stop is a real map freeze, and the console warning alone never reached us (#9653). */
function reportDeckLoopStop(error: Error, recovery: 'restart' | 'svg-fallback'): void {
  console.warn(`[DeckGLMap] deck.gl render loop stopped (${recovery}):`, error.message);
}

export class DeckGLMap {
  private static readonly MAX_CLUSTER_LEAVES = 200;

  private container: HTMLElement;
  private controlDisclosureCleanups: (() => void)[] = [];
  private deckOverlay: MapLibreOverlay | null = null;
  // deck.gl's loop polls for layer changes on every display frame. Between
  // map activity it polls on a slow timer instead, which removes most idle
  // main-thread work; any map event or layer update wakes it back to vsync.
  private readonly deckFrameProvider = createIdleAwareFrameProvider({
    idleIntervalMs: DECK_IDLE_FRAME_INTERVAL_MS,
    activeWindowMs: DECK_ACTIVE_FRAME_WINDOW_MS,
  });
  private maplibreMap: maplibregl.Map | null = null;
  private state: DeckMapState;
  private popup: MapPopup;
  private isResizing = false;
  private savedTopLat: number | null = null;
  private correctingCenter = false;

  // Data stores
  private hotspots: HotspotWithBreaking[];
  private earthquakes: Earthquake[] = [];
  private weatherAlerts: WeatherAlert[] = [];
  private outages: InternetOutage[] = [];
  private trafficAnomalies: ProtoTrafficAnomaly[] = [];
  private ddosLocations: DdosLocationHit[] = [];
  private cyberThreats: CyberThreat[] = [];
  private aptGroups: import('@/types').APTGroup[] = [];
  private aptGroupsLoaded = false;
  private aptGroupsLayerFailed = false;
  private iranEvents: IranEvent[] = [];
  private aisDisruptions: AisDisruptionEvent[] = [];
  private ukmtoIncidents: UkmtoMapIncident[] = [];
  private reservoirLevels: ReservoirLevel[] = [];
  private roadCameraIndex: RoadCameraIndex | null = null;
  private aisDensity: AisDensityZone[] = [];
  private liveTankers: Array<{ mmsi: string; lat: number; lon: number; speed: number; shipType: number; name: string }> = [];
  private liveTankersAbort: AbortController | null = null;
  private liveTankersTimer: ReturnType<typeof setInterval> | null = null;
  private protests: SocialUnrestEvent[] = [];
  private militaryFlights: MilitaryFlight[] = [];
  private emergencyMarkers: import('../../shared/aircraft-emergencies').EmergencyMapMarker[] = [];
  private notamAirspace: NotamAirspaceRestriction[] = [];
  private notamAirspaceParts: {
    polygons: { row: NotamAirspaceRestriction; ring: [number, number][] }[];
    circles: NotamAirspaceRestriction[];
    markers: NotamAirspaceRestriction[];
  } = { polygons: [], circles: [], markers: [] };
  private militaryFlightClusters: MilitaryFlightCluster[] = [];
  private activeFlightTrails = new Set<string>();
  private clearTrailsBtn: HTMLButtonElement | null = null;
  private militaryVessels: MilitaryVessel[] = [];
  private militaryVesselClusters: MilitaryVesselCluster[] = [];
  private serverBases: MilitaryBaseEnriched[] = [];
  private serverBaseClusters: ServerBaseCluster[] = [];
  private serverBasesLoaded = false;
  private serverBasesFetchSeq = 0;
  private baseConfigLoadPending = false;
  private naturalEvents: NaturalEvent[] = [];
  private firmsFireData: Array<{ lat: number; lon: number; brightness: number; frp: number; confidence: number; region: string; acq_date: string; daynight: string }> = [];
  private flightDelays: AirportDelayAlert[] = [];
  private aircraftPositions: PositionSample[] = [];
  private aircraftFetchTimer: ReturnType<typeof setInterval> | null = null;
  private news: NewsItem[] = [];
  private newsLocations: NewsLocationMarker[] = [];
  private newsLocationFirstSeen = new Map<string, number>();
  private ucdpEvents: UcdpGeoEvent[] = [];
  private displacementFlows: DisplacementFlow[] = [];
  private internalDisplacement: InternalDisplacementData | null = null;
  private crossBorderArrivals: CrossBorderData | null = null;
  private gpsJammingHexes: GpsJamHexWithPolygon[] = [];
  private gpsJammingLoadSeq = 0;
  private climateAnomalies: ClimateAnomaly[] = [];
  private diseaseOutbreaks: DiseaseOutbreakItem[] = [];
  private tradeRouteSegments: TradeRouteSegment[] = resolveTradeRouteSegments();
  private tradeTrips: TripData[] = [];
  private tradeAnimationTime = 0;
  private tradeAnimationFrame: number | null = null;
  private tradeAnimationFrameCount = 0;
  // Guards updateZoomHints() so the trade-animation's every-other-frame
  // updateLayers() pass skips the toggle-DOM scan when zoom, layer flags,
  // and row nodes are unchanged (#7776).
  private readonly zoomHintGuard = new ZoomHintGuard();
  private tradeReducedMotionMedia: MediaQueryList | null = null;
  private storedChokepointData: GetChokepointStatusResponse | null = null;
  private highlightedRouteIds: Set<string> = new Set();
  private highlightedLane: { routeId: string; path: [number, number][]; chokepointIds: string[] } | null = null;
  private highlightedMarkers: HighlightedMarker[] = [];
  private bypassArcData: BypassArcDatum[] = [];
  private orbitalTrack: PassTrack | null = null;
  private orbitalTrackMarker: TrackPoint | null = null;
  private orbitalTarget: OrbitalTarget | null = null;
  private orbitalFramedPastEdge = false;
  private worldEvidenceFraming = false;
  /** The layer list last handed to deck.gl, so the replay marker can move without a full rebuild. */
  private committedLayers: LayersList | null = null;
  private scenarioState: ScenarioVisualState | null = null;
  private selectedChinaCorridorOverlay: ChinaCorridorOverlayProjection | null = null;
  private affectedIso2Set: Set<string> = new Set();

  // Phase 8 overlay data
  private renewableInstallations: RenewableInstallation[] = [];
  private countriesGeoJsonData: FeatureCollection<Geometry> | null = null;
  private worldOverviewMode: boolean;
  private worldHiddenBasemapLayers: string[] | null = null;
  private worldOverviewView: WorldMapView | null = null;
  private worldPulseRaf: number | null = null;
  private worldPulse = 0;
  private worldPulseLastUpdate = 0;
  private readonly worldReducedMotion = window.matchMedia('(prefers-reduced-motion: reduce)');
  private readonly worldPulseEnvironmentChanged = (): void => this.syncWorldPulse();
  private worldFirstDrawMarked = false;
  /** Ops-room tactical layers join after the first world draw, when the browser is idle (shader compiles stay off the boot path). */
  private worldTacticalReady = false;
  private worldTacticalIdle: number | null = null;
  private worldLineClickCallback: ((lineId: string) => void) | null = null;
  private readonly worldLineClickListener = (event: Event): void => {
    const lineId = (event as CustomEvent<{ lineId?: string }>).detail?.lineId;
    if (lineId) this.worldLineClickCallback?.(lineId);
  };
  private conflictZoneGeoJson: GeoJSON.FeatureCollection | null = null;
  // #4561: all zone features + their precomputed bounds, built once (cheap — no
  // tessellation); the viewport cull filters this into conflictZoneGeoJson.
  private conflictZoneBounded: BoundedFeature[] | null = null;
  // Keyed on the culled feature-index set + simplify tolerance (the FC's actual
  // content), NOT the viewport — so a pan that leaves the visible set unchanged
  // returns the same FeatureCollection ref and Object.is short-circuits the
  // deck.gl re-tessellation (#4561 review P2).
  private conflictZoneContentKey: string | null = null;
  // #4601: countries features + precomputed bounds, built once (cheap — no
  // tessellation); the viewport cull filters this for the choropleth layers,
  // mirroring conflictZoneBounded. Invalidated with countriesGeoJsonData.
  private countriesBounded: BoundedFeature[] | null = null;
  private culledCountriesGeoJson: GeoJSON.FeatureCollection | null = null;
  private culledCountriesContentKey = '';

  // CII choropleth data
  private ciiScoresMap: Map<string, { score: number; level: string }> = new Map();
  private ciiScoresVersion = 0;
  private no2Activity: No2ActivitySnapshot | null = null;
  private no2CountryRegions: Map<string, No2ActivityRegionView> = new Map();
  private no2ClusterRegions: No2ActivityRegionView[] = [];
  private no2ActivityVersion = 0;

  // Country highlight state
  private countryGeoJsonLoaded = false;
  private countryHoverSetup = false;
  private highlightedCountryCode: string | null = null;
  /** Dashboard focus (#10453): chosen countries outlined solid, neighbours lighter. */
  private focusOutline: { chosen: string[]; neighbours: string[] } | null = null;
  private hoveredCountryIso2: string | null = null;
  private hoveredCountryName: string | null = null;

  // Callbacks
  private onNewsClick?: (item: Pick<NewsLocationMarker, 'article' | 'title'>) => void;
  private onHotspotClick?: (hotspot: Hotspot) => void;
  private onTradeArcClick?: (segment: TradeRouteSegment, waypoints: string[], x: number, y: number) => void;
  private onTimeRangeChange?: (range: TimeRange) => void;
  private onCountryClick?: (country: CountryClickPayload) => void;
  private onMapContextMenu?: (payload: { lat: number; lon: number; screenX: number; screenY: number; countryCode?: string; countryName?: string }) => void;
  private readonly countryClickGesture: CountryClickGestureTracker = createCountryClickGestureTracker();
  private readonly handleCountryClickPointerDown = (e: PointerEvent): void => {
    if (e.pointerType === 'mouse' && e.button !== 0) return;
    if (e.isPrimary === false) return;
    startCountryClickGesture(this.countryClickGesture, { x: e.clientX, y: e.clientY });
  };
  private readonly handleCountryClickPointerMove = (e: PointerEvent): void => {
    if (e.isPrimary === false) return;
    updateCountryClickGestureDrag(this.countryClickGesture, { x: e.clientX, y: e.clientY });
  };
  private readonly handleCountryClickPointerEnd = (): void => {
    finishCountryClickGesture(this.countryClickGesture);
  };
  private readonly markCountryDragGesture = (): void => {
    markCountryClickDrag(this.countryClickGesture);
  };
  private readonly refreshCountryDragSuppression = (): void => {
    refreshCountryClickDragSuppression(this.countryClickGesture);
  };
  private attachMapLibreInteractionHandlers(): void {
    if (!this.maplibreMap) return;
    const canvas = this.maplibreMap.getCanvas();
    canvas.addEventListener('contextmenu', this.handleContextMenu);
    this.removeLongPress = installLongPressContextMenu(canvas);
    canvas.addEventListener('pointerdown', this.handleCountryClickPointerDown);
    canvas.addEventListener('pointermove', this.handleCountryClickPointerMove);
    canvas.addEventListener('pointerup', this.handleCountryClickPointerEnd);
    canvas.addEventListener('pointercancel', this.handleCountryClickPointerEnd);
    this.maplibreMap.on('dragstart', this.markCountryDragGesture);
    this.maplibreMap.on('dragend', this.refreshCountryDragSuppression);
  }
  private detachMapLibreInteractionHandlers(): void {
    if (!this.maplibreMap) return;
    const canvas = this.maplibreMap.getCanvas();
    this.maplibreMap.off('dragstart', this.markCountryDragGesture);
    this.maplibreMap.off('dragend', this.refreshCountryDragSuppression);
    canvas.removeEventListener('contextmenu', this.handleContextMenu);
    this.removeLongPress?.();
    this.removeLongPress = null;
    canvas.removeEventListener('pointerdown', this.handleCountryClickPointerDown);
    canvas.removeEventListener('pointermove', this.handleCountryClickPointerMove);
    canvas.removeEventListener('pointerup', this.handleCountryClickPointerEnd);
    canvas.removeEventListener('pointercancel', this.handleCountryClickPointerEnd);
  }
  private removeLongPress: (() => void) | null = null;
  private readonly handleContextMenu = (e: MouseEvent): void => {
    e.preventDefault();
    if (!this.onMapContextMenu || !this.maplibreMap) return;
    const rect = this.container.getBoundingClientRect();
    const x = e.clientX - rect.left;
    const y = e.clientY - rect.top;
    const lngLat = this.maplibreMap.unproject([x, y]);
    if (!Number.isFinite(lngLat.lng)) return;
    const country = resolveCountryForPointerInteraction(
      {
        code: this.hoveredCountryIso2
          ? canonicalizeCountryCode(this.hoveredCountryIso2)
          : this.hoveredCountryIso2,
        name: this.hoveredCountryName,
      },
      this.hoverQueryThrottle?.isPending() ?? false,
      () => this.resolveCountryFromCoordinate(lngLat.lng, lngLat.lat),
    );
    this.onMapContextMenu({
      lat: lngLat.lat,
      lon: lngLat.lng,
      screenX: e.clientX,
      screenY: e.clientY,
      countryCode: country?.code ? canonicalizeCountryCode(country.code) : country?.code,
      countryName: country?.name,
    });
  };
  private onLayerChange?: (layer: keyof MapLayers, enabled: boolean, source: 'user' | 'programmatic') => void;
  private onStateChange?: (state: DeckMapState) => void;
  private onAircraftPositionsUpdate?: (positions: PositionSample[]) => void;

  // Highlighted assets
  private highlightedAssets: Record<AssetType, Set<string>> = {
    pipeline: new Set(),
    datacenter: new Set(),
    base: new Set(),
    nuclear: new Set(),
  };

  private renderRafId: number | null = null;
  private renderPaused = false;
  private renderPending = false;
  private webglLost = false;
  /** Stable empty GeoJSON for the immediate (pre-defer) frame of a heavy layer (#4558). */
  private readonly emptyHeavyData: GeoJSON.FeatureCollection = { type: 'FeatureCollection', features: [] };
  /**
   * Two-phase heavy-layer commit (#4558). On the interaction-attributed frame
   * heavy layers render their previously-committed (or empty) data; the real
   * data is committed on a deferred (yielded) frame so the deck.gl tessellation
   * lands off the measured frame. The gate skips the defer when data is unchanged.
   */
  private readonly heavyGate = new DeferredHeavyCommit<unknown>({
    // Yield the deferred heavy-layer flush off the interaction frame via
    // scheduler.yield (ahead of clamped timers, behind queued input) — #5042 U4.
    schedule: (fn) => scheduleYield(fn),
    isAlive: () => !this.renderPaused && !this.webglLost && !!this.maplibreMap,
    onCommit: () => this.updateLayers(true),
  });
  private readonly deckLoopRecovery = createDeckLoopRecovery({
    hasPendingFrame: () => this.deckFrameProvider.hasPendingFrame(),
    isAlive: () => !this.destroyed && !this.webglLost && !!this.maplibreMap && !!this.deckOverlay,
    restart: (error) => this.restartDeck(error),
    giveUp: (error) => { reportDeckLoopStop(error, 'svg-fallback'); this.onFatalError?.(error); },
    maxRestarts: 3,
    windowMs: 60_000,
  });
  private destroyed = false;
  private distanceControl: MapDistanceControl | null = null;
  private usedFallbackStyle = false;
  private readonly chrome: boolean;
  private readonly mapLibreWorkerUrl: string | undefined;
  private readonly onFatalError: ((error: unknown) => void) | null;
  private readonly onProjectionChange?: () => void;
  private initPromise: Promise<void> = Promise.resolve();
  private styleLoadTimeoutId: ReturnType<typeof setTimeout> | null = null;
  private tileMonitorGeneration = 0;

  private layerCache: Map<string, Layer> = new Map();
  private lastZoomThreshold = 0;
  private protestSC: Supercluster | null = null;
  private datacenterSC: Supercluster | null = null;
  private datacenterSCSource: AIDataCenter[] = [];
  private protestClusters: MapProtestCluster[] = [];
  private datacenterClusters: MapDatacenterCluster[] = [];
  private lastSCZoom = -1;
  private lastSCBoundsKey = '';
  private lastSCMask = '';
  private protestSuperclusterSource: SocialUnrestEvent[] = [];
  private newsPulseIntervalId: ReturnType<typeof setInterval> | null = null;
  private readonly startupTime = Date.now();
  private basemapSwitchSeq = 0;
  private lastPipelineHighlightSignature = '';
  // Static facility catalogs filtered once per map instance (#7777). The
  // nuclear and data-center builders run on every render; a fresh .filter()
  // per render hands deck.gl a new data container each time, so the
  // instance attributes are rebuilt even when nothing changed. The
  // highlight Sets are mutated in place, so the same arrays must stay
  // referentially stable while a sorted-content signature (never the Set
  // object) drives updateTriggers.getSize/getColor.
  private activeNuclearFacilities: NuclearFacility[] | null = null;
  private activeDatacenters: AIDataCenter[] | null = null;
  private debouncedRebuildLayers: (() => void) & { cancel(): void };
  private debouncedFetchBases: (() => void) & { cancel(): void };
  private debouncedFetchAircraft: (() => void) & { cancel(): void };
  private rafUpdateLayers: (() => void) & { cancel(): void };
  private handleThemeChange: () => void;
  private handleMapThemeChange: () => void;
  private readonly handleTradeMotionPreferenceChange = (): void => {
    if (this.prefersReducedTradeMotion()) {
      this.stopTradeAnimation();
    } else if (this.state.layers.tradeRoutes && !this.renderPaused) {
      this.startTradeAnimation();
    }
    this.render();
  };
  private moveTimeoutId: ReturnType<typeof setTimeout> | null = null;
  private viewportSettleTimeoutId: ReturnType<typeof setTimeout> | null = null;
  private viewportSettledPromise: Promise<boolean> = Promise.resolve(true);
  private resolveViewportSettled: ((completed: boolean) => void) | null = null;
  private viewportTarget: { lat: number; lon: number; zoom: number } | null = null;
  private viewportSettleDeadline = 0;
  private viewportMovementGeneration = 0;
  /** Target center set eagerly by setView() so getCenter() returns the correct
   *  destination before moveend fires, preventing stale intermediate coords
   *  from being written to the URL during flyTo. Cleared on moveend. */
  private pendingCenter: { lat: number; lon: number } | null = null;
  private lastAircraftFetchCenter: [number, number] | null = null;
  private lastAircraftFetchZoom = -1;
  private aircraftFetchSeq = 0;

  constructor(container: HTMLElement, initialState: DeckMapState, options: DeckGLMapOptions = {}) {
    this.installWorldPulseListeners();
    this.container = container;
    this.chrome = options.chrome ?? true;
    this.worldOverviewMode = options.worldOverviewMode ?? false;
    this.mapLibreWorkerUrl = options.mapLibreWorkerUrl;
    this.onFatalError = options.onFatalError ?? null;
    this.onProjectionChange = options.onProjectionChange;
    this.state = {
      ...initialState,
      pan: { ...initialState.pan },
      layers: { ...initialState.layers },
    };
    this.hotspots = [...INTEL_HOTSPOTS];

    this.debouncedRebuildLayers = debounce(() => {
      if (this.renderPaused || this.webglLost || !this.maplibreMap) return;
      this.maplibreMap.resize();
      this.updateLayers();
    }, 150);
    this.debouncedFetchBases = debounce(() => this.fetchServerBases(), 300);
    this.debouncedFetchAircraft = debounce(() => this.fetchViewportAircraft(), 500);
    this.rafUpdateLayers = rafSchedule(() => {
      if (this.renderPaused || this.webglLost || !this.maplibreMap) return;
      this.updateLayers();
    });

    this.setupDOM();
    this.popup = new MapPopup(container);

    this.handleThemeChange = () => {

      const provider = getMapProvider();
      const mapTheme = getMapTheme(provider);
      const paintTheme = isLightMapTheme(mapTheme) ? 'light' as const : 'dark' as const;
      this.updateCountryLayerPaint(paintTheme);
      this.render();
    };
    window.addEventListener('theme-changed', this.handleThemeChange);

    this.handleMapThemeChange = () => {
      void this.switchBasemap();
    };
    window.addEventListener('map-theme-changed', this.handleMapThemeChange);
    this.tradeReducedMotionMedia = window.matchMedia(PREFERS_REDUCED_MOTION_QUERY);
    this.tradeReducedMotionMedia.addEventListener('change', this.handleTradeMotionPreferenceChange);

    this.initPromise = this.initMapLibre();

    if (this.chrome) {
      this.createControls();
      this.createTimeSlider();
      this.createLayerToggles();
      this.createLegend();
    }

    // Kick off lazy APT load if cyberThreats is already on at init (e.g. from URL/localStorage)
    if (this.state.layers.cyberThreats) {
      this.loadAptGroups();
    }
  }

  private setupDOM(): void {
    const wrapper = document.createElement('div');
    wrapper.className = 'deckgl-map-wrapper';
    wrapper.id = 'deckglMapWrapper';
    wrapper.style.cssText = 'position: relative; width: 100%; height: 100%; overflow: hidden;';

    // MapLibre container - deck.gl renders directly into MapLibre via MapLibreOverlay
    const mapContainer = document.createElement('div');
    mapContainer.id = 'deckgl-basemap';
    mapContainer.style.cssText = 'position: absolute; top: 0; left: 0; width: 100%; height: 100%;';
    wrapper.appendChild(mapContainer);

    const attribution = document.createElement('div');
    attribution.className = 'map-attribution';
    setTrustedHtml(attribution, trustedHtml('© <a href="https://protomaps.com" target="_blank" rel="noopener">Protomaps</a> © <a href="https://www.openstreetmap.org/copyright" target="_blank" rel="noopener">OpenStreetMap</a>', "legacy direct innerHTML migration"));
    wrapper.appendChild(attribution);

    this.container.appendChild(wrapper);
  }

  /**
   * Resolves once the initial MapLibre construction has settled (success, or a
   * guarded teardown that bailed before constructing the map). Rejects if map
   * construction throws (e.g. a WebGL init failure), letting
   * MapContainer.createDeckGLMap fall back to the SVG renderer — the failure
   * path that the fire-and-forget `void this.initMapLibre()` would otherwise
   * swallow into an unhandled rejection + blank map.
   */
  public whenReady(): Promise<void> {
    return this.initPromise;
  }

  private async initMapLibre(): Promise<void> {
    maplibregl.setWorkerUrl(this.mapLibreWorkerUrl ?? maplibreWorkerUrl);
    // No `setRTLTextPlugin` here: MapLibre 6 shapes Arabic and reorders
    // bidirectional text itself and deprecates the plugin. Registering the
    // self-hosted plugin after the 6.x upgrade also broke RTL labels outright —
    // the v6 worker loads a non-`.mjs` plugin URL with `globalThis.eval`, which
    // the dashboard CSP blocks (WORLDMONITOR-12T; tests/map-locale.test.mts).

    const { mapTheme: initialMapTheme, style: primaryStyle } = await this.resolveInitialBasemapStyle();
    // The component can be torn down (renderer switch) while the style import
    // above is in flight; bail before constructing a MapLibre map that destroy()
    // can no longer reach — it would orphan a live WebGL context, its listeners
    // and the 10s styleLoadTimeoutId.
    if (this.destroyed) return;

    const preset = VIEW_PRESETS[this.state.view];
    if (typeof primaryStyle === 'string' && !primaryStyle.includes('pmtiles')) {
      this.usedFallbackStyle = true;
      const attr = this.container.querySelector('.map-attribution');
      if (attr) setTrustedHtml(attr, trustedHtml('© <a href="https://openfreemap.org" target="_blank" rel="noopener">OpenFreeMap</a> © <a href="https://www.openstreetmap.org/copyright" target="_blank" rel="noopener">OpenStreetMap</a>', "legacy direct innerHTML migration"));
    }

    const basemapEl = document.getElementById('deckgl-basemap');
    if (!basemapEl) return;

    this.maplibreMap = new maplibregl.Map({
      container: basemapEl,
      style: primaryStyle,
      center: [preset.longitude, preset.latitude],
      // Fresh-load default = view preset zoom. Any zoom set during the deferred
      // renderer window is re-applied by MapContainer.rehydrateActiveMap() after
      // mount, so seeding from this.state.zoom here only undershoots the preset
      // on the default desktop view.
      zoom: preset.zoom,
      renderWorldCopies: this.worldOverviewMode,
      attributionControl: false,
      interactive: true,
      canvasContextAttributes: { powerPreference: 'high-performance' },
      // Flat map only: no tilt, no rotation.
      maxPitch: 0,
      pitchWithRotate: false,
      dragRotate: false,
      touchPitch: false,
    });
    disableMapRotation(this.maplibreMap);
    this.watchWorldBasemap(this.maplibreMap);

    const reportFatalBasemapFailure = (error: unknown, center = this.getCenter()): void => {
      const message = error instanceof Error ? error.message : String(error);
      console.warn('[DeckGLMap] Basemap fallback unavailable — handing off to SVG:', message);
      this.pendingCenter = center;
      // Defer so we never destroy() while still inside MapLibre construction /
      // a style-load timer callback (Sentry WORLDMONITOR-133).
      queueMicrotask(() => {
        if (this.destroyed) return;
        try {
          this.onFatalError?.(error);
        } catch (callbackError) {
          console.warn('[DeckGLMap] Fatal-error callback failed:', callbackError);
        }
      });
    };

    const recreateWithFallback = () => {
      if (this.usedFallbackStyle || this.destroyed) return;
      const center = this.getCenter();
      this.state.zoom = this.maplibreMap?.getZoom() ?? this.state.zoom;
      // Style-load timeout still fires after webglcontextlost. Rebuilding
      // MapLibre without WebGL2 throws GPUInitializationError as an uncaught
      // window.onerror (Sentry WORLDMONITOR-133). Skip recreate and degrade.
      if (this.webglLost) {
        this.usedFallbackStyle = true;
        if (this.styleLoadTimeoutId) {
          clearTimeout(this.styleLoadTimeoutId);
          this.styleLoadTimeoutId = null;
        }
        reportFatalBasemapFailure(
          new Error('WebGL context lost during primary basemap fallback recreate'),
        );
        return;
      }
      this.usedFallbackStyle = true;
      const fallback = isLightMapTheme(initialMapTheme) ? FALLBACK_LIGHT_STYLE : FALLBACK_DARK_STYLE;
      console.warn(`[DeckGLMap] Primary basemap failed, recreating with fallback: ${fallback}`);
      const attr = this.container.querySelector('.map-attribution');
      if (attr) setTrustedHtml(attr, trustedHtml('© <a href="https://openfreemap.org" target="_blank" rel="noopener">OpenFreeMap</a> © <a href="https://www.openstreetmap.org/copyright" target="_blank" rel="noopener">OpenStreetMap</a>', "legacy direct innerHTML migration"));
      this.detachMapLibreInteractionHandlers();
      try {
        this.maplibreMap?.remove();
      } catch (error) {
        console.warn('[DeckGLMap] Failed to remove primary basemap before fallback:', error instanceof Error ? error.message : error);
      }
      this.maplibreMap = null;
      const fallbackEl = document.getElementById('deckgl-basemap');
      if (!fallbackEl) {
        reportFatalBasemapFailure(new Error('Missing #deckgl-basemap during fallback recreate'), center);
        return;
      }
      try {
        this.maplibreMap = new maplibregl.Map({
          container: fallbackEl,
          style: fallback,
          center: center ? [center.lon, center.lat] : [preset.longitude, preset.latitude],
          zoom: this.state.zoom,
          renderWorldCopies: this.worldOverviewMode,
          attributionControl: false,
          interactive: true,
          canvasContextAttributes: { powerPreference: 'high-performance' },
          // Flat map only: no tilt, no rotation.
          maxPitch: 0,
          pitchWithRotate: false,
          dragRotate: false,
          touchPitch: false,
        });
        disableMapRotation(this.maplibreMap);
        this.watchWorldBasemap(this.maplibreMap);
      } catch (error) {
        // MapLibre throws GPUInitializationError synchronously when WebGL2 is
        // gone (lost context, software renderer revoked, etc.). Catch it so it
        // never reaches window.onerror; MapContainer falls back to SVG.
        reportFatalBasemapFailure(error, center);
        return;
      }
      this.maplibreMap.on('load', () => {
        this.attachMapLibreInteractionHandlers();
        localizeMapLabels(this.maplibreMap);
        improveBasemapLabels(this.maplibreMap, isLightMapTheme(initialMapTheme));
        this.initDeck();
        this.loadCountryBoundaries();
        this.fetchServerBases();
        this.render();
      });
    };

    this.maplibreMap.on('load', () => {
      localizeMapLabels(this.maplibreMap);
      improveBasemapLabels(this.maplibreMap, isLightMapTheme(initialMapTheme));
      this.initDeck();
      this.loadCountryBoundaries();
      this.fetchServerBases();
      this.render();
    });

    let tileLoadOk = false;
    let tileErrorCount = 0;

    this.maplibreMap.on('error', (e: { error?: { message?: string }; message?: string }) => {
      const msg = e.error?.message ?? e.message ?? '';
      console.warn('[DeckGLMap] map error:', msg);
      if (msg.includes('Failed to fetch') || msg.includes('AJAXError') || msg.includes('CORS') || msg.includes('NetworkError') || msg.includes('403') || msg.includes('Forbidden')) {
        tileErrorCount++;
        if (!tileLoadOk && tileErrorCount >= 2) {
          recreateWithFallback();
        }
      }
    });

    this.maplibreMap.on('data', (e: { dataType?: string }) => {
      if (e.dataType === 'source') {
        tileLoadOk = true;
        if (this.styleLoadTimeoutId) {
          clearTimeout(this.styleLoadTimeoutId);
          this.styleLoadTimeoutId = null;
        }
      }
    });

    this.styleLoadTimeoutId = setTimeout(() => {
      this.styleLoadTimeoutId = null;
      if (!tileLoadOk) recreateWithFallback();
    }, 10000);

    const canvas = this.maplibreMap.getCanvas();
    canvas.addEventListener('webglcontextlost', (e) => {
      e.preventDefault();
      this.webglLost = true;
      console.warn('[DeckGLMap] WebGL context lost — will restore when browser recovers');
    });
    canvas.addEventListener('webglcontextrestored', () => {
      this.webglLost = false;
      console.info('[DeckGLMap] WebGL context restored');
      this.maplibreMap?.triggerRepaint();
    });

    // Pin top edge during drag-resize: correct center shift synchronously
    // inside MapLibre's own resize() call (before it renders the frame).
    this.maplibreMap.on('move', () => {
      if (this.correctingCenter || !this.isResizing || !this.maplibreMap) return;
      if (this.savedTopLat === null) return;

      const w = this.maplibreMap.getCanvas().clientWidth;
      if (w <= 0) return;
      const currentTop = this.maplibreMap.unproject([w / 2, 0]).lat;
      const delta = this.savedTopLat - currentTop;

      if (Math.abs(delta) > 1e-6) {
        this.correctingCenter = true;
        const c = this.maplibreMap.getCenter();
        const clampedLat = Math.max(-90, Math.min(90, c.lat + delta));
        this.maplibreMap.jumpTo({ center: [c.lng, clampedLat] });
        this.correctingCenter = false;
        // Do NOT update savedTopLat — keep the original mousedown position
        // so every frame targets the exact same geographic anchor.
      }
    });

    this.attachMapLibreInteractionHandlers();
  }

  private initDeck(): void {
    if (!this.maplibreMap) return;

    this.distanceControl?.destroy();
    this.distanceControl = this.chrome
      ? new MapDistanceControl(this.maplibreMap, this.container, () => {
        this.popup.hide();
        this.rafUpdateLayers();
      })
      : null;

    installDeckInterleavedRaceFilter();

    this.deckOverlay = this.createDeckOverlay();
    this.maplibreMap.addControl(this.deckOverlay as unknown as maplibregl.IControl);
    const wakeDeckFrames = () => this.deckFrameProvider.wake();
    for (const event of DECK_FRAME_WAKE_EVENTS) this.maplibreMap.on(event, wakeDeckFrames);

    this.maplibreMap.on('movestart', () => {
      if (this.moveTimeoutId) {
        clearTimeout(this.moveTimeoutId);
        this.moveTimeoutId = null;
      }
    });

    this.maplibreMap.on('moveend', (event) => {
      // Snapshot before publishing state: a synchronous subscriber can start a
      // newer movement, and this old event must never settle that generation.
      const viewportMovementGeneration = this.viewportTarget
        ? this.viewportMovementGeneration
        : null;
      const eventGeneration = (event as unknown as ViewportMovementEventData)[VIEWPORT_MOVEMENT_EVENT_KEY];
      if (eventGeneration !== undefined && eventGeneration !== viewportMovementGeneration) return;
      this.pendingCenter = null;
      this.lastSCZoom = -1;
      if (!this.worldOverviewMode) {
        this.rafUpdateLayers();
        this.debouncedFetchBases();
        this.debouncedFetchAircraft();
      }
      this.state.zoom = this.maplibreMap?.getZoom() ?? this.state.zoom;
      this.onStateChange?.(this.getState());
      if (viewportMovementGeneration !== null) {
        queueMicrotask(() => {
          this.trySettleViewportMovement(true, viewportMovementGeneration);
        });
      }
    });

    this.maplibreMap.on('move', () => {
      if (this.worldOverviewMode) {
        this.onProjectionChange?.();
        return;
      }
      if (this.moveTimeoutId) clearTimeout(this.moveTimeoutId);
      this.moveTimeoutId = setTimeout(() => {
        this.lastSCZoom = -1;
        this.rafUpdateLayers();
      }, 100);
    });

    this.maplibreMap.on('zoom', () => {
      if (this.worldOverviewMode) return;
      if (this.moveTimeoutId) clearTimeout(this.moveTimeoutId);
      this.moveTimeoutId = setTimeout(() => {
        this.lastSCZoom = -1;
        this.rafUpdateLayers();
      }, 100);
    });

    this.maplibreMap.on('zoomend', () => {
      const currentZoom = Math.floor(this.maplibreMap?.getZoom() || 2);
      const thresholdCrossed = Math.abs(currentZoom - this.lastZoomThreshold) >= 1;
      if (thresholdCrossed && !this.worldOverviewMode) {
        this.lastZoomThreshold = currentZoom;
        this.debouncedRebuildLayers();
      }
      this.state.zoom = this.maplibreMap?.getZoom() ?? this.state.zoom;
      this.onStateChange?.(this.getState());
    });

    this.maplibreMap.on('click', (event) => {
      if (!this.worldOverviewMode || !this.onCountryClick || this.shouldSuppressCountryClickAfterDrag()) return;
      // MapLibre always has a click coordinate, including when deck.gl has no pick.
      const { lat, lng } = event.lngLat.wrap();
      const country = this.resolveCountryFromCoordinate(lng, lat);
      if (country) this.onCountryClick({ lat, lon: lng, code: country.code, name: country.name,
        ...(this.worldOverviewView?.lens && event.originalEvent.shiftKey ? { shiftKey: true } : {}) });
      else window.dispatchEvent(new Event('wm:world:empty-map-click'));
    });
  }

  private createDeckOverlay(): MapLibreOverlay {
    const overlayProps = {
      interleaved: true,
      // Forwarded by Deck.setProps to luma.gl's AnimationLoop.setProps.
      animationFrameProvider: this.deckFrameProvider,
      layers: this.buildLayers(true),
      getTooltip: (info: PickingInfo) => {
        const line = (info.object as { line?: import('@/types/world-overview').WorldLineView } | undefined)?.line;
        if (line) {
          const kind: Record<string, string> = { support: '지원', sanction: '제재', alliance: '동맹', tension: '긴장', economic: '경제' };
          const trend = line.worsening ? '▲ 악화' : line.easing ? '▼ 완화' : '안정';
          return { text: `${kind[line.kind] ?? line.kind} · ${trend}\n${line.label}` };
        }
        return this.getCategorizedTooltip(info);
      },
      onClick: (info: PickingInfo) => this.handleClick(info),
      pickingRadius: 10,
      useDevicePixels: window.devicePixelRatio > 2 ? 2 : true,
      onError: (error: Error) => {
        console.warn('[DeckGLMap] Render error (non-fatal):', error.message);
        if (error.message.includes('apt-groups-layer')) {
          this.aptGroupsLayerFailed = true;
        }
        this.deckLoopRecovery(error);
      },
    };
    return new MapLibreOverlay(overlayProps);
  }

  private restartDeck(error: Error): void {
    if (!this.maplibreMap) return;
    reportDeckLoopStop(error, 'restart');
    // A finalized deck.gl layer cannot join a new Deck.
    this.layerCache.clear();
    this.deckOverlay?.finalize();
    this.deckOverlay = this.createDeckOverlay();
    this.maplibreMap.addControl(this.deckOverlay as unknown as maplibregl.IControl);
    this.render();
  }

  public setIsResizing(value: boolean): void {
    this.isResizing = value;
    if (value && this.maplibreMap) {
      const w = this.maplibreMap.getCanvas().clientWidth;
      if (w > 0) {
        this.savedTopLat = this.maplibreMap.unproject([w / 2, 0]).lat;
      }
    } else {
      this.savedTopLat = null;
    }
  }

  private async resolveInitialBasemapStyle(): Promise<{ mapTheme: string; style: StyleSpecification | string }> {

    for (let attempt = 0; attempt < 10; attempt++) {
      const provider = getMapProvider();
      const mapTheme = getMapTheme(provider);
      const style = await getStyleForProvider(provider, mapTheme);
      const currentProvider = getMapProvider();
      const currentMapTheme = getMapTheme(currentProvider);
      if (provider === currentProvider && mapTheme === currentMapTheme) {
        return { mapTheme, style };
      }
    }

    const provider = getMapProvider();
    const mapTheme = getMapTheme(provider);
    console.warn('[DeckGLMap] Map provider changed repeatedly during startup; using latest provider state');
    return {
      mapTheme,
      style: provider === 'carto'
        ? await getStyleForProvider(provider, mapTheme)
        : (isLightMapTheme(mapTheme) ? FALLBACK_LIGHT_STYLE : FALLBACK_DARK_STYLE),
    };
  }

  public resize(): void {
    this.maplibreMap?.resize();
  }

  private getSetSignature(set: Set<string>): string {
    return [...set].sort().join('|');
  }

  private getActiveNuclearFacilities(): NuclearFacility[] {
    this.activeNuclearFacilities ??= NUCLEAR_FACILITIES.filter(f => f.status !== 'decommissioned');
    return this.activeNuclearFacilities;
  }

  private getActiveDatacenters(): AIDataCenter[] {
    this.activeDatacenters ??= AI_DATA_CENTERS.filter(dc => dc.status !== 'decommissioned');
    return this.activeDatacenters;
  }

  private hasRecentNews(now = Date.now()): boolean {
    for (const ts of this.newsLocationFirstSeen.values()) {
      if (now - ts < 30_000) return true;
    }
    return false;
  }

  private getTimeRangeMs(range: TimeRange = this.state.timeRange): number {
    const ranges: Record<TimeRange, number> = {
      '1h': 60 * 60 * 1000,
      '6h': 6 * 60 * 60 * 1000,
      '24h': 24 * 60 * 60 * 1000,
      '48h': 48 * 60 * 60 * 1000,
      '7d': 7 * 24 * 60 * 60 * 1000,
      'all': Infinity,
    };
    return ranges[range];
  }

  private parseTime(value: Date | string | number | undefined | null): number | null {
    if (value == null) return null;
    const ts = value instanceof Date ? value.getTime() : new Date(value).getTime();
    return Number.isFinite(ts) ? ts : null;
  }

  private filterByTime<T>(
    items: T[],
    getTime: (item: T) => Date | string | number | undefined | null
  ): T[] {
    if (this.state.timeRange === 'all') return items;
    const cutoff = Date.now() - this.getTimeRangeMs();
    return items.filter((item) => {
      const ts = this.parseTime(getTime(item));
      return ts == null ? true : ts >= cutoff;
    });
  }

  private _timeFilterCache = new WeakMap<object, { min: number; range: TimeRange; result: unknown[] }>();

  private filterByTimeCached<T>(
    items: T[],
    getTime: (item: T) => Date | string | number | undefined | null
  ): T[] {
    const min = Math.floor(Date.now() / 60000);
    const range = this.state.timeRange;
    const cached = this._timeFilterCache.get(items as object);
    if (cached && cached.min === min && cached.range === range) return cached.result as T[];
    const result = this.filterByTime(items, getTime);
    this._timeFilterCache.set(items as object, { min, range, result });
    return result;
  }

  private filterMilitaryFlightClustersByTimeCached(clusters: MilitaryFlightCluster[]): MilitaryFlightCluster[] {
    const min = Math.floor(Date.now() / 60000);
    const range = this.state.timeRange;
    const cached = this._timeFilterCache.get(clusters as object);
    if (cached && cached.min === min && cached.range === range) return cached.result as MilitaryFlightCluster[];
    const result = this.filterMilitaryFlightClustersByTime(clusters);
    this._timeFilterCache.set(clusters as object, { min, range, result });
    return result;
  }

  private filterMilitaryVesselClustersByTimeCached(clusters: MilitaryVesselCluster[]): MilitaryVesselCluster[] {
    const min = Math.floor(Date.now() / 60000);
    const range = this.state.timeRange;
    const cached = this._timeFilterCache.get(clusters as object);
    if (cached && cached.min === min && cached.range === range) return cached.result as MilitaryVesselCluster[];
    const result = this.filterMilitaryVesselClustersByTime(clusters);
    this._timeFilterCache.set(clusters as object, { min, range, result });
    return result;
  }

  private getFilteredProtests(): SocialUnrestEvent[] {
    return this.filterByTime(this.protests, (event) => event.time);
  }

  private filterMilitaryFlightClustersByTime(clusters: MilitaryFlightCluster[]): MilitaryFlightCluster[] {
    return clusters
      .map((cluster) => {
        const flights = this.filterByTime(cluster.flights ?? [], (flight) => flight.lastSeen);
        if (flights.length === 0) return null;
        return {
          ...cluster,
          flights,
          flightCount: flights.length,
        };
      })
      .filter((cluster): cluster is MilitaryFlightCluster => cluster !== null);
  }

  private filterMilitaryVesselClustersByTime(clusters: MilitaryVesselCluster[]): MilitaryVesselCluster[] {
    return clusters
      .map((cluster) => {
        const vessels = this.filterByTime(cluster.vessels ?? [], (vessel) => vessel.lastAisUpdate);
        if (vessels.length === 0) return null;
        return {
          ...cluster,
          vessels,
          vesselCount: vessels.length,
        };
      })
      .filter((cluster): cluster is MilitaryVesselCluster => cluster !== null);
  }

  private rebuildProtestSupercluster(source: SocialUnrestEvent[] = this.getFilteredProtests()): void {
    this.protestSuperclusterSource = source;
    const points = source.map((p, i) => ({
      type: 'Feature' as const,
      geometry: { type: 'Point' as const, coordinates: [p.lon, p.lat] as [number, number] },
      properties: {
        index: i,
        country: p.country,
        severity: p.severity,
        eventType: p.eventType,
        sourceType: p.sourceType,
        validated: Boolean(p.validated),
        fatalities: Number.isFinite(p.fatalities) ? Number(p.fatalities) : 0,
        timeMs: p.time.getTime(),
      },
    }));
    this.protestSC = new Supercluster({
      radius: 60,
      maxZoom: 14,
      map: (props: Record<string, unknown>) => ({
        index: Number(props.index ?? 0),
        country: String(props.country ?? ''),
        maxSeverityRank: props.severity === 'high' ? 2 : props.severity === 'medium' ? 1 : 0,
        riotCount: props.eventType === 'riot' ? 1 : 0,
        highSeverityCount: props.severity === 'high' ? 1 : 0,
        verifiedCount: props.validated ? 1 : 0,
        totalFatalities: Number(props.fatalities ?? 0) || 0,
        riotTimeMs: props.eventType === 'riot' && props.sourceType !== 'gdelt' && Number.isFinite(Number(props.timeMs)) ? Number(props.timeMs) : 0,
      }),
      reduce: (acc: Record<string, unknown>, props: Record<string, unknown>) => {
        acc.maxSeverityRank = Math.max(Number(acc.maxSeverityRank ?? 0), Number(props.maxSeverityRank ?? 0));
        acc.riotCount = Number(acc.riotCount ?? 0) + Number(props.riotCount ?? 0);
        acc.highSeverityCount = Number(acc.highSeverityCount ?? 0) + Number(props.highSeverityCount ?? 0);
        acc.verifiedCount = Number(acc.verifiedCount ?? 0) + Number(props.verifiedCount ?? 0);
        acc.totalFatalities = Number(acc.totalFatalities ?? 0) + Number(props.totalFatalities ?? 0);
        const accRiot = Number(acc.riotTimeMs ?? 0);
        const propRiot = Number(props.riotTimeMs ?? 0);
        acc.riotTimeMs = Number.isFinite(propRiot) ? Math.max(accRiot, propRiot) : accRiot;
        if (!acc.country && props.country) acc.country = props.country;
      },
    });
    this.protestSC.load(points);
    this.lastSCZoom = -1;
  }



  private rebuildDatacenterSupercluster(): void {
    // Share the stable detail-layer array (#7777) so cluster leaf indexes
    // resolve against the same records detail picking/tooltips identify.
    const activeDCs = this.getActiveDatacenters();
    this.datacenterSCSource = activeDCs;
    const points = activeDCs.map((dc, i) => ({
      type: 'Feature' as const,
      geometry: { type: 'Point' as const, coordinates: [dc.lon, dc.lat] as [number, number] },
      properties: {
        index: i,
        country: dc.country,
        chipCount: dc.chipCount,
        powerMW: dc.powerMW ?? 0,
        status: dc.status,
      },
    }));
    this.datacenterSC = new Supercluster({
      radius: 70,
      maxZoom: 14,
      map: (props: Record<string, unknown>) => ({
        index: Number(props.index ?? 0),
        country: String(props.country ?? ''),
        totalChips: Number(props.chipCount ?? 0) || 0,
        totalPowerMW: Number(props.powerMW ?? 0) || 0,
        existingCount: props.status === 'existing' ? 1 : 0,
        plannedCount: props.status === 'planned' ? 1 : 0,
      }),
      reduce: (acc: Record<string, unknown>, props: Record<string, unknown>) => {
        acc.totalChips = Number(acc.totalChips ?? 0) + Number(props.totalChips ?? 0);
        acc.totalPowerMW = Number(acc.totalPowerMW ?? 0) + Number(props.totalPowerMW ?? 0);
        acc.existingCount = Number(acc.existingCount ?? 0) + Number(props.existingCount ?? 0);
        acc.plannedCount = Number(acc.plannedCount ?? 0) + Number(props.plannedCount ?? 0);
        if (!acc.country && props.country) acc.country = props.country;
      },
    });
    this.datacenterSC.load(points);
    this.lastSCZoom = -1;
  }

  private updateClusterData(): void {
    const zoom = Math.floor(this.maplibreMap?.getZoom() ?? 2);
    const bounds = this.maplibreMap?.getBounds();
    if (!bounds) return;
    const bbox: [number, number, number, number] = [
      bounds.getWest(), bounds.getSouth(), bounds.getEast(), bounds.getNorth(),
    ];
    const boundsKey = `${bbox[0].toFixed(4)}:${bbox[1].toFixed(4)}:${bbox[2].toFixed(4)}:${bbox[3].toFixed(4)}`;
    const layers = this.state.layers;
    const useProtests = layers.protests && this.protestSuperclusterSource.length > 0;
    const useDatacenterClusters = layers.datacenters && zoom < 5;
    const layerMask = `${Number(useProtests)}${Number(useDatacenterClusters)}`;
    if (zoom === this.lastSCZoom && boundsKey === this.lastSCBoundsKey && layerMask === this.lastSCMask) return;
    this.lastSCZoom = zoom;
    this.lastSCBoundsKey = boundsKey;
    this.lastSCMask = layerMask;

    if (useDatacenterClusters && !this.datacenterSC) this.rebuildDatacenterSupercluster();

    if (useProtests && this.protestSC) {
      this.protestClusters = this.protestSC.getClusters(bbox, zoom).map(f => {
        const coords = f.geometry.coordinates as [number, number];
        if (f.properties.cluster) {
          const props = f.properties as Record<string, unknown>;
          const maxSeverityRank = Number(props.maxSeverityRank ?? 0);
          const maxSev = maxSeverityRank >= 2 ? 'high' : maxSeverityRank === 1 ? 'medium' : 'low';
          const riotCount = Number(props.riotCount ?? 0);
          const highSeverityCount = Number(props.highSeverityCount ?? 0);
          const verifiedCount = Number(props.verifiedCount ?? 0);
          const totalFatalities = Number(props.totalFatalities ?? 0);
          const clusterCount = Number(f.properties.point_count ?? 0);
          const riotTimeMs = Number(props.riotTimeMs ?? 0);
          return {
            id: `pc-${f.properties.cluster_id}`,
            _kind: 'group' as const,
            _clusterId: f.properties.cluster_id!,
            lat: coords[1], lon: coords[0],
            count: clusterCount,
            items: [] as SocialUnrestEvent[],
            country: String(props.country ?? ''),
            maxSeverity: maxSev as 'low' | 'medium' | 'high',
            hasRiot: riotCount > 0,
            latestRiotEventTimeMs: riotTimeMs || undefined,
            totalFatalities,
            riotCount,
            highSeverityCount,
            verifiedCount,
            sampled: clusterCount > DeckGLMap.MAX_CLUSTER_LEAVES,
          };
        }
        const item = this.protestSuperclusterSource[f.properties.index]!;
        return {
          id: `pp-${f.properties.index}`, _kind: 'leaf' as const, lat: item.lat, lon: item.lon,
          count: 1, items: [item], country: item.country,
          maxSeverity: item.severity, hasRiot: item.eventType === 'riot',
          latestRiotEventTimeMs:
            item.eventType === 'riot' && item.sourceType !== 'gdelt' && Number.isFinite(item.time.getTime())
              ? item.time.getTime()
              : undefined,
          totalFatalities: item.fatalities ?? 0,
          riotCount: item.eventType === 'riot' ? 1 : 0,
          highSeverityCount: item.severity === 'high' ? 1 : 0,
          verifiedCount: item.validated ? 1 : 0,
          sampled: false,
        };
      });
    } else {
      this.protestClusters = [];
    }



    if (useDatacenterClusters && this.datacenterSC) {
      const activeDCs = this.datacenterSCSource;
      this.datacenterClusters = this.datacenterSC.getClusters(bbox, zoom).map(f => {
        const coords = f.geometry.coordinates as [number, number];
        if (f.properties.cluster) {
          const props = f.properties as Record<string, unknown>;
          const clusterCount = Number(f.properties.point_count ?? 0);
          const existingCount = Number(props.existingCount ?? 0);
          const plannedCount = Number(props.plannedCount ?? 0);
          const totalChips = Number(props.totalChips ?? 0);
          const totalPowerMW = Number(props.totalPowerMW ?? 0);
          return {
            id: `dc-${f.properties.cluster_id}`,
            _kind: 'group' as const,
            _clusterId: f.properties.cluster_id!,
            lat: coords[1], lon: coords[0],
            count: clusterCount,
            items: [] as AIDataCenter[],
            region: String(props.country ?? ''),
            country: String(props.country ?? ''),
            totalChips,
            totalPowerMW,
            majorityExisting: existingCount >= Math.max(1, clusterCount / 2),
            existingCount,
            plannedCount,
            sampled: clusterCount > DeckGLMap.MAX_CLUSTER_LEAVES,
          };
        }
        const item = activeDCs[f.properties.index]!;
        return {
          id: `dp-${f.properties.index}`, _kind: 'leaf' as const, lat: item.lat, lon: item.lon,
          count: 1, items: [item], region: item.country, country: item.country,
          totalChips: item.chipCount, totalPowerMW: item.powerMW ?? 0,
          majorityExisting: item.status === 'existing',
          existingCount: item.status === 'existing' ? 1 : 0,
          plannedCount: item.status === 'planned' ? 1 : 0,
          sampled: false,
        };
      });
    } else {
      this.datacenterClusters = [];
    }
  }


  private isLayerVisible(layerKey: keyof MapLayers): boolean {
    const threshold = LAYER_ZOOM_THRESHOLDS[layerKey];
    if (!threshold) return true;
    const zoom = this.maplibreMap?.getZoom() || 2;
    return zoom >= threshold.minZoom;
  }

  private buildLayers(deferHeavy = false): LayersList {
    const startTime = performance.now();
    // Refresh theme-aware overlay colors on each rebuild
    COLORS = getOverlayColors();
    const layers: (Layer | null | false)[] = [];
    const { layers: mapLayers } = this.state;
    const filteredEarthquakes = mapLayers.natural ? this.filterByTimeCached(this.earthquakes, (eq) => eq.occurredAt) : [];
    const filteredNaturalEvents = mapLayers.natural ? this.filterByTimeCached(this.naturalEvents, (event) => event.date) : [];
    // Disease outbreaks are sparse-by-nature — WHO Disease Outbreak News
    // publishes 1-2 alerts/week, CDC HAN alerts are infrequent, and the
    // upstream ThinkGlobalHealth tracker carries 90 days of ProMED items.
    // Applying the global time-range filter (max '7d' in the dropdown)
    // wholesale-zeroes the layer when the most recent WHO/CDC update is
    // 8+ days old, which is normal for these sources. Show all items in
    // the cache; the seeder's TTL + per-source lookback already bound
    // freshness at write time. PR #3593: production saw 50 valid records
    // cached but 0 rendered because the newest CDC item was 11d old.
    const filteredDiseaseOutbreaks = mapLayers.diseaseOutbreaks ? this.diseaseOutbreaks : [];
    const filteredIranEvents = mapLayers.iranAttacks ? this.filterByTimeCached(this.iranEvents, (e) => e.timestamp) : [];
    const filteredFirmsFireData = mapLayers.fires ? this.filterByTimeCached(this.firmsFireData, (d) => d.acq_date) : [];
    const filteredTrafficAnomalies = mapLayers.outages ? this.filterByTimeCached(this.trafficAnomalies, (a) => a.startDate) : [];
    const filteredWeatherAlerts = mapLayers.weather ? this.filterByTimeCached(this.weatherAlerts, (alert) => alert.onset) : [];
    const filteredOutages = mapLayers.outages ? this.filterByTimeCached(this.outages, (outage) => outage.pubDate) : [];
    const filteredFlightDelays = mapLayers.flights ? this.filterByTimeCached(this.flightDelays, (delay) => delay.updatedAt) : [];
    const filteredCyberThreats = mapLayers.cyberThreats ? this.filterByTimeCached(this.cyberThreats, (threat) => threat.lastSeen ?? threat.firstSeen) : [];
    const filteredMilitaryFlights = mapLayers.military ? this.filterByTimeCached(this.militaryFlights, (flight) => flight.lastSeen) : [];
    const filteredMilitaryVessels = mapLayers.military ? this.filterByTimeCached(this.militaryVessels, (vessel) => vessel.lastAisUpdate) : [];
    const filteredMilitaryFlightClusters = mapLayers.military ? this.filterMilitaryFlightClustersByTimeCached(this.militaryFlightClusters) : [];
    const filteredMilitaryVesselClusters = mapLayers.military ? this.filterMilitaryVesselClustersByTimeCached(this.militaryVesselClusters) : [];
    // UCDP is a historical dataset (events aged months); time-range filter always zeroes it out
    const filteredUcdpEvents = mapLayers.ucdpEvents ? this.ucdpEvents : [];

    // FAA NMS airspace restrictions are area overlays (circles up to 250 NM):
    // they are drawn first, so pipelines,
    // conflict zones and every marker inside a restricted area stay hoverable
    // and clickable.
    if (mapLayers.flights && this.notamAirspace.length > 0) {
      layers.push(...this.createNotamAirspaceLayers());
    }

    if (this.selectedChinaCorridorOverlay) {
      layers.push(...this.createChinaCorridorSelectionLayers(this.selectedChinaCorridorOverlay));
    }

    // Pipelines layer — Redis-backed evidence registry (seed-pipelines-{gas,oil}.mjs),
    // colored by derived publicBadge. Available on every variant that toggles
    // `pipelines: true`. createEnergyPipelinesLayer falls back to the legacy
    // static `PIPELINES` layer (createPipelinesLayer below) when the bootstrap
    // hasn't hydrated yet, so the static layer is a real fallback — not dead
    // code despite an earlier comment claiming it was retired in the gap #3B
    // rollout. Removing createPipelinesLayer would leave the map blank on
    // cold loads / variant switches before the first hydrate.
    if (mapLayers.pipelines) {
      layers.push(this.createEnergyPipelinesLayer());
    } else {
      this.layerCache.delete('pipelines-layer');
    }

    // Fuel shortage pins. One pin per active shortage placed at the country
    // centroid. Color by severity; click opens the FuelShortagePanel drawer
    // via event. Available on any variant with `mapLayers.fuelShortages: true`
    // (plan §R/#3 decision B).
    if (mapLayers.fuelShortages) {
      const shortageLayer = this.createEnergyShortagePinsLayer();
      if (shortageLayer) layers.push(shortageLayer);
    } else {
      this.layerCache.delete('fuel-shortages-layer');
    }

    // Live tanker positions inside chokepoint bounding boxes. AIS ship type
    // 80-89 (tanker class). Refreshed every 60s; one Map<chokepointId, ...>
    // fetch per layer-tick. renderers: ['deck'] per src/config/map-layer-definitions.ts.
    // Powered by the relay's tankerReports field (added in PR 3 U7 alongside
    // the existing military-only candidateReports). Energy Atlas parity-push.
    if (mapLayers.liveTankers) {
      // Start (or keep) the refresh loop while the layer is on. The
      // ensure helper handles the "first time on" kick + the 60s
      // setInterval; idempotent so calling it on every layers update is
      // safe. Render immediately if we already have data; the interval
      // re-renders when fresh data arrives.
      this.ensureLiveTankersLoop();
      if (this.liveTankers.length > 0) {
        layers.push(this.createLiveTankersLayer());
      }
    } else {
      // Layer toggled off → tear down the timer so we stop hitting the
      // relay even when the map is still on screen.
      this.stopLiveTankersLoop();
      this.layerCache.delete('live-tankers-layer');
    }

    // Conflict zones layer — heavy GeoJson tessellation routed through the
    // two-phase commit so it lands off the interaction frame (#4558).
    if (mapLayers.conflicts) {
      layers.push(this.createConflictZonesLayer(
        this.resolveHeavyData('conflict', () => this.buildConflictZoneGeoJson(), deferHeavy, this.emptyHeavyData),
      ));
    }

    // Military bases layer — hidden at low zoom (E: progressive disclosure) + clusters
    if (mapLayers.bases && this.isLayerVisible('bases')) {
      layers.push(this.createBasesLayer());
      layers.push(...this.createBasesClusterLayer());
    }
    layers.push(this.createEmptyGhost('bases-layer'));

    // Nuclear facilities layer — hidden at low zoom
    if (mapLayers.nuclear && this.isLayerVisible('nuclear')) {
      layers.push(this.createNuclearLayer());
    }
    layers.push(this.createEmptyGhost('nuclear-layer'));

    // Hotspots layer (all hotspots including high/breaking, with pulse + ghost)
    if (mapLayers.hotspots) {
      layers.push(...this.createHotspotsLayers());
    }

    // Datacenters layer - SQUARE icons at zoom >= 5, cluster dots at zoom < 5
    const currentZoom = this.maplibreMap?.getZoom() || 2;
    if (mapLayers.datacenters) {
      if (currentZoom >= 5) {
        layers.push(this.createDatacentersLayer());
      } else {
        layers.push(...this.createDatacenterClusterLayers());
      }
    }

    // Earthquakes layer
    if (mapLayers.natural && filteredEarthquakes.length > 0) {
      layers.push(this.createEarthquakesLayer(filteredEarthquakes));
    }
    layers.push(this.createEmptyGhost('earthquakes-layer'));

    // Natural events layers (non-TC scatter + TC tracks/cones/centers)
    if (mapLayers.natural && filteredNaturalEvents.length > 0) {
      layers.push(...this.createNaturalEventsLayers(filteredNaturalEvents));
    }

    // Disease outbreaks layer
    if (mapLayers.diseaseOutbreaks && filteredDiseaseOutbreaks.length > 0) {
      layers.push(this.createDiseaseOutbreaksLayer(filteredDiseaseOutbreaks));
    }
    layers.push(this.createEmptyGhost('disease-outbreaks-layer'));

    // Satellite fires layer (NASA FIRMS)
    if (mapLayers.fires && filteredFirmsFireData.length > 0) {
      layers.push(this.createFiresLayer(filteredFirmsFireData));
    }

    // Iran events layer
    if (mapLayers.iranAttacks && filteredIranEvents.length > 0) {
      layers.push(this.createIranEventsLayer(filteredIranEvents));
      layers.push(this.createGhostLayer('iran-events-layer', filteredIranEvents, d => [d.longitude, d.latitude], { radiusMinPixels: 12 }));
    }

    // Weather alerts layer
    if (mapLayers.weather && filteredWeatherAlerts.length > 0) {
      layers.push(this.createWeatherLayer(filteredWeatherAlerts));
    }

    // Internet outages layer
    if (mapLayers.outages && filteredOutages.length > 0) {
      layers.push(this.createOutagesLayer(filteredOutages));
    }
    layers.push(this.createEmptyGhost('outages-layer'));

    if (mapLayers.outages && filteredTrafficAnomalies.length > 0) {
      layers.push(this.createTrafficAnomaliesLayer(filteredTrafficAnomalies));
    }
    layers.push(this.createEmptyGhost('traffic-anomalies-layer'));

    if (mapLayers.outages && this.ddosLocations.length > 0) {
      layers.push(this.createDdosLocationsLayer(this.ddosLocations));
    }
    layers.push(this.createEmptyGhost('ddos-locations-layer'));

    // Cyber threat IOC layer
    if (mapLayers.cyberThreats && filteredCyberThreats.length > 0) {
      layers.push(this.createCyberThreatsLayer(filteredCyberThreats));
    }
    layers.push(this.createEmptyGhost('cyber-threats-layer'));

    // AIS density layer
    if (mapLayers.ais && this.aisDensity.length > 0) {
      layers.push(this.createAisDensityLayer());
    }

    // AIS disruptions layer (spoofing/jamming)
    if (mapLayers.ais && this.aisDisruptions.length > 0) {
      layers.push(this.createAisDisruptionsLayer());
    }
    if (mapLayers.ais && this.ukmtoIncidents.length > 0) {
      layers.push(new ScatterplotLayer<UkmtoMapIncident>({
        id: 'ukmto-incidents-layer',
        data: this.filterByTimeCached(this.ukmtoIncidents, item => new Date(item.occurredAt)),
        getPosition: item => [item.location!.longitude, item.location!.latitude],
        getRadius: 12000, radiusMinPixels: 7, radiusMaxPixels: 14,
        getFillColor: item => item.stale ? [135, 145, 155, 180] : [120, 180, 255, 220],
        stroked: true, getLineColor: [255, 255, 255, 200], lineWidthMinPixels: 1, pickable: true,
      }));
    }

    if (mapLayers.reservoirLevels && this.reservoirLevels.length > 0) {
      layers.push(this.createReservoirLevelsLayer());
    }

    // A switched-off layer also closes its popup, which cuts the video connection.
    if (!mapLayers.roadCctv) this.popup.hideIfType('roadCamera', 'roadCameraCluster');
    else layers.push(...this.createRoadCameraLayers());

    // GPS/GNSS jamming layer
    if (mapLayers.gpsJamming && this.gpsJammingHexes.length > 0) {
      layers.push(this.createGpsJammingLayer());
    }

    // Strategic ports layer (shown with AIS)
    if (mapLayers.ais) {
      layers.push(this.createPortsLayer());
    }

    // Aviation layer (flight delays + NOTAM closures + aircraft positions)
    if (mapLayers.flights && filteredFlightDelays.length > 0) {
      layers.push(this.createFlightDelaysLayer(filteredFlightDelays));
      const closures = filteredFlightDelays.filter(d => d.delayType === 'closure');
      if (closures.length > 0) {
        layers.push(this.createNotamOverlayLayer(closures));
      }
    }

    // Aircraft positions layer (live tracking, under flights toggle)
    if (mapLayers.flights && this.aircraftPositions.length > 0) {
      layers.push(this.createAircraftPositionsLayer());
    }

    // Protests layer (Supercluster-based deck.gl layers)
    if (mapLayers.protests && this.protests.length > 0) {
      layers.push(...this.createProtestClusterLayers());
    }

    // Military vessels layer
    if (mapLayers.military && filteredMilitaryVessels.length > 0) {
      layers.push(this.createMilitaryVesselsLayer(filteredMilitaryVessels));
    }

    // Military vessel clusters layer
    if (mapLayers.military && filteredMilitaryVesselClusters.length > 0) {
      layers.push(this.createMilitaryVesselClustersLayer(filteredMilitaryVesselClusters));
    }

    // Military flight trails (rendered beneath dots)
    if (mapLayers.military && this.activeFlightTrails.size > 0 && filteredMilitaryFlights.length > 0) {
      layers.push(this.createMilitaryFlightTrailsLayer(filteredMilitaryFlights));
    }

    // Military flights layer
    if (mapLayers.military && filteredMilitaryFlights.length > 0) {
      layers.push(this.createMilitaryFlightsLayer(filteredMilitaryFlights));
    }

    // Military flight clusters layer
    if (mapLayers.military && filteredMilitaryFlightClusters.length > 0) {
      layers.push(this.createMilitaryFlightClustersLayer(filteredMilitaryFlightClusters));
    }

    // Above military flights: an emergency-squawking military aircraft is drawn
    // in both layers, and its emergency marker must stay visible and clickable.
    if (mapLayers.aircraftEmergencies && this.emergencyMarkers.length > 0) {
      layers.push(new ScatterplotLayer<import('../../shared/aircraft-emergencies').EmergencyMapMarker>({
        id: 'aircraft-emergencies', data: this.emergencyMarkers,
        getPosition: aircraft => [aircraft.lon, aircraft.lat],
        getFillColor: [251, 191, 36], getLineColor: [17, 24, 39],
        getRadius: 7, radiusUnits: 'pixels', stroked: true, lineWidthMinPixels: 1,
        pickable: true,
        onClick: info => {
          if (!info.object) return false;
          this.container.dispatchEvent(new CustomEvent('aircraft-emergency-select', { detail: info.object.address }));
          return true;
        },
      }));
    }

    // Strategic waterways layer
    if (mapLayers.waterways) {
      layers.push(this.createWaterwaysLayer());
    }

    // Economic centers layer — hidden at low zoom
    if (mapLayers.economic && this.isLayerVisible('economic')) {
      layers.push(this.createEconomicCentersLayer());
    }

    // Finance variant layers
    if (mapLayers.stockExchanges) {
      layers.push(this.createStockExchangesLayer());
    }
    if (mapLayers.financialCenters) {
      layers.push(this.createFinancialCentersLayer());
    }
    if (mapLayers.centralBanks) {
      layers.push(this.createCentralBanksLayer());
    }
    if (mapLayers.commodityHubs) {
      layers.push(this.createCommodityHubsLayer());
    }

    // Critical minerals layer
    if (mapLayers.minerals) {
      layers.push(this.createMineralsLayer());
    }

    // Commodity variant layers — mine sites, processing plants, export ports
    if (mapLayers.miningSites) {
      layers.push(this.createMiningSitesLayer());
    }
    if (mapLayers.processingPlants) {
      layers.push(this.createProcessingPlantsLayer());
    }
    if (mapLayers.commodityPorts) {
      layers.push(this.createCommodityPortsLayer());
    }

    // APT Groups layer — loaded lazily when cyberThreats layer is enabled
    if (mapLayers.cyberThreats && this.aptGroups.length > 0 && !this.aptGroupsLayerFailed) {
      layers.push(this.createAPTGroupsLayer());
    }

    // UCDP georeferenced events layer
    if (mapLayers.ucdpEvents && filteredUcdpEvents.length > 0) {
      layers.push(this.createUcdpEventsLayer(filteredUcdpEvents));
    }

    // Displacement flows arc layer
    if (mapLayers.displacement && this.displacementFlows.length > 0) {
      layers.push(this.createDisplacementArcsLayer());
    }
    if (mapLayers.displacement && this.crossBorderArrivals && this.crossBorderArrivals.points.length > 0) {
      layers.push(this.createCrossBorderPointsLayer(this.crossBorderArrivals.points));
    }
    if (mapLayers.displacement && this.crossBorderArrivals?.deaths?.length) {
      layers.push(this.createCrossBorderPointsLayer(this.crossBorderArrivals.deaths, true));
    }
    if (mapLayers.displacement && this.internalDisplacement) {
      if (this.internalDisplacement.routes.length > 0) layers.push(this.createInternalDisplacementRoutesLayer(this.internalDisplacement.routes));
      if (this.internalDisplacement.regions.length > 0) layers.push(this.createInternalDisplacementRegionsLayer(this.internalDisplacement.regions));
    }

    // Climate anomalies heatmap layer
    if (mapLayers.climate && this.climateAnomalies.length > 0) {
      layers.push(this.createClimateHeatmapLayer());
    }

    // Trade routes layer
    if (mapLayers.tradeRoutes) {
      layers.push(this.createTradeRoutesLayer());
      layers.push(this.createTradeRouteTripsLayer());
      layers.push(this.createTradeChokepointsLayer());
      const hlLane = this.createHighlightedLaneLayer();
      if (hlLane) layers.push(hlLane);
      const hlMarkers = this.createHighlightedChokepointMarkers();
      if (hlMarkers) layers.push(hlMarkers);
      const bypassArcs = this.createBypassArcsLayer();
      if (bypassArcs) layers.push(bypassArcs);
      this.startTradeAnimation();
    } else {
      this.stopTradeAnimation();
      this.layerCache.delete('trade-routes-layer');
      this.layerCache.delete('trade-route-trips-layer');
      this.layerCache.delete('trade-chokepoints-layer');
      this.layerCache.delete('highlighted-chokepoint-markers');
      this.layerCache.delete('bypass-arcs-layer');
    }

    // Tech variant layers (Supercluster-based deck.gl layers for HQs and events)


    // Gulf FDI investments layer
    if (mapLayers.gulfInvestments) {
      layers.push(this.createGulfInvestmentsLayer());
    }

    // CII choropleth (country instability heat-map)
    if (mapLayers.ciiChoropleth) {
      const ciiLayer = this.createCIIChoroplethLayer();
      if (ciiLayer) layers.push(ciiLayer);
    }
    if (mapLayers.no2Activity) layers.push(...this.createNo2ActivityLayers());
    // Sanctions choropleth
    if (mapLayers.sanctions) {
      const sanctionsLayer = this.createSanctionsChoroplethLayer();
      if (sanctionsLayer) layers.push(sanctionsLayer);
    }
    // Scenario heat layer (affected countries tint)
    const scenarioHeat = this.scenarioState ? this.createScenarioHeatLayer() : null;
    if (scenarioHeat) layers.push(scenarioHeat);
    // Phase 8: Species recovery zones
    // Phase 8: Renewable energy installations
    if (mapLayers.renewableInstallations && this.renewableInstallations.length > 0) {
      layers.push(this.createRenewableInstallationsLayer());
    }

    layers.push(...this.createOrbitalTrackLayers());

    // News geo-locations (always shown if data exists)
    if (this.newsLocations.length > 0) {
      layers.push(...this.createNewsLocationsLayer());
    }

    // Last on purpose. Deck.gl picks the topmost layer, and pickingRadius
    // lets a marker drawn above this dot take the hover and the click.
    if (mapLayers.storageFacilities) {
      const storageLayer = this.createEnergyStorageLayer();
      if (storageLayer) layers.push(storageLayer);
    } else {
      this.layerCache.delete('storage-facilities-layer');
    }

    const result = this.withCategoryGlyphs(layers.filter(Boolean) as LayersList);
    result.push(...(this.distanceControl?.getLayers() ?? []));
    const elapsed = performance.now() - startTime;
    if (import.meta.env.DEV && elapsed > 16) {
      console.warn(`[DeckGLMap] buildLayers took ${elapsed.toFixed(2)}ms (>16ms budget), ${result.length} layers`);
    }
    return result;
  }

  /**
   * Layers-menu category glyph beside each point marker (#10139), so markers
   * from different layers can be told apart without toggling. Derived from
   * the layers already built, so a hidden layer leaves no glyph. Each glyph
   * layer sits right after its marker layer, so later count badges and labels
   * still draw on top, and it is not pickable: hover and click still hit the
   * marker underneath.
   */
  private withCategoryGlyphs(built: LayersList): LayersList {
    const atlas = getCategoryGlyphAtlas();
    if (!atlas) return built;
    const zoom = this.maplibreMap?.getZoom() ?? 0;
    const out: LayersList = [];
    for (const layer of built) {
      out.push(layer);
      if (!layer || typeof layer !== 'object' || !('id' in layer)) continue;
      const glyph = this.createCategoryGlyphLayer(layer as Layer, zoom, atlas);
      if (glyph) out.push(glyph);
    }
    return out;
  }

  private createCategoryGlyphLayer(base: Layer, zoom: number, atlas: CategoryGlyphAtlas): Layer | null {
    const category = DECK_POINT_LAYER_CATEGORY[base.id];
    if (!category || base.props.visible === false) return null;
    const { data, getPosition } = base.props as { data?: unknown; getPosition?: unknown };
    if (!Array.isArray(data) || typeof getPosition !== 'function') return null;
    const size = categoryGlyphSizePx(zoom, data.length);
    if (size === 0) return null;
    const radiusOf = this.markerRadiusAccessor(base, zoom, getPosition as GlyphAccessor<[number, number]>);
    if (!radiusOf) return null;
    // Badge sits just outside each marker's rendered radius, so the marker's
    // status colour stays visible at every zoom and marker size.
    const gap = Math.round(size / 2) + 2;
    const triggers = base.props.updateTriggers ?? {};
    return new IconLayer({
      id: `${base.id}-category-glyph`,
      data,
      getPosition: getPosition as (d: unknown) => [number, number],
      getIcon: () => category,
      iconAtlas: canvasAtlas(atlas.image),
      iconMapping: atlas.mapping,
      getSize: size,
      sizeUnits: 'pixels',
      getPixelOffset: (d: unknown, info: unknown) => [Math.round(radiusOf(d, info) + gap), 0],
      pickable: false,
      updateTriggers: {
        getPosition: triggers.getPosition,
        getPixelOffset: [Math.round(zoom * 10), size, triggers.getRadius ?? triggers.getSize ?? null],
      },
    });
  }

  /**
   * Per-datum rendered radius in pixels of a ScatterplotLayer or IconLayer
   * marker, from the layer's own radius/size accessor, units and pixel clamp.
   * Null for other layer types: without a known radius the badge could land
   * on the marker, so it is left off.
   */
  private markerRadiusAccessor(base: Layer, zoom: number, getPosition: GlyphAccessor<[number, number]>): GlyphAccessor<number> | null {
    const props = base.props as Record<string, unknown>;
    const read = (accessor: unknown, fallback: number): GlyphAccessor<number> =>
      typeof accessor === 'function'
        ? (d, info) => Number((accessor as GlyphAccessor<number>)(d, info))
        : () => (typeof accessor === 'number' ? accessor : fallback);
    if (base instanceof ScatterplotLayer) {
      const radius = read(props.getRadius, 1);
      return (d, info) => markerPixelRadius({
        units: props.radiusUnits as string | undefined,
        value: radius(d, info),
        scale: props.radiusScale as number | undefined,
        minPx: props.radiusMinPixels as number | undefined,
        maxPx: props.radiusMaxPixels as number | undefined,
        lat: getPosition(d, info)[1],
        zoom,
      });
    }
    if (base instanceof IconLayer) {
      const sizeOf = read(props.getSize, 1);
      return (d, info) => markerPixelRadius({
        units: (props.sizeUnits as string | undefined) ?? 'pixels',
        value: sizeOf(d, info),
        scale: props.sizeScale as number | undefined,
        minPx: props.sizeMinPixels as number | undefined,
        maxPx: props.sizeMaxPixels as number | undefined,
        lat: getPosition(d, info)[1],
        zoom,
      }) / 2;
    }
    return null;
  }

  // Layer creation methods
  private createPipelinesLayer(): PathLayer {
    const highlightedPipelines = this.highlightedAssets.pipeline;
    const cacheKey = 'pipelines-layer';
    const cached = this.layerCache.get(cacheKey) as PathLayer | undefined;
    const highlightSignature = this.getSetSignature(highlightedPipelines);
    if (cached && highlightSignature === this.lastPipelineHighlightSignature) return cached;

    const layer = new PathLayer({
      id: cacheKey,
      data: PIPELINES,
      getPath: (d) => d.points,
      getColor: (d) => {
        if (highlightedPipelines.has(d.id)) {
          return [255, 100, 100, 200] as [number, number, number, number];
        }
        const colorKey = d.type as keyof typeof PIPELINE_COLORS;
        const hex = PIPELINE_COLORS[colorKey] || '#666666';
        return this.hexToRgba(hex, 150);
      },
      getWidth: (d) => highlightedPipelines.has(d.id) ? 3 : 1.5,
      widthMinPixels: 1,
      widthMaxPixels: 4,
      pickable: true,
      updateTriggers: { highlighted: highlightSignature },
    });

    this.lastPipelineHighlightSignature = highlightSignature;
    this.layerCache.set(cacheKey, layer);
    return layer;
  }

  // Energy-variant override for the pipelines map layer. Instead of the
  // static PIPELINES config (colored by oil/gas type), this reads the
  // evidence-backed pipeline registries seeded by scripts/seed-pipelines-
  // {gas,oil}.mjs and colors each path by its derived publicBadge —
  // flowing/reduced/offline/disputed. Click dispatches an
  // `open-pipeline-detail` window event that PipelineStatusPanel listens
  // for to open its drawer. Falls back to the static layer if bootstrap
  // hasn't hydrated yet (e.g. variant switch before the fetch completes).
  private createEnergyPipelinesLayer(): PathLayer {
    const cacheKey = 'pipelines-layer';
    const highlightedPipelines = this.highlightedAssets.pipeline;
    const highlightSignature = this.getSetSignature(highlightedPipelines);

    interface RawEntry {
      id?: string; name?: string; commodityType?: string;
      startPoint?: { lat?: number; lon?: number };
      endPoint?:   { lat?: number; lon?: number };
      waypoints?:  Array<{ lat?: number; lon?: number }>;
      operator?: string;
      evidence?: PipelineEvidenceInput;
    }
    interface EnergyPipeline {
      id: string;
      name: string;
      operator: string;
      commodityType: string;
      points: Array<[number, number]>;
      badge: PipelinePublicBadge;
    }

    // Read through the shared store instead of getHydratedData directly —
    // getHydratedData is single-use (deletes on first read), and this same
    // data is also consumed by PipelineStatusPanel. The store memoizes so
    // both consumers see identical data regardless of mount order.
    const { gas, oil } = getCachedPipelineRegistries() as {
      gas: { pipelines?: Record<string, RawEntry> } | undefined;
      oil: { pipelines?: Record<string, RawEntry> } | undefined;
    };
    const rawEntries: RawEntry[] = [
      ...Object.values(gas?.pipelines ?? {}),
      ...Object.values(oil?.pipelines ?? {}),
    ];

    // Bootstrap not hydrated yet → fall back to the static layer so the
    // map always has some representation of the pipelines toggle.
    if (rawEntries.length === 0) return this.createPipelinesLayer();

    const data: EnergyPipeline[] = rawEntries
      .map(raw => {
        const id = typeof raw.id === 'string' ? raw.id : '';
        if (!id) return null;
        const start = raw.startPoint;
        const end = raw.endPoint;
        if (!start || !end || typeof start.lat !== 'number' || typeof start.lon !== 'number' ||
            typeof end.lat !== 'number' || typeof end.lon !== 'number') return null;
        const points: Array<[number, number]> = [[start.lon, start.lat]];
        if (Array.isArray(raw.waypoints)) {
          for (const wp of raw.waypoints) {
            if (wp && typeof wp.lat === 'number' && typeof wp.lon === 'number') {
              points.push([wp.lon, wp.lat]);
            }
          }
        }
        points.push([end.lon, end.lat]);
        return {
          id,
          name: raw.name || id,
          operator: raw.operator || '',
          commodityType: raw.commodityType || 'gas',
          points,
          badge: derivePipelinePublicBadge(raw.evidence),
        } as EnergyPipeline;
      })
      .filter((p): p is EnergyPipeline => p != null);

    const HIGHLIGHT_COLOR: [number, number, number, number] = [255, 100, 100, 240];
    const badgeColor = (b: PipelinePublicBadge): [number, number, number, number] => {
      switch (b) {
        case 'flowing':  return [46, 204, 113, 200];  // green
        case 'reduced':  return [243, 156, 18, 220];  // amber
        case 'offline':  return [231, 76, 60, 230];   // red
        case 'disputed': return [155, 89, 182, 220];  // purple
      }
    };

    const layer = new PathLayer<EnergyPipeline>({
      id: cacheKey,
      data,
      getPath: d => d.points,
      getColor: d => highlightedPipelines.has(d.id) ? HIGHLIGHT_COLOR : badgeColor(d.badge),
      getWidth: d => {
        if (highlightedPipelines.has(d.id)) return 4;
        return (d.badge === 'offline' || d.badge === 'disputed') ? 3 : 2;
      },
      widthMinPixels: 1.5,
      widthMaxPixels: 6,
      pickable: true,
      // updateTriggers make DeckGL recompute per-path getColor/getWidth
      // when the highlight set changes; without this, flashAssets() /
      // highlightAssets() would have no visible effect on the energy layer.
      updateTriggers: {
        getColor: highlightSignature,
        getWidth: highlightSignature,
      },
      onClick: info => {
        const obj = info?.object as EnergyPipeline | undefined;
        if (!obj?.id) return false;
        // Emit an event; PipelineStatusPanel listens and opens its drawer.
        // Cross-component coupling stays loose — no direct reference to the
        // panel class, and if the panel isn't mounted the event is a no-op.
        try {
          window.dispatchEvent(new CustomEvent('energy:open-pipeline-detail', {
            detail: { pipelineId: obj.id },
          }));
        } catch {
          // Non-browser / tauri edge cases — silent no-op.
        }
        return true;
      },
    });

    // Intentionally NOT caching this layer: the underlying registries can
    // update via setCachedPipelineRegistries() when the panel's RPC lands,
    // and cached layers keyed only on highlightSignature would serve stale
    // data. With ~25 critical-asset pipelines, rebuild cost per render is
    // trivial (far cheaper than a stale-data UI bug).
    return layer;
  }

  /**
   * Storage facilities scatterplot layer (energy variant only). Reads
   * through the shared store so this layer and StorageFacilityMapPanel
   * both see the same bootstrap-hot registry without racing on
   * getHydratedData's single-use drain.
   *
   * Dot radius = log(capacity) so Ras Laffan (77 Mtpa) visually dominates
   * Chiren (6.5 TWh) without blowing out small sites to invisibility.
   * Color = derived publicBadge, same deriver as the server handler.
   */
  private createEnergyStorageLayer(): ScatterplotLayer | null {
    const cacheKey = 'storage-facilities-layer';

    interface RawEntry {
      id?: string; name?: string; operator?: string;
      facilityType?: string; country?: string;
      location?: { lat?: number; lon?: number };
      capacityTwh?: number; capacityMb?: number; capacityMtpa?: number;
      evidence?: StorageEvidenceInput;
    }
    interface EnergyStorageDot {
      id: string;
      name: string;
      operator: string;
      facilityType: string;
      country: string;
      position: [number, number];
      capacityDisplay: string;
      radius: number;
      badge: StoragePublicBadge;
    }

    const { registry } = getCachedStorageFacilityRegistry() as {
      registry: { facilities?: Record<string, RawEntry> } | undefined;
    };
    const rawEntries: RawEntry[] = Object.values(registry?.facilities ?? {});
    if (rawEntries.length === 0) return null;

    const data: EnergyStorageDot[] = rawEntries
      .map(raw => {
        const id = typeof raw.id === 'string' ? raw.id : '';
        if (!id) return null;
        const loc = raw.location;
        if (!loc || typeof loc.lat !== 'number' || typeof loc.lon !== 'number') return null;

        // Capacity → radius. Each facility type has its own unit, so
        // normalize to a common "relative size" before log — Mtpa is
        // already the largest numerically; TWh and Mb are comparable.
        let cap = 0;
        let capDisplay = '—';
        if (raw.facilityType === 'ugs' && typeof raw.capacityTwh === 'number' && raw.capacityTwh > 0) {
          cap = raw.capacityTwh;
          capDisplay = `${raw.capacityTwh.toFixed(1)} TWh`;
        } else if ((raw.facilityType === 'spr' || raw.facilityType === 'crude_tank_farm')
                   && typeof raw.capacityMb === 'number' && raw.capacityMb > 0) {
          cap = raw.capacityMb;
          capDisplay = `${raw.capacityMb.toLocaleString()} Mb`;
        } else if ((raw.facilityType === 'lng_export' || raw.facilityType === 'lng_import')
                   && typeof raw.capacityMtpa === 'number' && raw.capacityMtpa > 0) {
          cap = raw.capacityMtpa;
          capDisplay = `${raw.capacityMtpa.toFixed(1)} Mtpa`;
        }
        // log-scale radius so small sites stay visible; floor + ceiling to
        // keep hit targets reasonable at all zoom levels.
        const radius = Math.max(6000, Math.min(26000, 5000 + Math.log(Math.max(cap, 1)) * 5500));

        return {
          id,
          name: raw.name || id,
          operator: raw.operator || '',
          facilityType: raw.facilityType || 'unknown',
          country: raw.country || '',
          position: [loc.lon, loc.lat] as [number, number],
          capacityDisplay: capDisplay,
          radius,
          badge: deriveStoragePublicBadge(raw.evidence),
        } as EnergyStorageDot;
      })
      .filter((d): d is EnergyStorageDot => d != null);

    const badgeColor = (b: StoragePublicBadge): [number, number, number, number] => {
      switch (b) {
        case 'operational': return [46, 204, 113, 220];  // green
        case 'reduced':     return [243, 156, 18, 230];  // amber
        case 'offline':     return [231, 76, 60, 240];   // red
        case 'disputed':    return [155, 89, 182, 230];  // purple
      }
    };

    return new ScatterplotLayer<EnergyStorageDot>({
      id: cacheKey,
      data,
      getPosition: d => d.position,
      getFillColor: d => badgeColor(d.badge),
      getRadius: d => d.radius,
      stroked: true,
      getLineColor: [255, 255, 255, 200],
      lineWidthMinPixels: 1,
      radiusMinPixels: 5,
      radiusMaxPixels: 28,
      pickable: true,
      onClick: info => {
        const obj = info?.object as EnergyStorageDot | undefined;
        if (!obj?.id) return false;
        let claimed = false;
        try {
          const event = new CustomEvent('energy:open-storage-facility-detail', {
            cancelable: true,
            detail: { facilityId: obj.id },
          });
          window.dispatchEvent(event);
          claimed = event.defaultPrevented;
        } catch {
          claimed = false;
        }
        if (!claimed) {
          this.popup.show({
            type: 'storageFacility',
            data: {
              id: obj.id,
              name: obj.name,
              operator: obj.operator,
              facilityType: obj.facilityType,
              country: obj.country,
              capacityDisplay: obj.capacityDisplay,
              badge: obj.badge,
            },
            x: info.x ?? 0,
            y: info.y ?? 0,
          });
        }
        return true;
      },
    });
  }

  /**
   * Fuel shortage pins (energy variant only). One dot per active shortage
   * placed at the country centroid. Color by severity (confirmed = red,
   * watch = amber). Click dispatches 'energy:open-fuel-shortage-detail'
   * which FuelShortagePanel listens for.
   *
   * Multiple shortages in the same country stack with a small angular
   * offset so they don't render as one overlapping dot.
   */
  private createEnergyShortagePinsLayer(): ScatterplotLayer | null {
    const cacheKey = 'fuel-shortages-layer';

    interface RawEntry {
      id?: string; country?: string; product?: string; severity?: string;
      shortDescription?: string;
      resolvedAt?: string | null;
    }
    interface ShortagePin {
      id: string;
      country: string;
      product: string;
      severity: string;
      description: string;
      position: [number, number];
    }

    const { registry } = getCachedFuelShortageRegistry() as {
      registry: { shortages?: Record<string, RawEntry> } | undefined;
    };
    // Exclude resolved shortages — a pin on the map is a claim of an
    // ACTIVE crisis, and rendering resolved entries as active inflates
    // severity counts and shows stale crisis data. Classifier writes
    // resolvedAt as ISO string on resolution; raw seed uses null.
    const rawEntries: RawEntry[] = Object.values(registry?.shortages ?? {})
      .filter(s => !s.resolvedAt);
    if (rawEntries.length === 0) return null;

    // Stack multiple shortages per country by offsetting longitudes.
    const perCountryCount = new Map<string, number>();

    const data: ShortagePin[] = rawEntries
      .map(raw => {
        const id = typeof raw.id === 'string' ? raw.id : '';
        if (!id) return null;
        const country = raw.country;
        if (typeof country !== 'string' || country.length !== 2) return null;
        const centroid = getCountryCentroid(country);
        if (!centroid) return null;
        const idx = perCountryCount.get(country) ?? 0;
        perCountryCount.set(country, idx + 1);
        // ~0.8° offset per additional pin in the same country.
        const offsetLon = idx === 0 ? 0 : (idx * 0.8 * (idx % 2 === 0 ? 1 : -1));
        return {
          id,
          country,
          product: raw.product || '',
          severity: raw.severity || 'watch',
          description: raw.shortDescription || '',
          position: [centroid.lon + offsetLon, centroid.lat] as [number, number],
        };
      })
      .filter((d): d is ShortagePin => d != null);

    const severityColor = (sev: string): [number, number, number, number] => {
      switch (sev) {
        case 'confirmed': return [231, 76, 60, 240];  // red
        case 'watch':     return [243, 156, 18, 230]; // amber
        default:          return [127, 140, 141, 200]; // grey
      }
    };

    return new ScatterplotLayer<ShortagePin>({
      id: cacheKey,
      data,
      getPosition: d => d.position,
      getFillColor: d => severityColor(d.severity),
      // Confirmed pins slightly larger than watch to pre-attentively indicate weight.
      getRadius: d => d.severity === 'confirmed' ? 55000 : 38000,
      stroked: true,
      getLineColor: [255, 255, 255, 230],
      lineWidthMinPixels: 1.5,
      radiusMinPixels: 7,
      radiusMaxPixels: 24,
      pickable: true,
      onClick: info => {
        const obj = info?.object as ShortagePin | undefined;
        if (!obj?.id) return false;
        try {
          window.dispatchEvent(new CustomEvent('energy:open-fuel-shortage-detail', {
            detail: { shortageId: obj.id },
          }));
        } catch {
          // Silent no-op on non-browser runtimes.
        }
        return true;
      },
    });
  }

  /**
   * All conflict-zone features paired with their bounds, built once and cached.
   * Cheap (feature construction + a bounds scan — no tessellation); invalidated
   * with the culled cache on countries-geometry load. The heavy per-zone cost
   * (country-multipolygon tessellation) is only paid for the culled subset in
   * `buildConflictZoneGeoJson`.
   */
  private buildAllConflictZoneFeatures(): BoundedFeature[] {
    if (this.conflictZoneBounded) return this.conflictZoneBounded;

    const bounded: BoundedFeature[] = [];
    // A feature with no computable bounds (empty/degenerate geometry) is
    // intentionally excluded — deck.gl skips such geometry anyway, and it can't
    // be viewport-tested. CONFLICT_ZONES + country features are always valid, so
    // this is a safety guard, not an expected drop.
    const push = (feature: GeoJSON.Feature): void => {
      const bounds = geometryBounds(feature.geometry);
      if (bounds) bounded.push({ bounds, feature });
    };

    for (const zone of CONFLICT_ZONES) {
      const isoCodes = CONFLICT_COUNTRY_ISO[zone.id];
      let usedCountryGeometry = false;

      if (isoCodes?.length && this.countriesGeoJsonData) {
        for (const feature of this.countriesGeoJsonData.features) {
          const code = feature.properties?.['ISO3166-1-Alpha-2'];
          if (typeof code !== 'string' || !isoCodes.includes(code)) continue;

          push({
            type: 'Feature',
            properties: { id: zone.id, name: zone.name, intensity: zone.intensity },
            geometry: feature.geometry,
          });
          usedCountryGeometry = true;
        }
      }

      if (usedCountryGeometry) continue;

      push({
        type: 'Feature',
        properties: { id: zone.id, name: zone.name, intensity: zone.intensity },
        geometry: { type: 'Polygon', coordinates: [ensureClosedRing(zone.coords)] },
      });
    }

    this.conflictZoneBounded = bounded;
    return bounded;
  }

  /**
   * #4561: bound the conflict-zone tessellation to the current viewport. Only
   * zones whose bounds intersect the (padded) viewport are handed to deck.gl, so
   * the synchronous tessellation cost scales with what's on screen — not the
   * global zone set. Cached by a quantized viewport key so a small pan reuses the
   * previous cull; `moveend` already re-runs `buildLayers`, refreshing the key.
   * At world/low zoom every zone is included (culling can't reduce the count
   * there — that case is bounded by low-zoom simplification, U2).
   */
  private buildConflictZoneGeoJson(): GeoJSON.FeatureCollection {
    const bounded = this.buildAllConflictZoneFeatures();

    const mapBounds = this.maplibreMap?.getBounds();
    if (!mapBounds) {
      const key = 'preinit';
      if (key === this.conflictZoneContentKey && this.conflictZoneGeoJson) {
        return this.conflictZoneGeoJson;
      }
      // Pre-map-init: no viewport to cull against — render all (prior behavior).
      this.conflictZoneGeoJson = { type: 'FeatureCollection', features: bounded.map((b) => b.feature) };
      this.conflictZoneContentKey = key;
      return this.conflictZoneGeoJson;
    }

    // These layers are built for the Full View, where the ordinary camera
    // stays inside one world (#4561 review P3-a).
    const viewport: BBox = [
      mapBounds.getWest(), mapBounds.getSouth(), mapBounds.getEast(), mapBounds.getNorth(),
    ];
    const zoom = this.maplibreMap?.getZoom() ?? 2;
    const tolerance = zoomToSimplifyTolerance(zoom);

    // The cull (bbox tests over the static zone set) is cheap and runs every
    // build; the content key = culled index set + tolerance captures exactly what
    // the FeatureCollection contains, so an unchanged visible set reuses the
    // cached FC ref and the deck.gl re-tessellation short-circuits (review P2).
    const indices = culledIndices(bounded, viewport);
    const contentKey = `${tolerance.toFixed(4)}:${indices.join(',')}`;
    if (contentKey === this.conflictZoneContentKey && this.conflictZoneGeoJson) {
      return this.conflictZoneGeoJson;
    }

    // U2: at world/low zoom the cull can't reduce the count, so RDP-simplify the
    // (invisible-at-this-zoom) sub-pixel vertices to bound tessellation. New
    // geometry objects — never mutate the shared country geometry.
    const features: GeoJSON.Feature[] = indices.map((i) => {
      const feature = bounded[i]?.feature;
      if (!feature) return null;
      return tolerance > 0 ? { ...feature, geometry: simplifyGeometry(feature.geometry, tolerance) } : feature;
    }).filter((f): f is GeoJSON.Feature => f !== null);

    this.conflictZoneGeoJson = { type: 'FeatureCollection', features };
    this.conflictZoneContentKey = contentKey;
    return this.conflictZoneGeoJson;
  }

  /**
   * Viewport-culled countries geojson for the choropleth layers (#4601). Mirrors the
   * conflict-zone cull (#4561): build the bounded set once, cull to the current
   * viewport, and content-key cache so an unchanged visible set reuses the FC ref
   * (Object.is short-circuits the deck.gl re-tessellation). Re-culled on pan/zoom via
   * updateLayers(). Cull-only — no RDP simplify, so country borders stay crisp; at
   * world/low zoom every country is visible so the full ref is returned unchanged.
   */
  private getCulledCountriesGeoJson(): GeoJSON.FeatureCollection | null {
    const data = this.countriesGeoJsonData;
    if (!data) return null;
    if (!this.countriesBounded) {
      const bounded: BoundedFeature[] = [];
      for (const feature of data.features) {
        const bounds = geometryBounds(feature.geometry);
        if (bounds) bounded.push({ bounds, feature });
      }
      this.countriesBounded = bounded;
    }
    const mapBounds = this.maplibreMap?.getBounds();
    if (!mapBounds) return data; // pre-map-init: no viewport — render all (prior behavior)
    const viewport: BBox = [
      mapBounds.getWest(), mapBounds.getSouth(), mapBounds.getEast(), mapBounds.getNorth(),
    ];
    const indices = culledIndices(this.countriesBounded, viewport);
    // All countries visible (world/low zoom) — return the full ref, no new FC alloc.
    if (indices.length === this.countriesBounded.length) return data;
    const contentKey = indices.join(',');
    if (contentKey === this.culledCountriesContentKey && this.culledCountriesGeoJson) {
      return this.culledCountriesGeoJson;
    }
    const features = indices.map((i) => this.countriesBounded![i]!.feature);
    this.culledCountriesGeoJson = { type: 'FeatureCollection', features };
    this.culledCountriesContentKey = contentKey;
    return this.culledCountriesGeoJson;
  }

  /**
   * Two-phase heavy-layer data (#4558). On the immediate (deferHeavy) frame,
   * stage the freshly-computed data and render the previously-committed value
   * (or `empty` on first build) so the heavy deck.gl tessellation is deferred;
   * the gate's deferred pass (deferHeavy=false) renders the committed real data.
   * Unchanged data short-circuits in the gate (no extra frame).
   */
  private resolveHeavyData<T>(key: string, compute: () => T, deferHeavy: boolean, empty: T): T {
    if (deferHeavy) {
      const real = compute();
      this.heavyGate.stage(key, real);
      return (this.heavyGate.present(key) as T | undefined) ?? empty;
    }
    return (this.heavyGate.present(key) as T | undefined) ?? compute();
  }

  private createConflictZonesLayer(data: GeoJSON.FeatureCollection): GeoJsonLayer {
    const cacheKey = this.countriesGeoJsonData
      ? 'conflict-zones-layer-country-geometry'
      : 'conflict-zones-layer';

    const layer = new GeoJsonLayer({
      id: cacheKey,
      data,
      filled: true,
      stroked: true,
      getFillColor: () => COLORS.conflict,
      getLineColor: () => getCurrentTheme() === 'light'
        ? [255, 0, 0, 120] as [number, number, number, number]
        : [255, 0, 0, 180] as [number, number, number, number],
      getLineWidth: 2,
      lineWidthMinPixels: 1,
      pickable: true,
    });
    return layer;
  }

  private getBasesData(): MilitaryBaseEnriched[] {
    if (this.serverBasesLoaded) return this.serverBases;
    const bases = getCachedMilitaryBases() as MilitaryBaseEnriched[];
    if (bases.length === 0) this.requestBaseConfigRender();
    return bases;
  }

  private requestBaseConfigRender(): void {
    if (this.baseConfigLoadPending) return;
    this.baseConfigLoadPending = true;
    void preloadMilitaryBases()
      .then(() => {
        this.baseConfigLoadPending = false;
        if (!this.destroyed) this.render();
      })
      .catch((error) => {
        this.baseConfigLoadPending = false;
        console.warn('[DeckGLMap] Military base config unavailable:', error);
      });
  }

  private createBasesLayer(): IconLayer {
    const highlightedBases = this.highlightedAssets.base;
    const zoom = this.maplibreMap?.getZoom() || 3;
    const alphaScale = Math.min(1, (zoom - 2.5) / 2.5);
    const a = Math.round(160 * Math.max(0.3, alphaScale));
    const data = this.getBasesData();

    return new IconLayer({
      id: 'bases-layer',
      data,
      getPosition: (d) => [d.lon, d.lat],
      getIcon: () => 'triangleUp',
      iconAtlas: markerIcon('triangleUp'),
      iconMapping: BASES_ICON_MAPPING,
      getSize: (d) => highlightedBases.has(d.id) ? 16 : 11,
      getColor: (d) => {
        if (highlightedBases.has(d.id)) {
          return [255, 100, 100, 220] as [number, number, number, number];
        }
        return getMilitaryBaseColor(d.type, a);
      },
      sizeScale: 1,
      sizeMinPixels: 6,
      sizeMaxPixels: 16,
      pickable: true,
    });
  }

  private createBasesClusterLayer(): Layer[] {
    if (this.serverBaseClusters.length === 0) return [];
    const zoom = this.maplibreMap?.getZoom() || 3;
    const alphaScale = Math.min(1, (zoom - 2.5) / 2.5);
    // Dense base clusters should leave the geographic reference visible beneath.
    const a = Math.round(130 * Math.max(0.3, alphaScale));

    const scatterLayer = new ScatterplotLayer<ServerBaseCluster>({
      id: 'bases-cluster-layer',
      data: this.serverBaseClusters,
      getPosition: (d) => [d.longitude, d.latitude],
      getRadius: (d) => Math.max(8000, Math.log2(d.count) * 6000),
      getFillColor: (d) => getMilitaryBaseColor(d.dominantType, a),
      radiusMinPixels: 8,
      radiusMaxPixels: 24,
      pickable: true,
    });

    const textLayer = new TextLayer<ServerBaseCluster>({
      id: 'bases-cluster-text',
      data: this.serverBaseClusters,
      getPosition: (d) => [d.longitude, d.latitude],
      getText: (d) => String(d.count),
      getSize: 12,
      getColor: [255, 255, 255, 220],
      fontWeight: 'bold',
      getTextAnchor: 'middle',
      getAlignmentBaseline: 'center',
    });

    return [scatterLayer, textLayer];
  }

  private createNuclearLayer(): IconLayer {
    const highlightedNuclear = this.highlightedAssets.nuclear;
    // Stable catalog array (#7777): same reference across unchanged renders
    // so deck.gl skips instance-attribute rebuilds; the sorted-content
    // signature below (never the in-place-mutated Set) invalidates the
    // highlight-dependent attributes.
    const data = this.getActiveNuclearFacilities();
    const highlightSignature = this.getSetSignature(highlightedNuclear);

    // Nuclear: HEXAGON icons - yellow/orange color, semi-transparent
    return new IconLayer({
      id: 'nuclear-layer',
      data,
      getPosition: (d) => [d.lon, d.lat],
      getIcon: () => 'hexagon',
      iconAtlas: markerIcon('hexagon'),
      iconMapping: NUCLEAR_ICON_MAPPING,
      getSize: (d) => highlightedNuclear.has(d.id) ? 15 : 11,
      getColor: (d) => {
        if (highlightedNuclear.has(d.id)) {
          return [255, 100, 100, 220] as [number, number, number, number];
        }
        if (d.status === 'contested') {
          return [255, 50, 50, 200] as [number, number, number, number];
        }
        return [255, 220, 0, 200] as [number, number, number, number]; // Semi-transparent yellow
      },
      sizeScale: 1,
      sizeMinPixels: 6,
      sizeMaxPixels: 15,
      pickable: true,
      updateTriggers: { getSize: highlightSignature, getColor: highlightSignature },
    });
  }

  private createPortsLayer(): ScatterplotLayer {
    return new ScatterplotLayer({
      id: 'ports-layer',
      data: PORTS,
      getPosition: (d) => [d.lon, d.lat],
      getRadius: 6000,
      getFillColor: (d) => {
        // Color by port type (matching old Map.ts icons)
        switch (d.type) {
          case 'naval': return [100, 150, 255, 200] as [number, number, number, number]; // Blue - ⚓
          case 'oil': return [255, 140, 0, 200] as [number, number, number, number]; // Orange - 🛢️
          case 'lng': return [255, 200, 50, 200] as [number, number, number, number]; // Yellow - 🛢️
          case 'container': return [0, 200, 255, 180] as [number, number, number, number]; // Cyan - 🏭
          case 'mixed': return [150, 200, 150, 180] as [number, number, number, number]; // Green
          case 'bulk': return [180, 150, 120, 180] as [number, number, number, number]; // Brown
          default: return [0, 200, 255, 160] as [number, number, number, number];
        }
      },
      radiusMinPixels: 4,
      radiusMaxPixels: 10,
      pickable: true,
    });
  }

  private createFlightDelaysLayer(delays: AirportDelayAlert[]): ScatterplotLayer {
    return new ScatterplotLayer({
      id: 'flight-delays-layer',
      data: delays,
      getPosition: (d) => [d.lon, d.lat],
      getRadius: (d) => {
        if (d.severity === 'severe') return 15000;
        if (d.severity === 'major') return 12000;
        if (d.severity === 'moderate') return 10000;
        // 'unknown' = no telemetry (#3707). Keep the marker visible but
        // small so it doesn't compete with real alerts.
        if (d.severity === 'unknown') return 6000;
        return 8000;
      },
      getFillColor: (d) => {
        if (d.severity === 'severe') return [255, 50, 50, 200] as [number, number, number, number];
        if (d.severity === 'major') return [255, 150, 0, 200] as [number, number, number, number];
        if (d.severity === 'moderate') return [255, 200, 100, 180] as [number, number, number, number];
        // 'unknown' renders desaturated grey — distinct from the lighter grey
        // used for 'normal' so users can tell "no data" from "healthy".
        if (d.severity === 'unknown') return [120, 120, 130, 120] as [number, number, number, number];
        return [180, 180, 180, 150] as [number, number, number, number];
      },
      radiusMinPixels: 4,
      radiusMaxPixels: 15,
      pickable: true,
    });
  }

  private createNotamOverlayLayer(closures: AirportDelayAlert[]): ScatterplotLayer {
    return new ScatterplotLayer({
      id: 'notam-overlay-layer',
      data: closures,
      getPosition: (d) => [d.lon, d.lat],
      getRadius: 55000,
      getFillColor: [255, 40, 40, 100] as [number, number, number, number],
      getLineColor: [255, 40, 40, 200] as [number, number, number, number],
      stroked: true,
      lineWidthMinPixels: 2,
      radiusMinPixels: 8,
      radiusMaxPixels: 40,
      pickable: true,
    });
  }

  // Polygons where NMS ships them, radius circles (metres, so they scale with
  // zoom) when the Q-line gives a radius, and fixed-size markers otherwise:
  // most FDC TFRs describe their shape only in text.
  private createNotamAirspaceLayers(): Layer[] {
    const color = (row: NotamAirspaceRestriction, alpha: number): [number, number, number, number] => {
      const [r, g, b] = NOTAM_AIRSPACE_COLORS[row.kind];
      return [r, g, b, row.upcoming ? Math.round(alpha * 0.45) : alpha];
    };
    const { polygons, circles, markers } = this.notamAirspaceParts;
    return [
      new PolygonLayer<{ row: NotamAirspaceRestriction; ring: [number, number][] }>({
        id: 'notam-airspace-polygons',
        data: polygons,
        getPolygon: (d) => d.ring,
        getFillColor: (d) => color(d.row, 45),
        getLineColor: (d) => color(d.row, 210),
        lineWidthMinPixels: 1,
        stroked: true,
        pickable: true,
      }),
      new ScatterplotLayer<NotamAirspaceRestriction>({
        id: 'notam-airspace-circles',
        data: circles,
        getPosition: (d) => d.center,
        getRadius: (d) => (d.radiusNm ?? 0) * 1852,
        getFillColor: (d) => color(d, 35),
        getLineColor: (d) => color(d, 200),
        stroked: true,
        lineWidthMinPixels: 1,
        radiusMinPixels: 3,
        pickable: true,
      }),
      new ScatterplotLayer<NotamAirspaceRestriction>({
        id: 'notam-airspace-markers',
        data: markers,
        getPosition: (d) => d.center,
        getRadius: 5,
        radiusUnits: 'pixels',
        getFillColor: (d) => color(d, 200),
        getLineColor: [17, 24, 39, 220],
        stroked: true,
        lineWidthMinPixels: 1,
        pickable: true,
      }),
    ];
  }

  private createAircraftPositionsLayer(): IconLayer<PositionSample> {
    return new IconLayer<PositionSample>({
      id: 'aircraft-positions-layer',
      data: this.aircraftPositions,
      getPosition: (d) => [d.lon, d.lat],
      getIcon: () => 'plane',
      iconAtlas: markerIcon('plane'),
      iconMapping: AIRCRAFT_ICON_MAPPING,
      getSize: (d) => d.onGround ? 14 : 18,
      getColor: (d) => {
        if (d.onGround) return [120, 120, 120, 160] as [number, number, number, number];
        const [r, g, b] = altitudeToColor(d.altitudeFt);
        return [r, g, b, 220] as [number, number, number, number];
      },
      getAngle: (d) => -d.trackDeg,
      sizeMinPixels: 8,
      sizeMaxPixels: 28,
      sizeScale: 1,
      pickable: true,
      billboard: false,
    });
  }

  private createGhostLayer<T>(id: string, data: T[], getPosition: (d: T) => [number, number], opts: { radiusMinPixels?: number } = {}): ScatterplotLayer<T> {
    return new ScatterplotLayer<T>({
      id: `${id}-ghost`,
      data,
      getPosition,
      getRadius: 1,
      radiusMinPixels: opts.radiusMinPixels ?? 12,
      getFillColor: [0, 0, 0, 0],
      pickable: true,
    });
  }

  /** Empty sentinel layer — keeps a stable layer ID for deck.gl interleaved mode without rendering anything. */
  private createEmptyGhost(id: string): ScatterplotLayer {
    return new ScatterplotLayer({ id: `${id}-ghost`, data: [], getPosition: () => [0, 0], visible: false });
  }

  private createDatacentersLayer(): IconLayer {
    const highlightedDC = this.highlightedAssets.datacenter;
    // Stable catalog array (#7777): same reference across unchanged renders
    // so deck.gl skips instance-attribute rebuilds; the sorted-content
    // signature below (never the in-place-mutated Set) invalidates the
    // highlight-dependent attributes.
    const data = this.getActiveDatacenters();
    const highlightSignature = this.getSetSignature(highlightedDC);

    // Datacenters: SQUARE icons - purple color, semi-transparent for layering
    return new IconLayer({
      id: 'datacenters-layer',
      data,
      getPosition: (d) => [d.lon, d.lat],
      getIcon: () => 'square',
      iconAtlas: markerIcon('square'),
      iconMapping: DATACENTER_ICON_MAPPING,
      getSize: (d) => highlightedDC.has(d.id) ? 14 : 10,
      getColor: (d) => {
        if (highlightedDC.has(d.id)) {
          return [255, 100, 100, 200] as [number, number, number, number];
        }
        if (d.status === 'planned') {
          return [136, 68, 255, 100] as [number, number, number, number]; // Transparent for planned
        }
        return [136, 68, 255, 140] as [number, number, number, number]; // ~55% opacity
      },
      sizeScale: 1,
      sizeMinPixels: 6,
      sizeMaxPixels: 14,
      pickable: true,
      updateTriggers: { getSize: highlightSignature, getColor: highlightSignature },
    });
  }

  private createEarthquakesLayer(earthquakes: Earthquake[]): ScatterplotLayer {
    return new ScatterplotLayer({
      id: 'earthquakes-layer',
      data: earthquakes,
      getPosition: (d) => [d.location?.longitude ?? 0, d.location?.latitude ?? 0],
      getRadius: (d) => 2 ** d.magnitude * 1000,
      getFillColor: (d) => {
        const mag = d.magnitude;
        if (mag >= 6) return [255, 0, 0, 200] as [number, number, number, number];
        if (mag >= 5) return [255, 100, 0, 200] as [number, number, number, number];
        return COLORS.earthquake;
      },
      radiusMinPixels: 4,
      radiusMaxPixels: 30,
      pickable: true,
    });
  }

  private createNaturalEventsLayers(events: NaturalEvent[]): Layer[] {
    const nonTC = events.filter(e => !e.stormName && !e.windKt);
    const cyclones = events.filter(e => e.stormName || e.windKt);
    const layers: Layer[] = [];

    if (nonTC.length > 0) {
      layers.push(new ScatterplotLayer({
        id: 'natural-events-layer',
        data: nonTC,
        getPosition: (d: NaturalEvent) => [d.lon, d.lat],
        getRadius: (d: NaturalEvent) => d.title.startsWith('🔴') ? 20000 : d.title.startsWith('🟠') ? 15000 : 8000,
        getFillColor: (d: NaturalEvent) => {
          if (d.title.startsWith('🔴')) return [255, 0, 0, 220] as [number, number, number, number];
          if (d.title.startsWith('🟠')) return [255, 140, 0, 200] as [number, number, number, number];
          return [255, 150, 50, 180] as [number, number, number, number];
        },
        radiusMinPixels: 5,
        radiusMaxPixels: 18,
        pickable: true,
      }));
    }

    if (cyclones.length === 0) return layers;

    // Cone polygons (render first, underneath tracks)
    const coneData: { polygon: number[][]; stormName: string; _event: NaturalEvent }[] = [];
    for (const e of cyclones) {
      if (!e.conePolygon?.length) continue;
      for (const ring of e.conePolygon) {
        coneData.push({ polygon: ring, stormName: e.stormName || e.title, _event: e });
      }
    }
    if (coneData.length > 0) {
      layers.push(new PolygonLayer({
        id: 'storm-cone-layer',
        data: coneData,
        getPolygon: (d: { polygon: number[][] }) => d.polygon,
        getFillColor: [255, 255, 255, 30],
        getLineColor: [255, 255, 255, 80],
        lineWidthMinPixels: 1,
        pickable: true,
      }));
    }

    const windRadiiData: { polygon: number[][]; thresholdKt: number; stormName: string; _event: NaturalEvent }[] = [];
    for (const e of cyclones) {
      for (const band of e.windRadii || []) {
        if (band.geometryKind && band.geometryKind !== 'forecast-wind-radii') continue;
        for (const polygon of band.polygons || []) {
          const ring = polygon[0];
          if (ring?.length) {
            windRadiiData.push({
              polygon: ring,
              thresholdKt: band.thresholdKt || 0,
              stormName: e.stormName || e.title,
              _event: e,
            });
          }
        }
      }
    }
    if (windRadiiData.length > 0) {
      layers.push(new PolygonLayer({
        id: 'storm-imd-wind-radii-layer',
        data: windRadiiData,
        getPolygon: (d: { polygon: number[][] }) => d.polygon,
        getFillColor: (d: { thresholdKt: number }) => {
          if (d.thresholdKt >= 64) return [180, 0, 0, 40] as [number, number, number, number];
          if (d.thresholdKt >= 50) return [220, 80, 0, 36] as [number, number, number, number];
          if (d.thresholdKt >= 34) return [220, 160, 0, 32] as [number, number, number, number];
          return [200, 200, 0, 28] as [number, number, number, number];
        },
        getLineColor: [255, 180, 0, 120],
        lineWidthMinPixels: 1,
        pickable: true,
      }));
    }

    // Past track segments (per-segment wind coloring)
    const pastSegments: { path: [number, number][]; windKt: number; stormName: string; _event: NaturalEvent }[] = [];
    for (const e of cyclones) {
      if (!e.pastTrack?.length) continue;
      for (let i = 0; i < e.pastTrack.length - 1; i++) {
        const a = e.pastTrack[i]!;
        const b = e.pastTrack[i + 1]!;
        pastSegments.push({
          path: [[a.lon, a.lat] as [number, number], [b.lon, b.lat] as [number, number]],
          windKt: b.windKt ?? a.windKt ?? 0,
          stormName: e.stormName || e.title,
          _event: e,
        });
      }
    }
    if (pastSegments.length > 0) {
      layers.push(new PathLayer({
        id: 'storm-past-track-layer',
        data: pastSegments,
        getPath: (d: { path: [number, number][] }) => d.path,
        getColor: (d: { windKt: number }) => getWindColor(d.windKt),
        getWidth: 3,
        widthUnits: 'pixels' as const,
        pickable: true,
      }));
    }

    // Forecast track
    const forecastPaths: { path: [number, number][]; stormName: string; _event: NaturalEvent }[] = [];
    for (const e of cyclones) {
      if (!e.forecastTrack?.length) continue;
      forecastPaths.push({
        path: [[e.lon, e.lat] as [number, number], ...e.forecastTrack.map(p => [p.lon, p.lat] as [number, number])],
        stormName: e.stormName || e.title,
        _event: e,
      });
    }
    if (forecastPaths.length > 0) {
      layers.push(new PathLayer({
        id: 'storm-forecast-track-layer',
        data: forecastPaths,
        getPath: (d: { path: [number, number][] }) => d.path,
        getColor: [255, 100, 100, 200],
        getWidth: 2,
        widthUnits: 'pixels' as const,
        pickable: true,
      }));
    }

    // Storm center markers (on top)
    layers.push(new ScatterplotLayer({
      id: 'storm-centers-layer',
      data: cyclones,
      getPosition: (d: NaturalEvent) => [d.lon, d.lat],
      getRadius: 15000,
      getFillColor: (d: NaturalEvent) => getWindColor(d.windKt ?? 0),
      getLineColor: [255, 255, 255, 200],
      lineWidthMinPixels: 2,
      stroked: true,
      radiusMinPixels: 6,
      radiusMaxPixels: 20,
      pickable: true,
    }));

    return layers;
  }

  private createFiresLayer(items: typeof this.firmsFireData): ScatterplotLayer {
    return new ScatterplotLayer({
      id: 'fires-layer',
      data: items,
      getPosition: (d: (typeof this.firmsFireData)[0]) => [d.lon, d.lat],
      getRadius: (d: (typeof this.firmsFireData)[0]) => Math.min(d.frp * 200, 30000) || 5000,
      getFillColor: (d: (typeof this.firmsFireData)[0]) => {
        if (d.brightness > 400) return [255, 30, 0, 220] as [number, number, number, number];
        if (d.brightness > 350) return [255, 140, 0, 200] as [number, number, number, number];
        return [255, 220, 50, 180] as [number, number, number, number];
      },
      radiusMinPixels: 3,
      radiusMaxPixels: 12,
      pickable: true,
    });
  }

  private createIranEventsLayer(items: IranEvent[]): ScatterplotLayer {
    return new ScatterplotLayer({
      id: 'iran-events-layer',
      data: items,
      getPosition: (d: IranEvent) => [d.longitude, d.latitude],
      getRadius: (d: IranEvent) => getIranEventRadius(d.severity),
      getFillColor: (d: IranEvent) => getIranEventColor(d),
      radiusMinPixels: 4,
      radiusMaxPixels: 16,
      pickable: true,
    });
  }

  private createWeatherLayer(alerts: WeatherAlert[]): ScatterplotLayer {
    // Filter weather alerts that have centroid coordinates
    const alertsWithCoords = alerts.filter(a => a.centroid && a.centroid.length === 2);

    return new ScatterplotLayer({
      id: 'weather-layer',
      data: alertsWithCoords,
      getPosition: (d) => d.centroid as [number, number], // centroid is [lon, lat]
      getRadius: 25000,
      getFillColor: (d) => {
        if (d.severity === 'Extreme') return [255, 0, 0, 200] as [number, number, number, number];
        if (d.severity === 'Severe') return [255, 100, 0, 180] as [number, number, number, number];
        if (d.severity === 'Moderate') return [255, 170, 0, 160] as [number, number, number, number];
        return COLORS.weather;
      },
      radiusMinPixels: 8,
      radiusMaxPixels: 20,
      pickable: true,
    });
  }

  private createOutagesLayer(outages: InternetOutage[]): ScatterplotLayer {
    return new ScatterplotLayer({
      id: 'outages-layer',
      data: outages,
      getPosition: (d) => [d.lon, d.lat],
      getRadius: 20000,
      getFillColor: COLORS.outage,
      radiusMinPixels: 6,
      radiusMaxPixels: 18,
      pickable: true,
    });
  }

  private createTrafficAnomaliesLayer(anomalies: ProtoTrafficAnomaly[]): ScatterplotLayer {
    return new ScatterplotLayer({
      id: 'traffic-anomalies-layer',
      data: anomalies.filter(a => a.latitude !== 0 || a.longitude !== 0),
      getPosition: (d) => [d.longitude, d.latitude],
      getRadius: 30000,
      getFillColor: COLORS.trafficAnomaly,
      radiusMinPixels: 5,
      radiusMaxPixels: 14,
      pickable: true,
    });
  }

  private createDdosLocationsLayer(hits: DdosLocationHit[]): ScatterplotLayer {
    return new ScatterplotLayer({
      id: 'ddos-locations-layer',
      data: hits.filter(h => h.latitude !== 0 || h.longitude !== 0),
      getPosition: (d) => [d.longitude, d.latitude],
      getRadius: (d) => 20000 + (d.percentage || 0) * 800,
      getFillColor: COLORS.ddosHit,
      radiusMinPixels: 5,
      radiusMaxPixels: 16,
      pickable: true,
    });
  }

  private createCyberThreatsLayer(threats: CyberThreat[]): ScatterplotLayer<CyberThreat> {
    return new ScatterplotLayer<CyberThreat>({
      id: 'cyber-threats-layer',
      data: threats,
      getPosition: (d) => [d.lon, d.lat],
      getRadius: (d) => {
        switch (d.severity) {
          case 'critical': return 22000;
          case 'high': return 17000;
          case 'medium': return 13000;
          default: return 9000;
        }
      },
      getFillColor: (d) => {
        switch (d.severity) {
          case 'critical': return [255, 61, 0, 225] as [number, number, number, number];
          case 'high': return [255, 102, 0, 205] as [number, number, number, number];
          case 'medium': return [255, 176, 0, 185] as [number, number, number, number];
          default: return [255, 235, 59, 170] as [number, number, number, number];
        }
      },
      radiusMinPixels: 6,
      radiusMaxPixels: 18,
      pickable: true,
      stroked: true,
      getLineColor: [255, 255, 255, 160] as [number, number, number, number],
      lineWidthMinPixels: 1,
    });
  }

  private createDiseaseOutbreaksLayer(items: DiseaseOutbreakItem[]): ScatterplotLayer<{ lon: number; lat: number; item: DiseaseOutbreakItem }> {
    type Point = { lon: number; lat: number; item: DiseaseOutbreakItem };
    const points: Point[] = [];
    for (const item of items) {
      if (Number.isFinite(item.lat) && item.lat !== 0 && Number.isFinite(item.lng) && item.lng !== 0) {
        points.push({ lon: item.lng, lat: item.lat, item });
      } else {
        const centroid = getCountryCentroid(item.countryCode ?? '');
        if (centroid) points.push({ lon: centroid.lon, lat: centroid.lat, item });
      }
    }
    return new ScatterplotLayer<Point>({
      id: 'disease-outbreaks-layer',
      data: points,
      getPosition: (d) => [d.lon, d.lat],
      getRadius: (d) => d.item.alertLevel === 'alert' ? 180000 : d.item.alertLevel === 'warning' ? 130000 : 90000,
      getFillColor: (d) => (
        d.item.alertLevel === 'alert'
          ? [231, 76, 60, 200]
          : d.item.alertLevel === 'warning'
            ? [230, 126, 34, 190]
            : [241, 196, 15, 170]
      ) as [number, number, number, number],
      getLineColor: [255, 255, 255, 120],
      stroked: true,
      lineWidthMinPixels: 1,
      radiusMinPixels: 5,
      radiusMaxPixels: 22,
      pickable: true,
    });
  }

  private createAisDensityLayer(): ScatterplotLayer {
    return new ScatterplotLayer({
      id: 'ais-density-layer',
      data: this.aisDensity,
      getPosition: (d) => [d.lon, d.lat],
      getRadius: (d) => 4000 + d.intensity * 8000,
      getFillColor: (d) => {
        const intensity = Math.min(Math.max(d.intensity, 0.15), 1);
        const isCongested = (d.deltaPct || 0) >= 15;
        const alpha = Math.round(40 + intensity * 160);
        // Orange for congested areas, cyan for normal traffic
        if (isCongested) {
          return [255, 183, 3, alpha] as [number, number, number, number]; // #ffb703
        }
        return [0, 209, 255, alpha] as [number, number, number, number]; // #00d1ff
      },
      radiusMinPixels: 4,
      radiusMaxPixels: 12,
      pickable: true,
    });
  }

  private createLiveTankersLayer(): ScatterplotLayer {
    return new ScatterplotLayer({
      id: 'live-tankers-layer',
      data: this.liveTankers,
      getPosition: (d) => [d.lon, d.lat],
      // Radius scales loosely with deadweight class: VLCC > Aframax > Handysize.
      // AIS ship type 80-89 covers all tanker subtypes; we have no DWT field
      // in the AIS message itself, so this is a constant fallback. Future
      // enhancement: enrich via a vessel-registry lookup.
      getRadius: 2500,
      getFillColor: (d) => {
        // Anchored (speed < 0.5 kn) — orange, signals waiting / loading /
        // potential congestion. Underway (speed >= 0.5 kn) — cyan, normal
        // transit. Unknown / missing speed — gray.
        if (!Number.isFinite(d.speed)) return [127, 140, 141, 200] as [number, number, number, number];
        if (d.speed < 0.5) return [255, 183, 3, 220] as [number, number, number, number]; // amber
        return [0, 209, 255, 220] as [number, number, number, number]; // cyan
      },
      radiusMinPixels: 3,
      radiusMaxPixels: 8,
      pickable: true,
    });
  }

  /**
   * Idempotent: ensures the 60s tanker-refresh loop is running. Called
   * each time the layer is observed enabled in the layers update. First
   * call kicks an immediate load; subsequent calls no-op. Pairs with
   * stopLiveTankersLoop() in destroy() and on layer-disable.
   */
  private ensureLiveTankersLoop(): void {
    if (this.liveTankersTimer !== null) return; // already running
    void this.loadLiveTankers();
    this.liveTankersTimer = setInterval(() => {
      void this.loadLiveTankers();
    }, 60_000);
  }

  /**
   * Stop the refresh loop and abort any in-flight fetch. Called when the
   * layer is toggled off (and from destroy()) to keep the relay traffic
   * scoped to active viewers.
   */
  private stopLiveTankersLoop(): void {
    if (this.liveTankersTimer !== null) {
      clearInterval(this.liveTankersTimer);
      this.liveTankersTimer = null;
    }
    if (this.liveTankersAbort) {
      this.liveTankersAbort.abort();
      this.liveTankersAbort = null;
    }
  }

  /**
   * Tanker loader — called externally (or on a 60s tick) to refresh
   * `this.liveTankers`. Imports lazily so the service module isn't pulled
   * into the bundle for variants where the layer is disabled.
   */
  public async loadLiveTankers(): Promise<void> {
    // Cancel any in-flight tick before starting another. Per skill
    // closure-scoped-state-teardown-order: don't null out the abort
    // controller before calling abort.
    if (this.liveTankersAbort) {
      this.liveTankersAbort.abort();
    }
    const controller = new AbortController();
    this.liveTankersAbort = controller;
    try {
      const { fetchLiveTankers } = await import('@/services/live-tankers');
      // Thread the signal so the in-flight RPC actually cancels when a
      // newer tick starts (or the layer toggles off). Without this, a
      // slow older refresh can race-write stale data after a newer one
      // already populated this.liveTankers.
      const zones = await fetchLiveTankers(undefined, { signal: controller.signal });
      // Drop the result if this controller was aborted mid-flight or if
      // a newer load has already replaced us. Without this guard, an
      // older fetch that completed despite signal.aborted (e.g. the
      // service returned cached data without checking the signal) would
      // overwrite the newer one's data.
      if (controller.signal.aborted || this.liveTankersAbort !== controller) {
        return;
      }
      const flat = zones.flatMap((z) => z.tankers).map((t) => ({
        mmsi: t.mmsi,
        lat: t.lat,
        lon: t.lon,
        speed: t.speed,
        shipType: t.shipType,
        name: t.name,
      }));
      this.liveTankers = flat;
      this.updateLayers();
    } catch {
      // Graceful: leave existing tankers in place; layer will continue
      // rendering last-known data until the next successful tick.
    }
  }

  private createGpsJammingLayer(): PolygonLayer<GpsJamHexWithPolygon> {
    return new PolygonLayer<GpsJamHexWithPolygon>({
      id: 'gps-jamming-layer',
      data: this.gpsJammingHexes,
      getPolygon: (d: GpsJamHexWithPolygon) => d.polygon,
      getFillColor: (d: GpsJamHexWithPolygon) => {
        if (d.level === 'high') return [255, 80, 80, 180] as [number, number, number, number];
        return [255, 180, 50, 140] as [number, number, number, number];
      },
      extruded: false,
      filled: true,
      stroked: true,
      getLineColor: [255, 255, 255, 80] as [number, number, number, number],
      getLineWidth: 1,
      lineWidthMinPixels: 1,
      pickable: true,
    });
  }

  private createAisDisruptionsLayer(): ScatterplotLayer {
    // AIS spoofing/jamming events
    return new ScatterplotLayer({
      id: 'ais-disruptions-layer',
      data: this.aisDisruptions,
      getPosition: (d) => [d.lon, d.lat],
      getRadius: 12000,
      getFillColor: (d) => {
        // Color by severity/type
        if (d.severity === 'high' || d.type === 'spoofing') {
          return [255, 50, 50, 220] as [number, number, number, number]; // Red
        }
        if (d.severity === 'medium') {
          return [255, 150, 0, 200] as [number, number, number, number]; // Orange
        }
        return [255, 200, 100, 180] as [number, number, number, number]; // Yellow
      },
      radiusMinPixels: 6,
      radiusMaxPixels: 14,
      pickable: true,
      stroked: true,
      getLineColor: [255, 255, 255, 150] as [number, number, number, number],
      lineWidthMinPixels: 1,
    });
  }

  private createMilitaryVesselsLayer(vessels: MilitaryVessel[]): ScatterplotLayer {
    return new ScatterplotLayer({
      id: 'military-vessels-layer',
      data: vessels,
      getPosition: (d) => [d.lon, d.lat],
      getRadius: 6000,
      getFillColor: (d) => {
        if (d.usniSource) return [255, 160, 60, 160] as [number, number, number, number]; // Orange, lower alpha for USNI-only
        return COLORS.vesselMilitary;
      },
      radiusMinPixels: 4,
      radiusMaxPixels: 10,
      pickable: true,
      stroked: true,
      getLineColor: (d) => {
        if (d.usniSource) return [255, 180, 80, 200] as [number, number, number, number]; // Orange outline
        return [0, 0, 0, 0] as [number, number, number, number]; // No outline for AIS
      },
      lineWidthMinPixels: 2,
    });
  }

  private createMilitaryVesselClustersLayer(clusters: MilitaryVesselCluster[]): ScatterplotLayer {
    return new ScatterplotLayer({
      id: 'military-vessel-clusters-layer',
      data: clusters,
      getPosition: (d) => [d.lon, d.lat],
      getRadius: (d) => 15000 + (d.vesselCount || 1) * 3000,
      getFillColor: (d) => {
        // Vessel types: 'exercise' | 'deployment' | 'transit' | 'unknown'
        const activity = d.activityType || 'unknown';
        if (activity === 'exercise' || activity === 'deployment') return [255, 100, 100, 150] as [number, number, number, number];
        if (activity === 'transit') return [255, 180, 100, 135] as [number, number, number, number];
        return [200, 150, 150, 120] as [number, number, number, number];
      },
      radiusMinPixels: 8,
      radiusMaxPixels: 25,
      pickable: true,
    });
  }

  private createMilitaryFlightsLayer(flights: MilitaryFlight[]): ScatterplotLayer {
    return new ScatterplotLayer({
      id: 'military-flights-layer',
      data: flights,
      getPosition: (d) => [d.lon, d.lat],
      getRadius: 8000,
      getFillColor: (d) => {
        if (d.onGround) return [120, 120, 120, 160] as [number, number, number, number];
        const [r, g, b] = altitudeToColor(d.altitude);
        return [r, g, b, 220] as [number, number, number, number];
      },
      radiusMinPixels: 4,
      radiusMaxPixels: 12,
      pickable: true,
    });
  }

  private createMilitaryFlightTrailsLayer(flights: MilitaryFlight[]): PathLayer {
    const trailed = flights.filter(f => this.activeFlightTrails.has(f.hexCode.toLowerCase()) && f.track && f.track.length > 1);
    return new PathLayer({
      id: 'military-flight-trails-layer',
      data: trailed,
      getPath: (d) => d.track!.map(([lat, lon]: [number, number]) => [lon, lat]),
      getColor: (d) => { const [r, g, b] = altitudeToColor(d.altitude); return [r, g, b, 140] as [number, number, number, number]; },
      getWidth: 2,
      widthUnits: 'pixels' as const,
      pickable: false,
    });
  }

  private createMilitaryFlightClustersLayer(clusters: MilitaryFlightCluster[]): ScatterplotLayer {
    return new ScatterplotLayer({
      id: 'military-flight-clusters-layer',
      data: clusters,
      getPosition: (d) => [d.lon, d.lat],
      getRadius: (d) => 15000 + (d.flightCount || 1) * 3000,
      getFillColor: (d) => {
        const activity = d.activityType || 'unknown';
        if (activity === 'exercise' || activity === 'patrol') return [100, 150, 255, 150] as [number, number, number, number];
        if (activity === 'transport') return [255, 200, 100, 135] as [number, number, number, number];
        return [150, 150, 200, 120] as [number, number, number, number];
      },
      radiusMinPixels: 8,
      radiusMaxPixels: 25,
      pickable: true,
    });
  }

  private createWaterwaysLayer(): ScatterplotLayer {
    return new ScatterplotLayer({
      id: 'waterways-layer',
      data: STRATEGIC_WATERWAYS,
      getPosition: (d) => [d.lon, d.lat],
      getRadius: 10000,
      getFillColor: [100, 150, 255, 180] as [number, number, number, number],
      radiusMinPixels: 5,
      radiusMaxPixels: 12,
      pickable: true,
    });
  }

  private createEconomicCentersLayer(): ScatterplotLayer {
    return new ScatterplotLayer({
      id: 'economic-centers-layer',
      data: ECONOMIC_CENTERS,
      getPosition: (d) => [d.lon, d.lat],
      getRadius: 8000,
      getFillColor: [255, 215, 0, 180] as [number, number, number, number],
      radiusMinPixels: 4,
      radiusMaxPixels: 10,
      pickable: true,
    });
  }

  private createStockExchangesLayer(): ScatterplotLayer {
    return new ScatterplotLayer({
      id: 'stock-exchanges-layer',
      data: STOCK_EXCHANGES,
      getPosition: (d) => [d.lon, d.lat],
      getRadius: (d) => d.tier === 'mega' ? 18000 : d.tier === 'major' ? 14000 : 11000,
      getFillColor: (d) => {
        if (d.tier === 'mega') return [255, 215, 80, 220] as [number, number, number, number];
        if (d.tier === 'major') return COLORS.stockExchange;
        return [140, 210, 255, 190] as [number, number, number, number];
      },
      radiusMinPixels: 5,
      radiusMaxPixels: 14,
      pickable: true,
    });
  }

  private createFinancialCentersLayer(): ScatterplotLayer {
    return new ScatterplotLayer({
      id: 'financial-centers-layer',
      data: FINANCIAL_CENTERS,
      getPosition: (d) => [d.lon, d.lat],
      getRadius: (d) => d.type === 'global' ? 17000 : d.type === 'regional' ? 13000 : 10000,
      getFillColor: (d) => {
        if (d.type === 'global') return COLORS.financialCenter;
        if (d.type === 'regional') return [0, 190, 130, 185] as [number, number, number, number];
        return [0, 150, 110, 165] as [number, number, number, number];
      },
      radiusMinPixels: 4,
      radiusMaxPixels: 12,
      pickable: true,
    });
  }

  private createCentralBanksLayer(): ScatterplotLayer {
    return new ScatterplotLayer({
      id: 'central-banks-layer',
      data: CENTRAL_BANKS,
      getPosition: (d) => [d.lon, d.lat],
      getRadius: (d) => d.type === 'major' ? 15000 : d.type === 'supranational' ? 17000 : 12000,
      getFillColor: (d) => {
        if (d.type === 'major') return COLORS.centralBank;
        if (d.type === 'supranational') return [255, 235, 140, 220] as [number, number, number, number];
        return [235, 180, 80, 185] as [number, number, number, number];
      },
      radiusMinPixels: 4,
      radiusMaxPixels: 12,
      pickable: true,
    });
  }

  private createCommodityHubsLayer(): ScatterplotLayer {
    return new ScatterplotLayer({
      id: 'commodity-hubs-layer',
      data: COMMODITY_HUBS,
      getPosition: (d) => [d.lon, d.lat],
      getRadius: (d) => d.type === 'exchange' ? 14000 : d.type === 'port' ? 12000 : 10000,
      getFillColor: (d) => {
        if (d.type === 'exchange') return COLORS.commodityHub;
        if (d.type === 'port') return [80, 170, 255, 190] as [number, number, number, number];
        return [255, 110, 80, 185] as [number, number, number, number];
      },
      radiusMinPixels: 4,
      radiusMaxPixels: 11,
      pickable: true,
    });
  }

  private async loadAptGroups(): Promise<void> {
    const { APT_GROUPS } = await import('@/config/apt-groups');
    this.aptGroups = APT_GROUPS;
    this.aptGroupsLoaded = true;
    this.render();
  }

  private createAPTGroupsLayer(): ScatterplotLayer {
    // APT Groups - cyber threat actor markers (geopolitical variant only)
    // Made subtle to avoid visual clutter - small orange dots
    return new ScatterplotLayer({
      id: 'apt-groups-layer',
      data: this.aptGroups,
      getPosition: (d) => [d.lon, d.lat],
      getRadius: 6000,
      getFillColor: [255, 140, 0, 140] as [number, number, number, number],
      radiusMinPixels: 4,
      radiusMaxPixels: 8,
      pickable: true,
      stroked: false,
    });
  }

  private createMineralsLayer(): ScatterplotLayer {
    // Critical minerals projects
    return new ScatterplotLayer({
      id: 'minerals-layer',
      data: CRITICAL_MINERALS,
      getPosition: (d) => [d.lon, d.lat],
      getRadius: 8000,
      getFillColor: (d) => {
        // Color by mineral type
        switch (d.mineral) {
          case 'Lithium': return [0, 200, 255, 200] as [number, number, number, number]; // Cyan
          case 'Cobalt': return [100, 100, 255, 200] as [number, number, number, number]; // Blue
          case 'Rare Earths': return [255, 100, 200, 200] as [number, number, number, number]; // Pink
          case 'Nickel': return [100, 255, 100, 200] as [number, number, number, number]; // Green
          default: return [200, 200, 200, 200] as [number, number, number, number]; // Gray
        }
      },
      radiusMinPixels: 5,
      radiusMaxPixels: 12,
      pickable: true,
    });
  }

  // Commodity variant layers
  private createMiningSitesLayer(): ScatterplotLayer {
    return new ScatterplotLayer({
      id: 'mining-sites-layer',
      data: MINING_SITES,
      getPosition: (d) => [d.lon, d.lat],
      getRadius: (d) => d.status === 'producing' ? 10000 : d.status === 'development' ? 8000 : 6000,
      getFillColor: (d) => getMineralColor(d.mineral),
      radiusMinPixels: 5,
      radiusMaxPixels: 14,
      pickable: true,
      stroked: true,
      getLineColor: [255, 255, 255, 60] as [number, number, number, number],
      lineWidthMinPixels: 1,
    });
  }

  private createProcessingPlantsLayer(): ScatterplotLayer {
    return new ScatterplotLayer({
      id: 'processing-plants-layer',
      data: PROCESSING_PLANTS,
      getPosition: (d) => [d.lon, d.lat],
      getRadius: 8000,
      getFillColor: (d) => {
        switch (d.type) {
          case 'smelter':    return [255, 80, 30, 210] as [number, number, number, number];
          case 'refinery':   return [255, 160, 50, 200] as [number, number, number, number];
          case 'separation': return [160, 100, 255, 200] as [number, number, number, number];
          case 'processing': return [100, 200, 150, 200] as [number, number, number, number];
          default:           return [200, 150, 100, 200] as [number, number, number, number];
        }
      },
      radiusMinPixels: 5,
      radiusMaxPixels: 12,
      pickable: true,
      stroked: true,
      getLineColor: [255, 255, 255, 80] as [number, number, number, number],
      lineWidthMinPixels: 1,
    });
  }

  private createCommodityPortsLayer(): ScatterplotLayer {
    return new ScatterplotLayer({
      id: 'commodity-ports-layer',
      data: COMMODITY_GEO_PORTS,
      getPosition: (d) => [d.lon, d.lat],
      getRadius: 12000,
      getFillColor: (d) => getMineralColor(d.commodities[0]),
      radiusMinPixels: 6,
      radiusMaxPixels: 14,
      pickable: true,
      stroked: true,
      getLineColor: [255, 255, 255, 100] as [number, number, number, number],
      lineWidthMinPixels: 1.5,
    });
  }

  // Tech variant layers



  private createProtestClusterLayers(): Layer[] {
    this.updateClusterData();
    const layers: Layer[] = [];

    layers.push(new ScatterplotLayer<MapProtestCluster>({
      id: 'protest-clusters-layer',
      data: this.protestClusters,
      getPosition: d => [d.lon, d.lat],
      getRadius: d => 15000 + d.count * 2000,
      radiusMinPixels: 6,
      radiusMaxPixels: 22,
      getFillColor: d => {
        if (d.hasRiot) return [220, 40, 40, 150] as [number, number, number, number];
        if (d.maxSeverity === 'high') return [255, 80, 60, 135] as [number, number, number, number];
        if (d.maxSeverity === 'medium') return [255, 160, 40, 120] as [number, number, number, number];
        return [255, 220, 80, 105] as [number, number, number, number];
      },
      pickable: true,
      updateTriggers: { getRadius: this.lastSCZoom, getFillColor: this.lastSCZoom },
    }));

    const multiClusters = this.protestClusters.filter(c => c.count > 1);
    if (multiClusters.length > 0) {
      layers.push(new TextLayer<MapProtestCluster>({
        id: 'protest-clusters-badge',
        data: multiClusters,
        getText: d => String(d.count),
        getPosition: d => [d.lon, d.lat],
        background: true,
        getBackgroundColor: [0, 0, 0, 180],
        backgroundPadding: [4, 2, 4, 2],
        getColor: [255, 255, 255, 255],
        getSize: 12,
        getPixelOffset: [0, -14],
        pickable: false,
        fontFamily: 'system-ui, sans-serif',
        fontWeight: 700,
      }));
    }

    const pulseClusters = this.protestClusters.filter(c => c.maxSeverity === 'high' || c.hasRiot);
    if (pulseClusters.length > 0) {
      const pulse = 1.0 + 0.8 * (0.5 + 0.5 * Math.sin((this.pulseTime || Date.now()) / 400));
      layers.push(new ScatterplotLayer<MapProtestCluster>({
        id: 'protest-clusters-pulse',
        data: pulseClusters,
        getPosition: d => [d.lon, d.lat],
        getRadius: d => 15000 + d.count * 2000,
        radiusScale: pulse,
        radiusMinPixels: 8,
        radiusMaxPixels: 30,
        stroked: true,
        filled: false,
        getLineColor: d => d.hasRiot ? [220, 40, 40, 120] as [number, number, number, number] : [255, 80, 60, 100] as [number, number, number, number],
        lineWidthMinPixels: 1.5,
        pickable: false,
        updateTriggers: { radiusScale: this.pulseTime },
      }));
    }

    layers.push(this.createEmptyGhost('protest-clusters-layer'));
    return layers;
  }



  private createDatacenterClusterLayers(): Layer[] {
    this.updateClusterData();
    const layers: Layer[] = [];

    layers.push(new ScatterplotLayer<MapDatacenterCluster>({
      id: 'datacenter-clusters-layer',
      data: this.datacenterClusters,
      getPosition: d => [d.lon, d.lat],
      getRadius: d => 15000 + d.count * 2000,
      radiusMinPixels: 6,
      radiusMaxPixels: 20,
      getFillColor: d => {
        if (d.majorityExisting) return [160, 80, 255, 135] as [number, number, number, number];
        return [80, 160, 255, 135] as [number, number, number, number];
      },
      pickable: true,
      updateTriggers: { getRadius: this.lastSCZoom },
    }));

    const multiClusters = this.datacenterClusters.filter(c => c.count > 1);
    if (multiClusters.length > 0) {
      layers.push(new TextLayer<MapDatacenterCluster>({
        id: 'datacenter-clusters-badge',
        data: multiClusters,
        getText: d => String(d.count),
        getPosition: d => [d.lon, d.lat],
        background: true,
        getBackgroundColor: [0, 0, 0, 180],
        backgroundPadding: [4, 2, 4, 2],
        getColor: [255, 255, 255, 255],
        getSize: 12,
        getPixelOffset: [0, -14],
        pickable: false,
        fontFamily: 'system-ui, sans-serif',
        fontWeight: 700,
      }));
    }

    layers.push(this.createEmptyGhost('datacenter-clusters-layer'));
    return layers;
  }

  private createHotspotsLayers(): Layer[] {
    const zoom = this.maplibreMap?.getZoom() || 2;
    const zoomScale = Math.min(1, (zoom - 1) / 3);
    const maxPx = 6 + Math.round(14 * zoomScale);
    const baseOpacity = zoom < 2.5 ? 0.5 : zoom < 4 ? 0.7 : 1.0;
    const layers: Layer[] = [];

    layers.push(new ScatterplotLayer({
      id: 'hotspots-layer',
      data: this.hotspots,
      getPosition: (d) => [d.lon, d.lat],
      getRadius: (d) => {
        const score = d.escalationScore || 1;
        return 10000 + score * 5000;
      },
      getFillColor: (d) => {
        const score = d.escalationScore || 1;
        const a = Math.round((score >= 4 ? 200 : score >= 2 ? 200 : 180) * baseOpacity);
        if (score >= 4) return [255, 68, 68, a] as [number, number, number, number];
        if (score >= 2) return [255, 165, 0, a] as [number, number, number, number];
        return [255, 255, 0, a] as [number, number, number, number];
      },
      radiusMinPixels: 4,
      radiusMaxPixels: maxPx,
      pickable: true,
      stroked: true,
      getLineColor: (d) =>
        d.hasBreaking ? [255, 255, 255, 255] as [number, number, number, number] : [0, 0, 0, 0] as [number, number, number, number],
      lineWidthMinPixels: 2,
    }));

    const highHotspots = this.hotspots.filter(h => h.level === 'high' || h.hasBreaking);
    if (highHotspots.length > 0) {
      const pulse = 1.0 + 0.8 * (0.5 + 0.5 * Math.sin((this.pulseTime || Date.now()) / 400));
      layers.push(new ScatterplotLayer({
        id: 'hotspots-pulse',
        data: highHotspots,
        getPosition: (d) => [d.lon, d.lat],
        getRadius: (d) => {
          const score = d.escalationScore || 1;
          return 10000 + score * 5000;
        },
        radiusScale: pulse,
        radiusMinPixels: 6,
        radiusMaxPixels: 30,
        stroked: true,
        filled: false,
        getLineColor: (d) => {
          const a = Math.round(120 * baseOpacity);
          return d.hasBreaking ? [255, 50, 50, a] as [number, number, number, number] : [255, 165, 0, a] as [number, number, number, number];
        },
        lineWidthMinPixels: 1.5,
        pickable: false,
        updateTriggers: { radiusScale: this.pulseTime },
      }));

    }

    layers.push(this.createEmptyGhost('hotspots-layer'));
    return layers;
  }

  private createGulfInvestmentsLayer(): ScatterplotLayer {
    return new ScatterplotLayer<GulfInvestment>({
      id: 'gulf-investments-layer',
      data: GULF_INVESTMENTS,
      getPosition: (d: GulfInvestment) => [d.lon, d.lat],
      getRadius: (d: GulfInvestment) => {
        if (!d.investmentUSD) return 20000;
        if (d.investmentUSD >= 50000) return 70000;
        if (d.investmentUSD >= 10000) return 55000;
        if (d.investmentUSD >= 1000) return 40000;
        return 25000;
      },
      getFillColor: (d: GulfInvestment) =>
        d.investingCountry === 'SA' ? COLORS.gulfInvestmentSA : COLORS.gulfInvestmentUAE,
      getLineColor: [255, 255, 255, 80] as [number, number, number, number],
      lineWidthMinPixels: 1,
      radiusMinPixels: 5,
      radiusMaxPixels: 28,
      pickable: true,
    });
  }

  private pulseTime = 0;

  private canPulse(now = Date.now()): boolean {
    return now - this.startupTime > 60_000;
  }

  private hasRecentRiot(now = Date.now(), windowMs = 2 * 60 * 60 * 1000): boolean {
    const hasRecentClusterRiot = this.protestClusters.some(c =>
      c.hasRiot && c.latestRiotEventTimeMs != null && (now - c.latestRiotEventTimeMs) < windowMs
    );
    if (hasRecentClusterRiot) return true;

    // Fallback to raw protests because syncPulseAnimation can run before cluster data refreshes.
    return this.protests.some((p) => {
      if (p.eventType !== 'riot' || p.sourceType === 'gdelt') return false;
      const ts = p.time.getTime();
      return Number.isFinite(ts) && (now - ts) < windowMs;
    });
  }

  private needsPulseAnimation(now = Date.now()): boolean {
    return this.hasRecentNews(now)
      || this.hasRecentRiot(now)
      || this.hotspots.some(h => h.hasBreaking);
  }

  private syncPulseAnimation(now = Date.now()): void {
    if (this.renderPaused) {
      if (this.newsPulseIntervalId !== null) this.stopPulseAnimation();
      return;
    }
    const shouldPulse = this.canPulse(now) && this.needsPulseAnimation(now);
    if (shouldPulse && this.newsPulseIntervalId === null) {
      this.startPulseAnimation();
    } else if (!shouldPulse && this.newsPulseIntervalId !== null) {
      this.stopPulseAnimation();
    }
  }

  private startPulseAnimation(): void {
    if (this.newsPulseIntervalId !== null) return;
    const PULSE_UPDATE_INTERVAL_MS = 500;

    this.newsPulseIntervalId = setInterval(() => {
      const now = Date.now();
      if (!this.needsPulseAnimation(now)) {
        this.pulseTime = now;
        this.stopPulseAnimation();
        this.rafUpdateLayers();
        return;
      }
      this.pulseTime = now;
      // Steady-state pulse rebuild: skip when input is queued (#5042 U2). The
      // terminal settle branch above is never guarded — it must commit the
      // static end state. pulseTime still advances so no visual state is lost.
      if (shouldRunInputSensitiveMapWork(isInputPending)) this.rafUpdateLayers();
    }, PULSE_UPDATE_INTERVAL_MS);
  }

  private stopPulseAnimation(): void {
    if (this.newsPulseIntervalId !== null) {
      clearInterval(this.newsPulseIntervalId);
      this.newsPulseIntervalId = null;
    }
  }

  private createNewsLocationsLayer(): ScatterplotLayer[] {
    const zoom = this.maplibreMap?.getZoom() || 2;
    const alphaScale = zoom < 2.5 ? 0.4 : zoom < 4 ? 0.7 : 1.0;
    const filteredNewsLocations = this.filterByTime(this.newsLocations, (location) => location.timestamp);
    const THREAT_RGB: Record<string, [number, number, number]> = {
      critical: [239, 68, 68],
      high: [249, 115, 22],
      medium: [234, 179, 8],
      low: [34, 197, 94],
      info: [59, 130, 246],
    };
    const THREAT_ALPHA: Record<string, number> = {
      critical: 220,
      high: 190,
      medium: 160,
      low: 120,
      info: 80,
    };

    const now = this.pulseTime || Date.now();
    const PULSE_DURATION = 30_000;

    const layers: ScatterplotLayer[] = [
      new ScatterplotLayer({
        id: 'news-locations-layer',
        data: filteredNewsLocations,
        getPosition: (d) => [d.lon, d.lat],
        getRadius: 18000,
        getFillColor: (d) => {
          const rgb = THREAT_RGB[d.threatLevel] || [59, 130, 246];
          const a = Math.round((THREAT_ALPHA[d.threatLevel] || 120) * alphaScale);
          return [...rgb, a] as [number, number, number, number];
        },
        radiusMinPixels: 3,
        radiusMaxPixels: 12,
        pickable: true,
      }),
    ];

    const recentNews = filteredNewsLocations.filter(d => {
      const firstSeen = this.newsLocationFirstSeen.get(d.title);
      return firstSeen && (now - firstSeen) < PULSE_DURATION;
    });

    if (recentNews.length > 0) {
      const pulse = 1.0 + 1.5 * (0.5 + 0.5 * Math.sin(now / 318));

      layers.push(new ScatterplotLayer({
        id: 'news-pulse-layer',
        data: recentNews,
        getPosition: (d) => [d.lon, d.lat],
        getRadius: 18000,
        radiusScale: pulse,
        radiusMinPixels: 6,
        radiusMaxPixels: 30,
        pickable: false,
        stroked: true,
        filled: false,
        getLineColor: (d) => {
          const rgb = THREAT_RGB[d.threatLevel] || [59, 130, 246];
          const firstSeen = this.newsLocationFirstSeen.get(d.title) || now;
          const age = now - firstSeen;
          const fadeOut = Math.max(0, 1 - age / PULSE_DURATION);
          const a = Math.round(150 * fadeOut * alphaScale);
          return [...rgb, a] as [number, number, number, number];
        },
        lineWidthMinPixels: 1.5,
        updateTriggers: { pulseTime: now },
      }));
    }

    return layers;
  }




  private static readonly CII_LEVEL_HEX: Record<string, string> = {
    critical: '#b91c1c', high: '#dc2626', elevated: '#f59e0b', normal: '#eab308', low: '#22c55e',
  };

  private createCIIChoroplethLayer(): GeoJsonLayer | null {
    if (!this.countriesGeoJsonData || this.ciiScoresMap.size === 0) return null;
    const scores = this.ciiScoresMap;
    const colors = CII_LEVEL_COLORS;
    return new GeoJsonLayer({
      id: 'cii-choropleth-layer',
      data: this.getCulledCountriesGeoJson() ?? this.countriesGeoJsonData,
      filled: true,
      stroked: true,
      getFillColor: (feature: { properties?: Record<string, unknown> }) => {
        const code = feature.properties?.['ISO3166-1-Alpha-2'] as string | undefined;
        const entry = code ? scores.get(code) : undefined;
        return entry ? (colors[entry.level as CiiLevel] ?? [0, 0, 0, 0]) : [0, 0, 0, 0];
      },
      getLineColor: [80, 80, 80, 80] as [number, number, number, number],
      getLineWidth: 1,
      lineWidthMinPixels: 0.5,
      pickable: true,
      updateTriggers: { getFillColor: [this.ciiScoresVersion] },
    });
  }

  /**
   * Country polygons filled by NO2 activity state, with the industrial
   * clusters drawn as outlined boxes on top so a cluster reads against its
   * country rather than vanishing into it.
   */
  private createNo2ActivityLayers(): Layer[] {
    if (!this.no2Activity || !this.countriesGeoJsonData) return [];
    const countries = this.no2CountryRegions;
    const layers: Layer[] = [
      new GeoJsonLayer({
        id: 'no2-activity-countries',
        data: this.getCulledCountriesGeoJson() ?? this.countriesGeoJsonData,
        filled: true,
        stroked: true,
        getFillColor: (feature: { properties?: Record<string, unknown> }) => {
          const code = feature.properties?.['ISO3166-1-Alpha-2'] as string | undefined;
          const region = code ? countries.get(code) : undefined;
          return region ? no2ActivityFill(region.state, region.state === 'pending' || region.state === 'excluded' ? 70 : 110) : [0, 0, 0, 0];
        },
        getLineColor: [80, 80, 80, 80] as [number, number, number, number],
        getLineWidth: 1,
        lineWidthMinPixels: 0.5,
        pickable: true,
        updateTriggers: { getFillColor: [this.no2ActivityVersion] },
      }),
    ];
    if (this.no2ClusterRegions.length > 0) {
      layers.push(new PolygonLayer<No2ActivityRegionView>({
        id: 'no2-activity-clusters',
        data: this.no2ClusterRegions,
        getPolygon: (d) => {
          const [west, south, east, north] = d.bbox;
          return [[west, south], [east, south], [east, north], [west, north], [west, south]];
        },
        getFillColor: (d) => no2ActivityFill(d.state, 150),
        getLineColor: (d) => no2ActivityFill(d.state, 240),
        lineWidthMinPixels: 1.5,
        stroked: true,
        pickable: true,
        updateTriggers: { getFillColor: [this.no2ActivityVersion], getLineColor: [this.no2ActivityVersion] },
      }));
    }
    return layers;
  }

  private createSanctionsChoroplethLayer(): GeoJsonLayer | null {
    if (!this.countriesGeoJsonData) return null;
    return new GeoJsonLayer({
      id: 'sanctions-choropleth-layer',
      data: this.getCulledCountriesGeoJson() ?? this.countriesGeoJsonData,
      filled: true,
      stroked: false,
      getFillColor: (feature: { properties?: Record<string, unknown> }) => {
        const code = feature.properties?.['ISO3166-1-Alpha-2'] as string | undefined;
        const level = code ? SANCTIONED_COUNTRIES_ALPHA2[code] : undefined;
        if (level === 'severe') return [255, 0, 0, 89] as [number, number, number, number];
        if (level === 'high') return [255, 100, 0, 64] as [number, number, number, number];
        if (level === 'moderate') return [255, 200, 0, 51] as [number, number, number, number];
        return [0, 0, 0, 0] as [number, number, number, number];
      },
      pickable: false,
    });
  }

  private createScenarioHeatLayer(): GeoJsonLayer | null {
    if (!this.affectedIso2Set.size || !this.countriesGeoJsonData) return null;
    return new GeoJsonLayer({
      id: 'scenario-heat-layer',
      data: this.getCulledCountriesGeoJson() ?? this.countriesGeoJsonData,
      stroked: false,
      filled: true,
      extruded: false,
      pickable: false,
      getFillColor: (feature: { properties?: Record<string, unknown> }) => {
        const code = feature.properties?.['ISO3166-1-Alpha-2'] as string | undefined;
        return (code && this.affectedIso2Set.has(code) ? [220, 60, 40, 80] : [0, 0, 0, 0]) as [number, number, number, number];
      },
      updateTriggers: { getFillColor: [this.scenarioState?.scenarioId ?? null, this.getSetSignature(this.affectedIso2Set)] },
    });
  }


  private createRenewableInstallationsLayer(): ScatterplotLayer {
    const typeColors: Record<string, [number, number, number, number]> = {
      solar: [255, 200, 50, 200],
      wind: [100, 200, 255, 200],
      hydro: [0, 180, 180, 200],
      geothermal: [255, 150, 80, 200],
    };
    const typeLineColors: Record<string, [number, number, number, number]> = {
      solar: [255, 200, 50, 255],
      wind: [100, 200, 255, 255],
      hydro: [0, 180, 180, 255],
      geothermal: [255, 150, 80, 255],
    };
    return new ScatterplotLayer({
      id: 'renewable-installations-layer',
      data: this.renewableInstallations,
      getPosition: (d: RenewableInstallation) => [d.lon, d.lat],
      getRadius: 30000,
      radiusMinPixels: 5,
      radiusMaxPixels: 18,
      getFillColor: (d: RenewableInstallation) => typeColors[d.type] ?? [200, 200, 200, 200] as [number, number, number, number],
      stroked: true,
      getLineColor: (d: RenewableInstallation) => typeLineColors[d.type] ?? [200, 200, 200, 255] as [number, number, number, number],
      lineWidthMinPixels: 1,
      pickable: true,
    });
  }

  private getCategorizedTooltip(info: PickingInfo): { html: string } | null {
    const tooltip = this.getTooltip(info);
    const category = categoryForDeckLayerId(info.layer?.id || '');
    if (!tooltip || !category) return tooltip;
    // Name the layer as well as the object, so overlapping markers from
    // different layers stay identifiable (#10139).
    const label = `<div class="deckgl-tooltip-category">${categoryGlyphForLayer(category)} ${escapeHtml(resolveLayerLabel(LAYER_REGISTRY[category], t))}</div>`;
    // Replacer function: a `$` in a translated label must not act as a pattern.
    const html = tooltip.html.replace(/^\s*<div class="deckgl-tooltip[^"]*"[^>]*>/, (open) => `${open}${label}`);
    return { html: html === tooltip.html ? `${label}${tooltip.html}` : html };
  }

  private getTooltip(info: PickingInfo): { html: string } | null {
    if (!info.object) return null;

    const rawLayerId = info.layer?.id || '';
    const layerId = rawLayerId.endsWith('-ghost') ? rawLayerId.slice(0, -6) : rawLayerId;
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    const obj = info.object as any;
    const text = (value: unknown): string => escapeHtml(String(value ?? ''));

    const numericLabel = (value: unknown, digits?: number): string => {
      const number = value == null || value === '' ? NaN : Number(value);
      return Number.isFinite(number) ? text(digits == null ? number.toLocaleString() : number.toFixed(digits)) : '—';
    };

    switch (layerId) {
      case 'hotspots-layer':
        return { html: `<div class="deckgl-tooltip"><strong>${text(obj.name)}</strong><br/>${text(obj.subtext)}</div>` };
      case 'earthquakes-layer':
        return { html: `<div class="deckgl-tooltip"><strong>M${numericLabel(obj.magnitude, 1)} ${t('components.deckgl.tooltip.earthquake')}</strong><br/>${text(obj.place)}</div>` };
      case 'military-vessels-layer':
        return { html: renderMilitaryVesselTooltipHtml(obj, t) };
      case 'military-flights-layer':
        return { html: `<div class="deckgl-tooltip"><strong>${text(obj.callsign || obj.registration || t('components.deckgl.tooltip.militaryAircraft'))}</strong><br/>${text(obj.type)}</div>` };
      case 'military-vessel-clusters-layer':
        return { html: `<div class="deckgl-tooltip"><strong>${text(obj.name || t('components.deckgl.tooltip.vesselCluster'))}</strong><br/>${numericLabel(obj.vesselCount)} ${t('components.deckgl.tooltip.vessels')}<br/>${text(obj.activityType)}</div>` };
      case 'military-flight-clusters-layer':
        return { html: `<div class="deckgl-tooltip"><strong>${text(obj.name || t('components.deckgl.tooltip.flightCluster'))}</strong><br/>${numericLabel(obj.flightCount)} ${t('components.deckgl.tooltip.aircraft')}<br/>${text(obj.activityType)}</div>` };
      case 'protests-layer':
        return { html: `<div class="deckgl-tooltip"><strong>${text(obj.title)}</strong><br/>${text(obj.country)}</div>` };
      case 'protest-clusters-layer':
        if (obj.count === 1) {
          const item = obj.items?.[0];
          return { html: `<div class="deckgl-tooltip"><strong>${text(item?.title || t('components.deckgl.tooltip.protest'))}</strong><br/>${text(item?.city || item?.country || '')}</div>` };
        }
        return { html: `<div class="deckgl-tooltip"><strong>${text(t('components.deckgl.tooltip.protestsCount', { count: numericLabel(obj.count) }))}</strong><br/>${text(obj.country)}</div>` };
      case 'datacenter-clusters-layer':
        if (obj.count === 1) {
          const dc = obj.items?.[0];
          return { html: `<div class="deckgl-tooltip"><strong>${text(dc?.name || '')}</strong><br/>${text(dc?.owner || '')}</div>` };
        }
        return { html: `<div class="deckgl-tooltip"><strong>${text(t('components.deckgl.tooltip.dataCentersCount', { count: numericLabel(obj.count) }))}</strong><br/>${text(obj.country)}</div>` };
      case 'bases-layer':
        return { html: `<div class="deckgl-tooltip"><strong>${text(obj.name)}</strong><br/>${text(obj.country)}${obj.kind ? ` · ${text(obj.kind)}` : ''}</div>` };
      case 'bases-cluster-layer':
        return { html: `<div class="deckgl-tooltip"><strong>${numericLabel(obj.count)} bases</strong></div>` };
      case 'nuclear-layer':
        return { html: `<div class="deckgl-tooltip"><strong>${text(obj.name)}</strong><br/>${text(obj.type)}</div>` };
      case 'datacenters-layer':
        return { html: `<div class="deckgl-tooltip"><strong>${text(obj.name)}</strong><br/>${text(obj.owner)}</div>` };
      case 'pipelines-layer': {
        // Energy variant emits objects with {commodityType, badge}; other
        // variants emit the static-config shape {type}. Differentiate by
        // checking for the evidence-derived badge field.
        const hasBadge = typeof obj.badge === 'string';
        const commodity = hasBadge ? String(obj.commodityType || '').toLowerCase() : String(obj.type || '').toLowerCase();
        const commodityLabel = commodity === 'oil'
          ? t('popups.pipeline.types.oil')
          : commodity === 'gas'
            ? t('popups.pipeline.types.gas')
            : commodity === 'products'
              ? t('popups.pipeline.types.products')
              : `${text(commodity)} ${t('components.deckgl.tooltip.pipeline')}`.trim();
        if (hasBadge) {
          const badge = String(obj.badge).toUpperCase();
          return { html: `<div class="deckgl-tooltip"><strong>${text(obj.name)}</strong><br/>${commodityLabel} · <strong>${text(badge)}</strong></div>` };
        }
        return { html: `<div class="deckgl-tooltip"><strong>${text(obj.name)}</strong><br/>${commodityLabel}</div>` };
      }
      case 'storage-facilities-layer': {
        const typeLabel = text(storageFacilityTypeLabel(String(obj.facilityType)));
        const badge = popupStatusLabel(String(obj.badge || 'disputed'));
        const cap = text(obj.capacityDisplay || '—');
        return { html: `<div class="deckgl-tooltip"><strong>${text(obj.name)}</strong><br/>${typeLabel} · ${text(obj.country)} · ${cap}<br/><strong>${text(badge)}</strong></div>` };
      }
      case 'fuel-shortages-layer': {
        const severity = String(obj.severity || 'watch').toUpperCase();
        return { html: `<div class="deckgl-tooltip"><strong>${text(obj.country)} · ${text(obj.product)}</strong><br/>${text(obj.description)}<br/><strong>${text(severity)}</strong></div>` };
      }
      case 'conflict-zones-layer': {
        const props = obj.properties || obj;
        return { html: `<div class="deckgl-tooltip"><strong>${text(props.name)}</strong><br/>${t('components.deckgl.tooltip.conflictZone')}</div>` };
      }

      case 'natural-events-layer':
        return { html: `<div class="deckgl-tooltip"><strong>${text(obj.title)}</strong><br/>${text(obj.category || t('components.deckgl.tooltip.naturalEvent'))}</div>` };
      case 'storm-centers-layer':
        return { html: `<div class="deckgl-tooltip"><strong>${text(obj.stormName || obj.title)}</strong><br/>${text(obj.classification || '')} ${obj.windKt ? numericLabel(obj.windKt) + ` kt${obj.windAveragingPeriodMinutes ? ` (${numericLabel(obj.windAveragingPeriodMinutes)}-minute mean)` : ''}` : ''}</div>` };
      case 'storm-forecast-track-layer':
        return { html: `<div class="deckgl-tooltip"><strong>${text(obj.stormName)}</strong><br/>${t('popups.naturalEvent.classification')}: Forecast Track</div>` };
      case 'storm-past-track-layer':
        return { html: `<div class="deckgl-tooltip"><strong>${text(obj.stormName)}</strong><br/>Past Track (${numericLabel(obj.windKt)} kt)</div>` };
      case 'storm-cone-layer':
        return { html: `<div class="deckgl-tooltip"><strong>${text(obj.stormName)}</strong><br/>Forecast cone of uncertainty<br/><small>Not an observed storm footprint</small></div>` };
      case 'storm-imd-wind-radii-layer':
        return { html: `<div class="deckgl-tooltip"><strong>${text(obj.stormName || 'IMD cyclone')}</strong><br/>Forecast wind radii ${text(String(obj.thresholdKt || ''))} kt<br/><small>India Meteorological Department · not an observed footprint</small></div>` };
      case 'ais-density-layer':
        return { html: `<div class="deckgl-tooltip"><strong>${t('components.deckgl.layers.shipTraffic')}</strong><br/>${t('popups.intensity')}: ${text(obj.intensity)}</div>` };
      case 'waterways-layer':
        return { html: `<div class="deckgl-tooltip"><strong>${text(obj.name)}</strong><br/>${t('components.deckgl.layers.strategicWaterways')}</div>` };
      case 'economic-centers-layer':
        return { html: `<div class="deckgl-tooltip"><strong>${text(obj.name)}</strong><br/>${text(obj.country)}</div>` };
      case 'stock-exchanges-layer':
        return { html: `<div class="deckgl-tooltip"><strong>${text(obj.shortName)}</strong><br/>${text(obj.city)}, ${text(obj.country)}</div>` };
      case 'financial-centers-layer':
        return { html: `<div class="deckgl-tooltip"><strong>${text(obj.name)}</strong><br/>${text(obj.type)} ${t('components.deckgl.tooltip.financialCenter')}</div>` };
      case 'central-banks-layer':
        return { html: `<div class="deckgl-tooltip"><strong>${text(obj.shortName)}</strong><br/>${text(obj.city)}, ${text(obj.country)}</div>` };
      case 'commodity-hubs-layer':
        return { html: `<div class="deckgl-tooltip"><strong>${text(obj.name)}</strong><br/>${text(obj.type)} · ${text(obj.city)}</div>` };
      case 'disease-outbreaks-layer': {
        const item = (obj as { item: DiseaseOutbreakItem }).item;
        if (!item) return null;
        const lvlColor = item.alertLevel === 'alert' ? '#e74c3c' : item.alertLevel === 'warning' ? '#e67e22' : '#f1c40f';
        const casesHtml = item.cases ? ` | ${text(item.cases)} case${item.cases !== 1 ? 's' : ''}` : '';
        const dateStr = new Date(item.publishedAt).toLocaleDateString('en-US', { month: 'short', day: 'numeric', year: 'numeric' });
        const metaHtml = `<br/><span style="opacity:.6;font-size:calc(11px * var(--wm-panel-effective-scale, 1))">${text(item.sourceName || '')} | ${dateStr}${casesHtml}</span>`;
        const summaryHtml = item.summary ? `<br/><span style="opacity:.75">${text(item.summary.slice(0, 100))}${item.summary.length > 100 ? '…' : ''}</span>` : '';
        return { html: `<div class="deckgl-tooltip"><strong style="color:${lvlColor}">${text(item.alertLevel.toUpperCase())}</strong> ${text(item.disease)}<br/>${text(item.location)}${summaryHtml}${metaHtml}</div>` };
      }
      case 'ports-layer': {
        const typeIcon = obj.type === 'naval' ? '⚓' : obj.type === 'oil' || obj.type === 'lng' ? '🛢️' : '🏭';
        return { html: `<div class="deckgl-tooltip"><strong>${typeIcon} ${text(obj.name)}</strong><br/>${text(obj.type || t('components.deckgl.tooltip.port'))} - ${text(obj.country)}</div>` };
      }
      case 'flight-delays-layer':
        return { html: `<div class="deckgl-tooltip"><strong>${text(obj.name)} (${text(obj.iata)})</strong><br/>${text(obj.severity)}: ${text(obj.reason)}</div>` };
      case 'notam-overlay-layer':
        return { html: `<div class="deckgl-tooltip"><strong style="color:#ff2828;">&#9888; NOTAM CLOSURE</strong><br/>${text(obj.name)} (${text(obj.iata)})<br/><span style="opacity:.7">${text((obj.reason || '').slice(0, 100))}</span></div>` };
      case 'notam-airspace-polygons':
      case 'notam-airspace-circles':
      case 'notam-airspace-markers':
        return { html: notamAirspaceTooltip((obj.row ?? obj) as NotamAirspaceRestriction, text) };
      case 'no2-activity-countries': {
        const code = obj.properties?.['ISO3166-1-Alpha-2'] as string | undefined;
        const region = code ? this.no2CountryRegions.get(code) : undefined;
        if (!region) return { html: `<div class="deckgl-tooltip"><strong>${text(obj.properties?.name ?? 'Unknown')}</strong><br/><span style="opacity:.7">No NO2 activity region</span></div>` };
        return { html: no2ActivityTooltip(region, this.no2Activity?.attribution ?? '', text) };
      }
      case 'no2-activity-clusters':
        return { html: no2ActivityTooltip(obj as No2ActivityRegionView, this.no2Activity?.attribution ?? '', text) };
      case 'aircraft-positions-layer':
        return { html: `<div class="deckgl-tooltip"><strong>${text(obj.callsign || obj.icao24)}</strong><br/>${numericLabel(obj.altitudeFt)} ft · ${numericLabel(obj.groundSpeedKts)} kts · ${numericLabel(obj.trackDeg, 0)}°</div>` };
      case 'apt-groups-layer':
        return { html: `<div class="deckgl-tooltip"><strong>${text(obj.name)}</strong><br/>${text(obj.aka)}<br/>${t('popups.sponsor')}: ${text(obj.sponsor)}</div>` };
      case 'minerals-layer':
        return { html: `<div class="deckgl-tooltip"><strong>${text(obj.name)}</strong><br/>${text(obj.mineral)} - ${text(obj.country)}<br/>${text(obj.operator)}</div>` };
      case 'mining-sites-layer': {
        const statusLabel = obj.status === 'producing' ? '⛏️ Producing' : obj.status === 'development' ? '🔧 Development' : '🔍 Exploration';
        const outputStr = obj.annualOutput ? `<br/><span style="opacity:.75">${text(obj.annualOutput)}</span>` : '';
        return { html: `<div class="deckgl-tooltip"><strong>${text(obj.name)}</strong><br/>${text(obj.mineral)} · ${text(obj.country)}<br/>${statusLabel}${outputStr}</div>` };
      }
      case 'processing-plants-layer': {
        const typeLabel = obj.type === 'smelter' ? '🏭 Smelter' : obj.type === 'refinery' ? '⚗️ Refinery' : obj.type === 'separation' ? '🧪 Separation' : '🏗️ Processing';
        const capacityStr = obj.capacityTpa ? `<br/><span style="opacity:.75">${text(String((obj.capacityTpa / 1000).toFixed(0)))}k t/yr</span>` : '';
        const mineralLabel = obj.mineral ?? (Array.isArray(obj.materials) ? obj.materials.join(', ') : '');
        return { html: `<div class="deckgl-tooltip"><strong>${text(obj.name)}</strong><br/>${text(mineralLabel)} · ${text(obj.country)}<br/>${typeLabel}${capacityStr}</div>` };
      }
      case 'commodity-ports-layer': {
        const commoditiesStr = Array.isArray(obj.commodities) ? obj.commodities.join(', ') : '';
        const volumeStr = obj.annualVolumeMt ? `<br/><span style="opacity:.75">${text(String(obj.annualVolumeMt))}Mt/yr</span>` : '';
        return { html: `<div class="deckgl-tooltip"><strong>⚓ ${text(obj.name)}</strong><br/>${text(obj.country)}<br/>${text(commoditiesStr)}${volumeStr}</div>` };
      }
      case 'ais-disruptions-layer':
        return { html: `<div class="deckgl-tooltip"><strong>AIS ${text(obj.type || t('components.deckgl.tooltip.disruption'))}</strong><br/>${text(obj.severity)} ${t('popups.severity')}<br/>${text(obj.description)}</div>` };
      case 'ukmto-incidents-layer':
        return { html: `<div class="deckgl-tooltip"><strong>${text(ukmtoIncidentLabel(obj))}</strong><br/>${text(obj.description)}</div>` };
      case 'road-cameras-layer':
        return { html: `<div class="deckgl-tooltip"><strong>${text(obj.camera.name)}</strong><br/>${text(obj.camera.agency)}</div>` };
      case 'road-camera-clusters-layer':
        return { html: `<div class="deckgl-tooltip"><strong>${text(t('components.roadCctv.clusterTitle', { count: obj.count }))}</strong></div>` };
      case 'reservoir-levels-layer': {
        const r = obj as ReservoirLevel;
        const headline = reservoirHeadline(r, { t, locale: getLocale(), nowMs: Date.now() });
        return { html: `<div class="deckgl-tooltip"><strong>${text(r.name)}</strong><br/>${text(reservoirStatusLabel(r, t))} · ${text(headline)}</div>` };
      }
      case 'cross-border-deaths-layer':
      case 'cross-border-points-layer': {
        const change = obj.change !== null && obj.change !== 0
          ? `<br/>${obj.change > 0 ? '+' : ''}${numericLabel(obj.change)} ${t('components.deckgl.tooltip.sinceDate', { date: text(obj.changeSince) })}`
          : '';
        const lastMonth = obj.period ? `<br/>${text(obj.period)}` : obj.lastMonth !== null ? `<br/>${numericLabel(obj.lastMonth)} ${t('components.deckgl.tooltip.lastMonth')}` : '';
        const accelerating = obj.accelerating ? `<br/><strong>${t('components.displacement.accelerating')}</strong>` : '';
        return { html: `<div class="deckgl-tooltip"><strong>${text(obj.country)}</strong><br/>${text(obj.label)}: ${numericLabel(obj.individuals)}${lastMonth}${change}${accelerating}<br/>${text(obj.situation)} · ${text(obj.date)}<br/>${text(obj.source || t('components.deckgl.tooltip.sourceUnhcrOdp'))}${obj.measure ? ` · ${text(obj.measure)}` : ''}${obj.last30Days !== undefined ? ' · 30d' : ''}</div>` };
      }
      case 'internal-displacement-regions-layer':
        return { html: `<div class="deckgl-tooltip"><strong>${text(obj.name)}, ${text(obj.countryName)}</strong><br/>${numericLabel(obj.idps)} ${t('components.deckgl.tooltip.internallyDisplaced')}<br/>${text(obj.operation)} · ${text(obj.reportingDate)}<br/>${t('components.deckgl.tooltip.sourceIomDtm')}</div>` };
      case 'internal-displacement-routes-layer':
        return { html: `<div class="deckgl-tooltip"><strong>${text(obj.originName)} → ${text(obj.destinationName)}</strong><br/>${numericLabel(obj.idps)} ${t('components.deckgl.tooltip.internallyDisplaced')}<br/>${text(obj.operation)} · ${text(obj.reportingDate)}<br/>${t('components.deckgl.tooltip.sourceIomDtm')}</div>` };
      case 'gps-jamming-layer':
        return { html: `<div class="deckgl-tooltip"><strong>GPS Jamming</strong><br/>${text(obj.level)} · aircraft affected: ${numericLabel(obj.pct, 1)}%<br/>H3: ${text(obj.h3)}</div>` };
      case 'weather-layer': {
        const areaDesc = typeof obj.areaDesc === 'string' ? obj.areaDesc : '';
        const area = areaDesc ? `<br/><small>${text(areaDesc.slice(0, 50))}${areaDesc.length > 50 ? '...' : ''}</small>` : '';
        const issuedBy = typeof obj.issuedBy === 'string' && obj.issuedBy ? `<br/>${text(obj.issuedBy)}` : '';
        const marine = [obj.wind, obj.seaState, obj.visibility].filter((value) => typeof value === 'string' && value).join(' · ');
        const marineLine = marine ? `<br/><small>${text(marine)}</small>` : '';
        const sourceLine = obj.sourceUrl ? `<br/><small>${text(String(obj.sourceUrl))}</small>` : '';
        return { html: `<div class="deckgl-tooltip"><strong>${text(obj.event || t('components.deckgl.layers.weatherAlerts'))}</strong><br/>${text(obj.severity)}${issuedBy}${area}${marineLine}${sourceLine}</div>` };
      }
      case 'outages-layer':
        return { html: `<div class="deckgl-tooltip"><strong>${text(obj.title || t('components.deckgl.tooltip.internetOutage'))}</strong><br/>${text(obj.country)}</div>` };
      case 'traffic-anomalies-layer':
        return { html: `<div class="deckgl-tooltip"><strong>${text(obj.type || 'Traffic Anomaly')}</strong><br/>${text(obj.locationName || obj.asnName || '')}</div>` };
      case 'ddos-locations-layer':
        return { html: `<div class="deckgl-tooltip"><strong>DDoS: ${text(obj.countryName)}</strong><br/>${text(obj.percentage ? numericLabel(obj.percentage, 1) + '%' : '')}</div>` };
      case 'cyber-threats-layer':
        return { html: `<div class="deckgl-tooltip"><strong>${t('popups.cyberThreat.title')}</strong><br/>${text(obj.severity || t('components.deckgl.tooltip.medium'))} · ${text(obj.country || t('popups.unknown'))}</div>` };
      case 'iran-events-layer':
        return { html: `<div class="deckgl-tooltip"><strong>${t('components.deckgl.layers.iranAttacks')}: ${text(obj.category || '')}</strong><br/>${text((obj.title || '').slice(0, 80))}</div>` };
      case 'news-locations-layer': {
        const coverage = corroborationLabelHtml(obj.corroboration);
        return { html: `<div class="deckgl-tooltip"><strong>📰 ${t('components.deckgl.tooltip.news')}</strong><br/>${text(obj.title?.slice(0, 80) || '')}${coverage ? `<br/>${coverage}` : ''}</div>` };
      }
      case 'cii-choropleth-layer': {
        const ciiName = obj.properties?.name ?? 'Unknown';
        const ciiCode = obj.properties?.['ISO3166-1-Alpha-2'];
        const ciiEntry = ciiCode ? this.ciiScoresMap.get(ciiCode as string) : undefined;
        if (!ciiEntry) return { html: `<div class="deckgl-tooltip"><strong>${text(ciiName)}</strong><br/><span style="opacity:.7">No country instability data</span></div>` };
        const levelColor = DeckGLMap.CII_LEVEL_HEX[ciiEntry.level] ?? '#888';
        return { html: `<div class="deckgl-tooltip"><strong>${text(ciiName)}</strong><br/>Country instability: <span style="color:${levelColor};font-weight:600">${numericLabel(ciiEntry.score)}/100</span><br/><span style="text-transform:capitalize;opacity:.7">${text(ciiEntry.level)}</span></div>` };
      }
      case 'renewable-installations-layer': {
        const riTypeLabel = obj.type ? String(obj.type).charAt(0).toUpperCase() + String(obj.type).slice(1) : 'Renewable';
        return { html: `<div class="deckgl-tooltip"><strong>${text(obj.name)}</strong><br/>${text(riTypeLabel)} &middot; ${numericLabel(obj.capacityMW)} MW<br/><span style="opacity:.7">${text(obj.country)} &middot; ${numericLabel(obj.year, 0)}</span></div>` };
      }
      case 'gulf-investments-layer': {
        const inv = obj as GulfInvestment;
        const flag = inv.investingCountry === 'SA' ? '🇸🇦' : '🇦🇪';
        const usd = inv.investmentUSD != null
          ? (inv.investmentUSD >= 1000 ? `$${(inv.investmentUSD / 1000).toFixed(1)}B` : `$${numericLabel(inv.investmentUSD)}M`)
          : t('components.deckgl.tooltip.undisclosed');
        const stake = inv.stakePercent != null ? `<br/>${text(String(inv.stakePercent))}% ${t('components.deckgl.tooltip.stake')}` : '';
        return {
          html: `<div class="deckgl-tooltip">
            <strong>${flag} ${text(inv.assetName)}</strong><br/>
            <em>${text(inv.investingEntity)}</em><br/>
            ${text(inv.targetCountry)} · ${text(inv.sector)}<br/>
            <strong>${usd}</strong>${stake}<br/>
            <span style="text-transform:capitalize">${text(inv.status)}</span>
          </div>`,
        };
      }
      default:
        return null;
    }
  }

  private static readonly CHOROPLETH_LAYER_IDS = new Set([
    'cii-choropleth-layer',
    'no2-activity-countries',
  ]);

  // Area overlays pass clicks through to the country underneath.
  private static readonly AREA_OVERLAY_LAYER_IDS = new Set([
    'conflict-zones-layer-country-geometry',
    'no2-activity-clusters',
    'notam-airspace-polygons',
    'notam-airspace-circles',
    'notam-airspace-markers',
  ]);

  private handleClick(info: PickingInfo): void {
    if (this.worldOverviewMode) return;
    const isChoropleth = info.layer?.id ? DeckGLMap.CHOROPLETH_LAYER_IDS.has(info.layer.id) : false;
    const isAreaOverlay = info.layer?.id ? DeckGLMap.AREA_OVERLAY_LAYER_IDS.has(info.layer.id) : false;
    if (!info.object || isChoropleth || isAreaOverlay) {
      if (info.coordinate && this.onCountryClick) {
        if (this.shouldSuppressCountryClickAfterDrag()) return;
        const [lon, lat] = info.coordinate as [number, number];
        let country: { code: string; name: string } | null = null;
        if (isChoropleth && info.object?.properties) {
          const rawCode = info.object.properties['ISO3166-1-Alpha-2'] as string;
          country = {
            code: typeof rawCode === 'string' ? canonicalizeCountryCode(rawCode) : '',
            name: info.object.properties.name as string,
          };
        } else {
          country = resolveCountryForPointerInteraction(
            {
              code: this.hoveredCountryIso2
                ? canonicalizeCountryCode(this.hoveredCountryIso2)
                : this.hoveredCountryIso2,
              name: this.hoveredCountryName,
            },
            this.hoverQueryThrottle?.isPending() ?? false,
            () => this.resolveCountryFromCoordinate(lon, lat),
          );
        }
        if (country?.code && country?.name) {
          this.onCountryClick({
            lat,
            lon,
            code: canonicalizeCountryCode(country.code),
            name: country.name,
          });
        }
      }
      return;
    }

    const rawClickLayerId = info.layer?.id || '';
    const layerId = rawClickLayerId.endsWith('-ghost') ? rawClickLayerId.slice(0, -6) : rawClickLayerId;

    if (layerId === 'news-locations-layer') {
      this.onNewsClick?.(info.object as NewsLocationMarker);
      return;
    }

    // Hotspots show popup with related news
    if (layerId === 'hotspots-layer') {
      const hotspot = info.object as Hotspot;
      const relatedNews = this.getRelatedNews(hotspot);
      this.popup.show({
        type: 'hotspot',
        data: hotspot,
        relatedNews,
        x: info.x,
        y: info.y,
      });
      this.popup.loadHotspotGdeltContext(hotspot);
      this.onHotspotClick?.(hotspot);
      return;
    }

    // Handle cluster layers with single/multi logic
    if (layerId === 'protest-clusters-layer') {
      const cluster = info.object as MapProtestCluster;
      if (cluster.items.length === 0 && cluster._clusterId != null && this.protestSC) {
        try {
          const leaves = this.protestSC.getLeaves(cluster._clusterId, DeckGLMap.MAX_CLUSTER_LEAVES);
          cluster.items = leaves.map(l => this.protestSuperclusterSource[l.properties.index]).filter((x): x is SocialUnrestEvent => !!x);
          cluster.sampled = cluster.items.length < cluster.count;
        } catch (e) {
          console.warn('[DeckGLMap] stale protest cluster', cluster._clusterId, e);
          return;
        }
      }
      if (cluster.count === 1 && cluster.items[0]) {
        this.popup.show({ type: 'protest', data: cluster.items[0], x: info.x, y: info.y });
      } else {
        this.popup.show({
          type: 'protestCluster',
          data: {
            items: cluster.items,
            country: cluster.country,
            count: cluster.count,
            riotCount: cluster.riotCount,
            highSeverityCount: cluster.highSeverityCount,
            verifiedCount: cluster.verifiedCount,
            totalFatalities: cluster.totalFatalities,
            sampled: cluster.sampled,
          },
          x: info.x,
          y: info.y,
        });
      }
      return;
    }
    if (layerId === 'datacenter-clusters-layer') {
      const cluster = info.object as MapDatacenterCluster;
      if (cluster.items.length === 0 && cluster._clusterId != null && this.datacenterSC) {
        try {
          const leaves = this.datacenterSC.getLeaves(cluster._clusterId, DeckGLMap.MAX_CLUSTER_LEAVES);
          cluster.items = leaves.map(l => this.datacenterSCSource[l.properties.index]).filter((x): x is AIDataCenter => !!x);
          cluster.sampled = cluster.items.length < cluster.count;
        } catch (e) {
          console.warn('[DeckGLMap] stale datacenter cluster', cluster._clusterId, e);
          return;
        }
      }
      if (cluster.count === 1 && cluster.items[0]) {
        this.popup.show({ type: 'datacenter', data: cluster.items[0], x: info.x, y: info.y });
      } else {
        this.popup.show({
          type: 'datacenterCluster',
          data: {
            items: cluster.items,
            region: cluster.region || cluster.country,
            country: cluster.country,
            count: cluster.count,
            totalChips: cluster.totalChips,
            totalPowerMW: cluster.totalPowerMW,
            existingCount: cluster.existingCount,
            plannedCount: cluster.plannedCount,
            sampled: cluster.sampled,
          },
          x: info.x,
          y: info.y,
        });
      }
      return;
    }

    if (layerId === 'trade-routes-layer') {
      const segment = info.object as TradeRouteSegment;
      const waypoints = ROUTE_WAYPOINTS_MAP.get(segment.routeId) ?? [];
      this.popup.showRouteBreakdown(segment, waypoints, info.x, info.y);
      this.onTradeArcClick?.(segment, waypoints, info.x, info.y);
      return;
    }

    // Map layer IDs to popup types
    const layerToPopupType: Record<string, PopupType> = {
      'conflict-zones-layer': 'conflict',

      'bases-layer': 'base',
      'nuclear-layer': 'nuclear',
      'datacenters-layer': 'datacenter',
      'pipelines-layer': 'pipeline',
      'earthquakes-layer': 'earthquake',
      'weather-layer': 'weather',
      'outages-layer': 'outage',
      'cyber-threats-layer': 'cyberThreat',
      'iran-events-layer': 'iranEvent',
      'protests-layer': 'protest',
      'military-flights-layer': 'militaryFlight',
      'military-vessels-layer': 'militaryVessel',
      'military-vessel-clusters-layer': 'militaryVesselCluster',
      'military-flight-clusters-layer': 'militaryFlightCluster',
      'natural-events-layer': 'natEvent',
      'storm-centers-layer': 'natEvent',
      'storm-forecast-track-layer': 'natEvent',
      'storm-past-track-layer': 'natEvent',
      'storm-cone-layer': 'natEvent',
      'storm-imd-wind-radii-layer': 'natEvent',
      'waterways-layer': 'waterway',
      'economic-centers-layer': 'economic',
      'stock-exchanges-layer': 'stockExchange',
      'financial-centers-layer': 'financialCenter',
      'central-banks-layer': 'centralBank',
      'commodity-hubs-layer': 'commodityHub',
      'ports-layer': 'port',
      'flight-delays-layer': 'flight',
      'notam-overlay-layer': 'flight',
      'aircraft-positions-layer': 'aircraft',
      'apt-groups-layer': 'apt',
      'minerals-layer': 'mineral',
      'ais-disruptions-layer': 'ais',
      'gps-jamming-layer': 'gpsJamming',
      'reservoir-levels-layer': 'reservoirLevel',
    };

    if (layerId === 'road-cameras-layer' || layerId === 'road-camera-clusters-layer') {
      this.openRoadCameraMarker(info.object as RoadCameraMarker, info.x, info.y);
      return;
    }

    const popupType = layerToPopupType[layerId];
    if (!popupType) return;

    // For synthetic storm layers, unwrap the backing NaturalEvent
    let data = info.object?._event ?? info.object;
    if (layerId === 'conflict-zones-layer' && info.object.properties) {
      // Find the full conflict zone data from config
      const conflictId = info.object.properties.id;
      const fullConflict = CONFLICT_ZONES.find(c => c.id === conflictId);
      if (fullConflict) data = fullConflict;
    }

    // Enrich iran events with related events from same location
    if (popupType === 'iranEvent' && data.locationName) {
      const clickedId = data.id;
      const normalizedLoc = data.locationName.trim().toLowerCase();
      const related = this.iranEvents
        .filter(e => e.id !== clickedId && e.locationName && e.locationName.trim().toLowerCase() === normalizedLoc)
        .sort((a, b) => (Number(b.timestamp) || 0) - (Number(a.timestamp) || 0))
        .slice(0, 5);
      data = { ...data, relatedEvents: related };
    }

    // Get click coordinates relative to container
    const x = info.x ?? 0;
    const y = info.y ?? 0;

    // Toggle flight trail on military flight click
    if (popupType === 'militaryFlight') {
      const hex = (data as MilitaryFlight).hexCode;
      if (hex) this.toggleFlightTrail(hex);
    }

    this.popup.show({
      type: popupType,
      data: data,
      x,
      y,
    });

    // Async Wingbits live enrichment for any aircraft popup
    if (popupType === 'militaryFlight') {
      const hexCode = (data as { hexCode?: string }).hexCode;
      if (hexCode) this.popup.loadWingbitsLiveFlight(hexCode);
    }
    if (popupType === 'aircraft') {
      const icao24 = (data as { icao24?: string }).icao24;
      if (icao24) this.popup.loadWingbitsLiveFlight(icao24);
    }
    if (popupType === 'conflict') {
      this.popup.loadConflictHistory(data as import('@/types').ConflictZone);
    }
  }

  // Utility methods
  private hexToRgba(hex: string, alpha: number): [number, number, number, number] {
    const result = /^#?([a-f\d]{2})([a-f\d]{2})([a-f\d]{2})$/i.exec(hex);
    if (result?.[1] && result[2] && result[3]) {
      return [
        parseInt(result[1], 16),
        parseInt(result[2], 16),
        parseInt(result[3], 16),
        alpha,
      ];
    }
    return [100, 100, 100, alpha];
  }

  // UI Creation methods
  private createControls(): void {
    const controls = document.createElement('div');
    controls.className = 'map-controls deckgl-controls';
    setTrustedHtml(controls, trustedHtml(`
      <div class="zoom-controls">
        <button class="map-btn zoom-in" title="${t('components.deckgl.zoomIn')}" aria-label="${t('components.deckgl.zoomIn')}">+</button>
        <button class="map-btn zoom-out" title="${t('components.deckgl.zoomOut')}" aria-label="${t('components.deckgl.zoomOut')}">-</button>
        <button class="map-btn zoom-reset" title="${t('components.deckgl.resetView')}" aria-label="${t('components.deckgl.resetView')}">&#8962;</button>
      </div>
      <div class="view-selector">
        <select class="view-select" aria-label="${t('header.selectRegion')}">
          <option value="global">${t('components.deckgl.views.global')}</option>
          <option value="america">${t('components.deckgl.views.americas')}</option>
          <option value="mena">${t('components.deckgl.views.mena')}</option>
          <option value="eu">${t('components.deckgl.views.europe')}</option>
          <option value="asia">${t('components.deckgl.views.asia')}</option>
          <option value="latam">${t('components.deckgl.views.latam')}</option>
          <option value="africa">${t('components.deckgl.views.africa')}</option>
          <option value="oceania">${t('components.deckgl.views.oceania')}</option>
        </select>
      </div>
    `, "legacy direct innerHTML migration"));

    this.container.appendChild(controls);

    // Bind events - use event delegation for reliability
    controls.addEventListener('click', (e) => {
      const target = e.target as HTMLElement;
      if (target.classList.contains('zoom-in')) this.zoomIn();
      else if (target.classList.contains('zoom-out')) this.zoomOut();
      else if (target.classList.contains('zoom-reset')) this.resetView();
    });

    const viewSelect = controls.querySelector('.view-select') as HTMLSelectElement;
    viewSelect.value = this.state.view;
    viewSelect.addEventListener('change', () => {
      this.setView(viewSelect.value as DeckMapView);
    });

    // Clear flight trails button (hidden by default)
    this.clearTrailsBtn = document.createElement('button');
    this.clearTrailsBtn.className = 'map-clear-trails-btn';
    this.clearTrailsBtn.textContent = t('components.map.clearTrails');
    this.clearTrailsBtn.style.display = 'none';
    this.clearTrailsBtn.addEventListener('click', () => this.clearFlightTrails());
    controls.appendChild(this.clearTrailsBtn);
  }

  private createTimeSlider(): void {
    const slider = document.createElement('div');
    slider.className = 'time-slider deckgl-time-slider';
    setTrustedHtml(slider, trustedHtml(`
      <div class="time-options">
        <button class="time-btn ${this.state.timeRange === '1h' ? 'active' : ''}" data-range="1h">1h</button>
        <button class="time-btn ${this.state.timeRange === '6h' ? 'active' : ''}" data-range="6h">6h</button>
        <button class="time-btn ${this.state.timeRange === '24h' ? 'active' : ''}" data-range="24h">24h</button>
        <button class="time-btn ${this.state.timeRange === '48h' ? 'active' : ''}" data-range="48h">48h</button>
        <button class="time-btn ${this.state.timeRange === '7d' ? 'active' : ''}" data-range="7d">7d</button>
        <button class="time-btn ${this.state.timeRange === 'all' ? 'active' : ''}" data-range="all">${t('components.deckgl.timeAll')}</button>
      </div>
    `, "legacy direct innerHTML migration"));

    this.container.appendChild(slider);

    slider.querySelectorAll('.time-btn').forEach(btn => {
      btn.addEventListener('click', () => {
        const range = (btn as HTMLElement).dataset.range as TimeRange;
        this.setTimeRange(range);
      });
    });
  }

  private updateTimeSliderButtons(): void {
    const slider = this.container.querySelector('.deckgl-time-slider');
    if (!slider) return;
    slider.querySelectorAll('.time-btn').forEach((btn) => {
      const range = (btn as HTMLElement).dataset.range as TimeRange | undefined;
      btn.classList.toggle('active', range === this.state.timeRange);
    });
  }

  private createLayerToggles(): void {
    const toggles = document.createElement('div');
    toggles.className = 'layer-toggles deckgl-layer-toggles';

    const layerDefs = getLayersForVariant((SITE_VARIANT || 'full') as MapVariant, 'deck');
    const isKo = (typeof document !== 'undefined' && document.documentElement.lang?.startsWith('ko'))
      || t('components.deckgl.layersTitle') === '레이어';
    const layerByKey = new Map(layerDefs.map(def => [def.key, def]));
    const assigned = new Set<keyof MapLayers>();
    const grouped: Array<{ id: string; title: string; items: typeof layerDefs }> = [];
    for (const group of MAP_LAYER_GROUPS) {
      const items = group.keys
        .map(k => layerByKey.get(k))
        .filter((d): d is (typeof layerDefs)[number] => Boolean(d));
      if (items.length === 0) continue;
      items.forEach(d => assigned.add(d.key));
      grouped.push({
        id: group.id,
        title: isKo ? group.labelKo : group.labelEn,
        items,
      });
    }
    const remaining = layerDefs.filter(d => !assigned.has(d.key));
    if (remaining.length > 0) {
      grouped.push({
        id: 'other',
        title: isKo ? '기타 레이어' : 'Other Layers',
        items: remaining,
      });
    }

    const renderRow = (def: (typeof layerDefs)[number]): string => {
      const label = escapeHtml(resolveLayerLabel(def, t));
      const explainLabel = escapeHtml(`Explain ${resolveLayerLabel(def, t)} layer`);
      const hasExplanation = hasCuratedLayerExplanation(def.key);
      return `
          <div class="layer-toggle-row" data-layer="${def.key}">
            <label class="layer-toggle" data-layer="${def.key}">
              <input type="checkbox" ${this.state.layers[def.key as keyof MapLayers] ? 'checked' : ''}>
              <span class="toggle-icon">${def.icon}</span>
              <span class="toggle-label">${label}</span>
            </label>
            <button type="button" class="layer-explain-btn${hasExplanation ? ' has-layer-explanation' : ''}" data-layer="${def.key}" aria-label="${explainLabel}">i</button>
          </div>`;
    };

    const presetButtonsHtml = MAP_LAYER_PRESETS.map((preset) => {
      const label = escapeHtml(isKo ? preset.labelKo : preset.labelEn);
      return `<button type="button" class="layer-preset-btn" data-layer-preset="${preset.id}">${label}</button>`;
    }).join('');

    const groupsHtml = grouped.map((group, idx) => {
      const activeCount = group.items.filter(d => this.state.layers[d.key]).length;
      const openByDefault = idx === 0 || activeCount > 0;
      return `
        <details class="layer-group" data-layer-group="${group.id}" data-default-open="${openByDefault ? 'true' : 'false'}"${openByDefault ? ' open' : ''}>
          <summary class="layer-group-summary">
            <span class="layer-group-title">${escapeHtml(group.title)}</span>
            <span class="layer-group-count${activeCount > 0 ? ' has-active' : ''}">${activeCount}/${group.items.length}</span>
          </summary>
          <div class="layer-group-rows">
            ${group.items.map(renderRow).join('')}
          </div>
        </details>`;
    }).join('');

    setTrustedHtml(toggles, trustedHtml(`
      <div class="toggle-header">
        <span>${t('components.deckgl.layersTitle')}</span>
        <button class="layer-help-btn" aria-label="${t('components.deckgl.layerGuide')}">?</button>
        <button class="toggle-collapse">&#9660;</button>
      </div>
      <div class="layer-presets" role="group" aria-label="${escapeHtml(isKo ? '레이어 프리셋' : 'Layer presets')}">
        ${presetButtonsHtml}
      </div>
      <input type="text" class="layer-search" placeholder="${t('components.deckgl.layerSearch')}" autocomplete="off" spellcheck="false" />
      <div class="toggle-list" style="max-height: 32vh; overflow-y: auto; scrollbar-width: thin;">
        ${groupsHtml}
      </div>
    `, "legacy direct innerHTML migration"));

    this.container.appendChild(toggles);

    // Bind preset chips
    toggles.querySelectorAll<HTMLButtonElement>('.layer-preset-btn').forEach(btn => {
      btn.addEventListener('click', () => {
        const presetId = btn.dataset.layerPreset;
        const preset = MAP_LAYER_PRESETS.find(p => p.id === presetId);
        if (!preset) return;
        const allowed = new Set(layerDefs.map(d => d.key));
        const rawTargetOn = new Set(preset.layers.filter(k => allowed.has(k)));
        // Skip layers hidden for the active renderer/runtime and enforce choropleth exclusivity.
        const targetOn = new Set<keyof MapLayers>();
        for (const k of rawTargetOn) {
          const toggleEl = toggles.querySelector(`.layer-toggle[data-layer="${k}"]`);
          if (toggleEl?.hasAttribute('data-layer-hidden')) continue;
          targetOn.add(k);
        }
        for (const def of layerDefs) {
          const nextVal = targetOn.has(def.key);
          if (Boolean(this.state.layers[def.key]) !== nextVal) {
            this.state.layers[def.key] = nextVal;
            const input = toggles.querySelector<HTMLInputElement>(`.layer-toggle[data-layer="${def.key}"] input`);
            if (input) input.checked = nextVal;
            if (!nextVal) this.setLayerReady(def.key, false);
            this.onLayerChange?.(def.key, nextVal, 'user');
          }
        }
        if (!this.state.layers.military) this.clearFlightTrails();
        this.manageAircraftTimer(this.state.layers.flights);
        if (this.state.layers.bases) this.debouncedFetchBases();
        if (this.state.layers.cyberThreats && !this.aptGroupsLoaded) this.loadAptGroups();
        this.render();
        this.updateLegend();
        this.enforceLayerLimit({ notify: false });
        this.updateLayerGroupCounts();
      });
    });

    // Bind toggle events
    toggles.querySelectorAll('.layer-toggle input').forEach(input => {
      input.addEventListener('change', () => {
        const layer = (input as HTMLInputElement).closest('.layer-toggle')?.getAttribute('data-layer') as keyof MapLayers;
        if (layer) {
          const enabled = (input as HTMLInputElement).checked;
          const prevCyber = this.state.layers.cyberThreats;
          this.state.layers[layer] = enabled;
          if (layer === 'military' && !enabled) this.clearFlightTrails();
          if (layer === 'flights') this.manageAircraftTimer(enabled);
          if (layer === 'bases' && enabled) this.debouncedFetchBases();
          if (this.state.layers.cyberThreats && !prevCyber && !this.aptGroupsLoaded) this.loadAptGroups();
          this.render();
          this.updateLegend();
          this.onLayerChange?.(layer, enabled, 'user');
          this.enforceLayerLimit();
          this.updateLayerGroupCounts();
        }
      });
    });
    this.enforceLayerLimit();

    toggles.querySelectorAll('.layer-explain-btn').forEach(button => {
      button.addEventListener('click', (event) => {
        event.preventDefault();
        event.stopPropagation();
        const layer = (button as HTMLElement).getAttribute('data-layer') as keyof MapLayers | null;
        if (layer) void this.showLayerExplanation(layer);
      });
    });

    // Help button
    const helpBtn = toggles.querySelector('.layer-help-btn');
    helpBtn?.addEventListener('click', () => this.showLayerHelp());

    // Collapse toggle
    const toggleList = toggles.querySelector('.toggle-list');

    // Manual scroll: intercept wheel, prevent map zoom, scroll the list ourselves
    if (toggleList) {
      toggles.addEventListener('wheel', (e) => {
        e.stopPropagation();
        e.preventDefault();
        toggleList.scrollTop += e.deltaY;
      }, { passive: false });
      toggles.addEventListener('touchmove', (e) => e.stopPropagation(), { passive: false });
    }
    bindLayerSearch(toggles);
    this.controlDisclosureCleanups.push(bindMapControlDisclosure(this.container, toggles, 'layers', t('components.deckgl.layersTitle')));
    this.updateLayerGroupCounts();
  }

  private updateLayerGroupCounts(): void {
    const toggles = this.container.querySelector('.deckgl-layer-toggles');
    if (!toggles) return;
    let totalOn = 0;
    let totalAll = 0;
    toggles.querySelectorAll<HTMLElement>('.layer-group').forEach(group => {
      const inputs = Array.from(group.querySelectorAll<HTMLInputElement>('.layer-toggle:not([data-layer-hidden]) input'));
      const on = inputs.filter(i => i.checked).length;
      totalOn += on;
      totalAll += inputs.length;
      const badge = group.querySelector('.layer-group-count');
      if (badge) {
        badge.textContent = `${on}/${inputs.length}`;
        badge.classList.toggle('has-active', on > 0);
      }
    });
    const disclosureBtn = toggles.querySelector<HTMLButtonElement>('.map-control-disclosure');
    if (disclosureBtn && totalAll > 0) {
      disclosureBtn.textContent = `${t('components.deckgl.layersTitle')} ${totalOn}/${totalAll}`;
    }
  }

  private async showLayerExplanation(layer: keyof MapLayers): Promise<void> {
    try {
      await initI18n();
    } catch (error) {
      console.warn('[DeckGLMap] Unable to load layer explanation text', error);
      return;
    }
    if (this.destroyed) return;

    const existing = this.container.querySelector('.layer-explanation-popup') as HTMLElement | null;
    if (existing?.dataset.layer === layer) {
      existing.remove();
      this.container.querySelector(`.layer-explain-btn[data-layer="${layer}"]`)?.classList.remove('active');
      return;
    }
    existing?.remove();
    this.container.querySelector('.layer-help-popup')?.remove();
    this.container.querySelectorAll('.layer-explain-btn.active').forEach(btn => btn.classList.remove('active'));

    const def = getLayersForVariant((SITE_VARIANT || 'full') as MapVariant, 'deck').find(item => item.key === layer);
    const layerLabel = def ? resolveLayerLabel(def, t) : String(layer);
    const explanation = getLayerExplanation(layer);
    const popup = document.createElement('div');
    popup.className = 'layer-explanation-popup';
    popup.dataset.layer = layer;
    setTrustedHtml(popup, trustedHtml(
      renderLayerExplanationCard(layerLabel, explanation, layerExplanationLookup(t)),
      "static layer explanation metadata",
    ));

    const closePopup = (): void => {
      popup.remove();
      this.container.querySelector(`.layer-explain-btn[data-layer="${layer}"]`)?.classList.remove('active');
    };

    popup.querySelector('.layer-explanation-close')?.addEventListener('click', closePopup);
    this.container.appendChild(popup);
    this.container.querySelector(`.layer-explain-btn[data-layer="${layer}"]`)?.classList.add('active');
  }

  /** Show layer help popup explaining each layer */
  private showLayerHelp(): void {
    const existing = this.container.querySelector('.layer-help-popup');
    if (existing) {
      existing.remove();
      return;
    }
    this.container.querySelector('.layer-explanation-popup')?.remove();
    this.container.querySelectorAll('.layer-explain-btn.active').forEach(btn => btn.classList.remove('active'));

    const popup = document.createElement('div');
    popup.className = 'layer-help-popup';

    const label = (layerKey: string): string => t(`components.deckgl.layers.${layerKey}`).toUpperCase();
    const staticLabel = (labelKey: string): string => t(`components.deckgl.layerHelp.labels.${labelKey}`).toUpperCase();
    const helpItem = (layerLabel: string, descriptionKey: string): string =>
      `<div class="layer-help-item"><span>${layerLabel}</span> ${t(`components.deckgl.layerHelp.descriptions.${descriptionKey}`)}</div>`;
    const helpSection = (titleKey: string, items: string[], noteKey?: string): string => `
      <div class="layer-help-section">
        <div class="layer-help-title">${t(`components.deckgl.layerHelp.sections.${titleKey}`)}</div>
        ${items.join('')}
        ${noteKey ? `<div class="layer-help-note">${t(`components.deckgl.layerHelp.notes.${noteKey}`)}</div>` : ''}
      </div>
    `;
    const helpHeader = `
      <div class="layer-help-header">
        <span>${t('components.deckgl.layerHelp.title')}</span>
        <button class="layer-help-close" aria-label="Close">×</button>
      </div>
    `;


    const financeHelpContent = `
      ${helpHeader}
      <div class="layer-help-content">
        ${helpSection('financeCore', [
      helpItem(label('stockExchanges'), 'financeExchanges'),
      helpItem(label('financialCenters'), 'financeCenters'),
      helpItem(label('centralBanks'), 'financeCentralBanks'),
      helpItem(label('commodityHubs'), 'financeCommodityHubs'),
      helpItem(label('gulfInvestments'), 'financeGulfInvestments'),
    ])}
        ${helpSection('infrastructureRisk', [
      helpItem(label('pipelines'), 'financePipelines'),
      helpItem(label('internetOutages'), 'financeOutages'),
      helpItem(label('cyberThreats'), 'financeCyberThreats'),
      helpItem(label('tradeRoutes'), 'tradeRoutes'),
    ])}
        ${helpSection('macroContext', [
      helpItem(label('economicCenters'), 'economicCenters'),
      helpItem(label('strategicWaterways'), 'macroWaterways'),
      helpItem(label('weatherAlerts'), 'weatherAlertsMarket'),
      helpItem(label('naturalEvents'), 'naturalEventsMacro'),
    ])}
      </div>
    `;

    const fullHelpContent = `
      ${helpHeader}
      <div class="layer-help-content">
        ${helpSection('timeFilter', [
      helpItem(staticLabel('timeRecent'), 'timeRecent'),
      helpItem(staticLabel('timeExtended'), 'timeExtended'),
    ], 'timeAffects')}
        ${helpSection('geopolitical', [
      helpItem(label('conflictZones'), 'geoConflicts'),

      helpItem(label('intelHotspots'), 'geoHotspots'),
      helpItem(staticLabel('sanctions'), 'geoSanctions'),
      helpItem(label('protests'), 'geoProtests'),
      helpItem(label('ucdpEvents'), 'geoUcdpEvents'),
      helpItem(label('displacementFlows'), 'geoDisplacement'),
    ])}
        ${helpSection('militaryStrategic', [
      helpItem(label('militaryBases'), 'militaryBases'),
      helpItem(label('nuclearSites'), 'militaryNuclear'),
      helpItem(label('militaryActivity'), 'militaryActivity'),
    ])}
        ${helpSection('infrastructure', [
      helpItem(label('pipelines'), 'infraPipelinesFull'),
      helpItem(label('internetOutages'), 'infraOutages'),
      helpItem(label('aiDataCenters'), 'infraDatacentersFull'),
      helpItem(label('cyberThreats'), 'infraCyberThreats'),
    ])}
        ${helpSection('transport', [
      helpItem(label('shipTraffic'), 'transportShipping'),
      helpItem(label('tradeRoutes'), 'tradeRoutes'),
      helpItem(label('flightDelays'), 'transportDelays'),
      helpItem(label('notamAirspace'), 'notamAirspace'),
    ])}
        ${helpSection('naturalEconomic', [
      helpItem(label('no2Activity'), 'no2Activity'),
      helpItem(label('naturalEvents'), 'naturalEventsFull'),
      helpItem(label('fires'), 'firesFull'),
      helpItem(label('weatherAlerts'), 'weatherAlerts'),
      helpItem(label('climateAnomalies'), 'climateAnomalies'),
      helpItem(label('reservoirLevels'), 'reservoirLevels'),
      helpItem(label('economicCenters'), 'economicCenters'),
      helpItem(label('criticalMinerals'), 'mineralsFull'),
    ])}
        ${helpSection('overlays', [
      helpItem(staticLabel('countries'), 'countriesOverlay'),
      helpItem(label('strategicWaterways'), 'waterwaysLabels'),
    ])}
      </div>
    `;

    setTrustedHtml(popup, trustedHtml(SITE_VARIANT === 'finance'
        ? financeHelpContent
        : fullHelpContent, "legacy direct innerHTML migration"));

    popup.querySelector('.layer-help-close')?.addEventListener('click', () => popup.remove());

    // Prevent scroll events from propagating to map
    const content = popup.querySelector('.layer-help-content');
    if (content) {
      content.addEventListener('wheel', (e) => e.stopPropagation(), { passive: false });
      content.addEventListener('touchmove', (e) => e.stopPropagation(), { passive: false });
    }

    // Close on click outside
    setTimeout(() => {
      const closeHandler = (e: MouseEvent) => {
        if (!popup.contains(e.target as Node)) {
          popup.remove();
          document.removeEventListener('click', closeHandler);
        }
      };
      document.addEventListener('click', closeHandler);
    }, 100);

    this.container.appendChild(popup);
  }

  private createLegend(): void {
    const legend = document.createElement('div');
    legend.className = 'map-legend deckgl-legend';

    // Point markers carry their Layers-menu glyph on the map (#10139), so this
    // legend only explains colour scales and status levels the glyph cannot:
    // hotspot alert levels, disease alert levels, zone fills
    // and line colours. It shows only entries for active layers and hides
    // itself when none apply.
    // SVG shapes for different marker types
    const shapes = {
      circle: (color: string) => `<svg width="12" height="12" viewBox="0 0 12 12"><circle cx="6" cy="6" r="5" fill="${color}"/></svg>`,
      triangle: (color: string) => `<svg width="12" height="12" viewBox="0 0 12 12"><polygon points="6,1 11,10 1,10" fill="${color}"/></svg>`,
      square: (color: string) => `<svg width="12" height="12" viewBox="0 0 12 12"><rect x="1" y="1" width="10" height="10" rx="1" fill="${color}"/></svg>`,
      hexagon: (color: string) => `<svg width="12" height="12" viewBox="0 0 12 12"><polygon points="6,1 10.5,3.5 10.5,8.5 6,11 1.5,8.5 1.5,3.5" fill="${color}"/></svg>`,
    };

    const isLight = getCurrentTheme() === 'light';
    const legendItems: { shape: string; label: string; layerKey: keyof MapLayers }[] = SITE_VARIANT === 'finance'
        ? [
          { shape: shapes.circle('rgb(231, 76, 60)'), label: t('components.deckgl.legend.diseaseAlert'), layerKey: 'diseaseOutbreaks' },
          { shape: shapes.circle('rgb(230, 126, 34)'), label: t('components.deckgl.legend.diseaseWarning'), layerKey: 'diseaseOutbreaks' },
          { shape: shapes.circle('rgb(241, 196, 15)'), label: t('components.deckgl.legend.diseaseWatch'), layerKey: 'diseaseOutbreaks' },
        ]
        : SITE_VARIANT === 'commodity'
            ? [
              { shape: shapes.circle('rgb(255, 150, 50)'), label: t('components.deckgl.legend.pipeline'), layerKey: 'pipelines' },
              { shape: shapes.circle('rgb(231, 76, 60)'), label: t('components.deckgl.legend.diseaseAlert'), layerKey: 'diseaseOutbreaks' },
              { shape: shapes.circle('rgb(230, 126, 34)'), label: t('components.deckgl.legend.diseaseWarning'), layerKey: 'diseaseOutbreaks' },
              { shape: shapes.circle('rgb(241, 196, 15)'), label: t('components.deckgl.legend.diseaseWatch'), layerKey: 'diseaseOutbreaks' },
            ]
            : [
              { shape: shapes.circle('rgb(255, 68, 68)'), label: t('components.deckgl.legend.highAlert'), layerKey: 'hotspots' },
              { shape: shapes.circle('rgb(255, 165, 0)'), label: t('components.deckgl.legend.elevated'), layerKey: 'hotspots' },
              { shape: shapes.circle(isLight ? 'rgb(180, 120, 0)' : 'rgb(255, 255, 0)'), label: t('components.deckgl.legend.monitoring'), layerKey: 'hotspots' },
              { shape: shapes.circle('rgb(255, 100, 100)'), label: t('components.deckgl.legend.conflict'), layerKey: 'conflicts' },
              { shape: shapes.circle('rgb(231, 76, 60)'), label: t('components.deckgl.legend.diseaseAlert'), layerKey: 'diseaseOutbreaks' },
              { shape: shapes.circle('rgb(230, 126, 34)'), label: t('components.deckgl.legend.diseaseWarning'), layerKey: 'diseaseOutbreaks' },
              { shape: shapes.circle('rgb(241, 196, 15)'), label: t('components.deckgl.legend.diseaseWatch'), layerKey: 'diseaseOutbreaks' },
            ];

    setTrustedHtml(legend, trustedHtml(`
      <span class="legend-label-title">${t('components.deckgl.legend.title')}</span>
      ${legendItems.map(({ shape, label, layerKey }) => `<span class="legend-item" data-layer="${layerKey}">${shape}<span class="legend-label">${label}</span></span>`).join('')}
    `, "legacy direct innerHTML migration"));

    // CII choropleth gradient legend (shown when layer is active)
    const ciiLegend = document.createElement('div');
    ciiLegend.className = 'cii-choropleth-legend';
    ciiLegend.id = 'ciiChoroplethLegend';
    ciiLegend.style.display = this.state.layers.ciiChoropleth ? 'block' : 'none';
    setTrustedHtml(ciiLegend, trustedHtml(`
      <span class="legend-label-title" style="font-size:calc(9px * var(--wm-panel-effective-scale, 1));letter-spacing:0.5px;">INSTABILITY SCALE</span>
      <div style="display:flex;align-items:center;gap:2px;margin-top:2px;">
        <div style="width:100%;height:8px;border-radius:3px;background:linear-gradient(to right,#28b33e,#dcc030,#e87425,#dc2626,#7f1d1d);"></div>
      </div>
      <div style="display:flex;justify-content:space-between;font-size:calc(8px * var(--wm-panel-effective-scale, 1));opacity:0.7;margin-top:1px;">
        <span>0</span><span>31</span><span>51</span><span>66</span><span>81</span><span>100</span>
      </div>
    `, "legacy direct innerHTML migration"));
    legend.appendChild(ciiLegend);

    // NO2 activity legend with the NASA credit wherever the
    // data is shown; visible only while the layer is on.
    const no2Legend = document.createElement('div');
    no2Legend.className = 'no2-activity-legend';
    no2Legend.id = 'no2ActivityLegend';
    no2Legend.style.display = this.state.layers.no2Activity ? 'block' : 'none';
    const no2Swatch = (state: keyof typeof NO2_ACTIVITY_COLORS) => shapes.square(`rgb(${NO2_ACTIVITY_COLORS[state].join(', ')})`);
    setTrustedHtml(no2Legend, trustedHtml(`
      <span class="legend-label-title" style="font-size:calc(9px * var(--wm-panel-effective-scale, 1));letter-spacing:0.5px;">${t('components.deckgl.layers.no2Activity').toUpperCase()}</span>
      ${NO2_ACTIVITY_LEGEND.map(({ state, label }) => `<span class="legend-item">${no2Swatch(state)}<span class="legend-label">${label}</span></span>`).join('')}
      <div class="no2-activity-credit" style="font-size:calc(8px * var(--wm-panel-effective-scale, 1));opacity:0.7;margin-top:2px;">${escapeHtml(this.no2Activity?.attribution ?? 'NASA OMI/Aura OMNO2d (GES DISC)')}</div>
    `, "legacy direct innerHTML migration"));
    legend.appendChild(no2Legend);

    this.container.appendChild(legend);
    this.controlDisclosureCleanups.push(bindMapControlDisclosure(this.container, legend, 'legend', t('components.deckgl.legend.title')));
    this.updateLegend();
  }

  private updateLegend(): void {
    let visibleEntries = 0;
    this.container.querySelectorAll<HTMLElement>('.legend-item[data-layer]').forEach(item => {
      const layerKey = item.dataset.layer;
      if (!layerKey || !(layerKey in this.state.layers)) return;
      const active = Boolean(this.state.layers[layerKey as keyof MapLayers]);
      item.style.display = active ? '' : 'none';
      if (active) visibleEntries++;
    });
    const ciiLegend = this.container.querySelector<HTMLElement>('#ciiChoroplethLegend');
    if (ciiLegend) {
      ciiLegend.style.display = this.state.layers.ciiChoropleth ? 'block' : 'none';
    }
    const no2Legend = this.container.querySelector<HTMLElement>('#no2ActivityLegend');
    if (no2Legend) {
      no2Legend.style.display = this.state.layers.no2Activity ? 'block' : 'none';
      const credit = no2Legend.querySelector<HTMLElement>('.no2-activity-credit');
      if (credit && this.no2Activity?.attribution) credit.textContent = this.no2Activity.attribution;
    }
    if (this.state.layers.ciiChoropleth) visibleEntries++;
    if (this.state.layers.no2Activity) visibleEntries++;
    // A bare "Legend" title over nothing reads as a broken, partial list.
    const legend = this.container.querySelector<HTMLElement>('.deckgl-legend');
    if (legend) legend.hidden = visibleEntries === 0;
  }

  // Public API methods (matching MapComponent interface)
  public render(): void {
    if (this.renderPaused) {
      this.renderPending = true;
      return;
    }
    if (this.renderRafId !== null) {
      cancelAnimationFrame(this.renderRafId);
    }
    this.renderRafId = requestAnimationFrame(() => {
      this.renderRafId = null;
      this.updateLayers();
    });
  }

  public setRenderPaused(paused: boolean): void {
    if (this.renderPaused === paused) return;
    this.renderPaused = paused;
    if (paused) {
      if (this.renderRafId !== null) {
        cancelAnimationFrame(this.renderRafId);
        this.renderRafId = null;
        this.renderPending = true;
      }
      this.stopPulseAnimation();
      this.stopTradeAnimation();
      this.syncWorldPulse();
      return;
    }

    this.syncPulseAnimation();
    this.syncWorldPulse();
    if (this.state.layers.tradeRoutes) this.startTradeAnimation();
    if (!paused && this.renderPending) {
      this.renderPending = false;
      this.render();
    }
  }

  private updateLayers(deferred = false): void {
    if (this.renderPaused || this.webglLost || !this.maplibreMap) return;
    const startTime = performance.now();
    let jsBuild = 0;
    let layerCount = 0;
    try {
      const buildStart = performance.now();
      // Immediate pass defers heavy data (deferHeavy=true); the gate's deferred
      // pass (deferred=true) commits the real heavy data (#4558).
      if (this.worldOverviewMode !== (this.worldHiddenBasemapLayers !== null)) this.syncWorldBasemap();
      const built = this.worldOverviewMode
        ? this.worldOverviewView && this.countriesGeoJsonData
          ? buildWorldOverviewLayers(
            this.worldOverviewView,
            this.countriesGeoJsonData as unknown as GeoJSON.FeatureCollection,
            getCurrentTheme() as ThemeName,
            this.hoveredCountryIso2,
            this.worldPulse,
            this.worldTacticalReady,
          )
          : []
        : this.buildLayers(!deferred);
      jsBuild = performance.now() - buildStart;
      layerCount = built.length;
      this.deckFrameProvider.wake();
      this.committedLayers = built;
      this.deckOverlay?.setProps({ layers: built });
      if (this.worldOverviewMode) {
        const ids = built.map(deckLayerId);
        const legend = [
          ids.includes('world-overview-fill') && 'fill',
          ids.includes('world-overview-lines') && 'lines',
          ids.includes('world-overview-hotspots') && 'hotspots',
          ids.includes('world-overview-unrest-outline') && 'unrest',
          ids.some((id) => id?.startsWith('world-overview-bloc-')) && 'blocs',
        ].filter(Boolean).join(' ');
        if (this.container.dataset.worldLegend !== legend) this.container.dataset.worldLegend = legend;
      }
      recordDeckLayersDebug(built);
      if (!this.worldFirstDrawMarked && built.some((layer) => deckLayerId(layer) === 'world-overview-fill')) {
        this.worldFirstDrawMarked = true;
        this.maplibreMap.once('render', () => {
          markLcpDebug('wm:world:first-draw');
          this.scheduleWorldTactical();
        });
      }
    } catch { /* map may be mid-teardown (null.getProjection) */ }
    if (import.meta.env.DEV) {
      // Attribute a slow frame to our JS build vs deck.gl's commit (#4558).
      // Sample total BEFORE triggerRepaint() so the deckCommit bucket isolates
      // setProps tessellation and doesn't absorb the repaint-schedule cost.
      const summary = summarizeRenderTiming({ total: performance.now() - startTime, jsBuild, layerCount });
      if (summary.overBudget) console.warn(formatRenderTiming(summary));
    }
    this.maplibreMap.triggerRepaint();
    this.updateZoomHints();
  }

  private updateZoomHints(): void {
    const toggleList = this.container.querySelector('.deckgl-layer-toggles .toggle-list');
    if (!toggleList) return;
    // Mirror isLayerVisible()'s zoom source exactly so the guard key can
    // never disagree with the visibility computation it protects.
    const zoom = this.maplibreMap?.getZoom() || 2;
    // Skip the full toggle-DOM scan when neither the visibility inputs
    // (zoom, layer flags) nor the row nodes changed (#7776).
    if (!this.zoomHintGuard.shouldScan({ zoom, layers: this.state.layers }, toggleList)) return;
    for (const [key, enabled] of Object.entries(this.state.layers)) {
      const toggle = toggleList.querySelector(`.layer-toggle[data-layer="${key}"]`) as HTMLElement | null;
      if (!toggle) continue;
      const zoomHidden = !!enabled && !this.isLayerVisible(key as keyof MapLayers);
      toggle.classList.toggle('zoom-hidden', zoomHidden);
    }
    this.zoomHintGuard.markScanned({ zoom, layers: this.state.layers }, toggleList);
  }

  private markViewportMoving(target: { lat: number; lon: number; zoom: number }, fallbackMs: number): number {
    // Every concrete renderer command owns a distinct settlement generation.
    // This also catches renderer-local controls that bypass MapContainer's
    // facade token: superseding them must never make the older caller succeed.
    this.resolveViewportSettled?.(false);
    this.viewportSettledPromise = new Promise((resolve) => {
      this.resolveViewportSettled = resolve;
    });
    const generation = ++this.viewportMovementGeneration;
    this.viewportTarget = target;
    this.viewportSettleDeadline = Date.now() + 15_000;
    if (this.viewportSettleTimeoutId) clearTimeout(this.viewportSettleTimeoutId);
    // MapLibre normally resolves this through moveend. The timer only resolves
    // when the live camera actually reached the requested target; background
    // tabs may throttle animation frames while allowing timers to continue.
    this.viewportSettleTimeoutId = setTimeout(
      () => this.trySettleViewportMovement(false, generation),
      fallbackMs,
    );
    return generation;
  }

  private trySettleViewportMovement(
    finalMovementEvent = false,
    generation = this.viewportMovementGeneration,
  ): void {
    if (generation !== this.viewportMovementGeneration) return;
    if (this.destroyed) {
      this.settleViewportMovement(false, generation);
      return;
    }
    const target = this.viewportTarget;
    const center = this.maplibreMap?.getCenter();
    const zoom = this.maplibreMap?.getZoom();
    const longitudeDelta = target && center
      ? Math.abs((((center.lng - target.lon) + 540) % 360) - 180)
      : Number.POSITIVE_INFINITY;
    const atTarget = Boolean(target && center && zoom != null
      && Math.abs(center.lat - target.lat) <= 0.0001
      && longitudeDelta <= 0.0001
      && Math.abs(zoom - target.zoom) <= 0.01);
    if (!this.maplibreMap?.isMoving() && atTarget) {
      this.settleViewportMovement(true, generation);
      return;
    }
    if (finalMovementEvent && !this.maplibreMap?.isMoving()) {
      this.settleViewportMovement(false, generation);
      return;
    }
    if (Date.now() >= this.viewportSettleDeadline) {
      this.settleViewportMovement(false, generation);
      return;
    }
    this.viewportSettleTimeoutId = setTimeout(
      () => this.trySettleViewportMovement(false, generation),
      100,
    );
  }

  private settleViewportMovement(
    completed: boolean,
    generation = this.viewportMovementGeneration,
  ): void {
    if (generation !== this.viewportMovementGeneration) return;
    if (this.viewportSettleTimeoutId) {
      clearTimeout(this.viewportSettleTimeoutId);
      this.viewportSettleTimeoutId = null;
    }
    this.viewportTarget = null;
    this.viewportSettleDeadline = 0;
    this.viewportMovementGeneration++;
    const resolve = this.resolveViewportSettled;
    this.resolveViewportSettled = null;
    resolve?.(completed);
  }

  public whenViewportSettled(): Promise<boolean> {
    return this.viewportSettledPromise;
  }

  public setView(view: DeckMapView, zoom?: number): void {
    const preset = VIEW_PRESETS[view];
    if (!preset) return;
    this.state.view = view;
    // Eagerly write target zoom+center so getState()/getCenter() return the
    // correct destination before moveend fires. Without this a 250ms URL sync
    // reads the old cached zoom or an intermediate animated center and
    // overwrites URL params (e.g. ?view=mena&zoom=4 → wrong coords).
    this.state.zoom = zoom ?? preset.zoom;
    this.pendingCenter = { lat: preset.latitude, lon: preset.longitude };

    if (this.maplibreMap) {
      const viewportMovementGeneration = this.markViewportMoving({
        lat: preset.latitude,
        lon: preset.longitude,
        zoom: this.state.zoom,
      }, 1_300);
      this.maplibreMap.flyTo({
        center: [preset.longitude, preset.latitude],
        zoom: this.state.zoom,
        duration: 1000,
      }, { [VIEWPORT_MOVEMENT_EVENT_KEY]: viewportMovementGeneration });
    }

    const viewSelect = this.container.querySelector('.view-select') as HTMLSelectElement;
    if (viewSelect) viewSelect.value = view;

    this.onStateChange?.(this.getState());
  }

  public setZoom(zoom: number): void {
    this.state.zoom = zoom;
    if (this.maplibreMap) {
      this.maplibreMap.setZoom(zoom);
    }
  }

  public setCenter(lat: number, lon: number, zoom?: number, durationMs = 500): void {
    // Publish the requested destination immediately, matching setView(). This
    // keeps URL/context reads truthful even if flyTo is interrupted or its
    // moveend arrives after a programmatic caller's bounded settlement wait.
    this.pendingCenter = { lat, lon };
    if (zoom != null) this.state.zoom = zoom;
    if (this.maplibreMap) {
      const viewportMovementGeneration = this.markViewportMoving({
        lat,
        lon,
        zoom: zoom ?? this.maplibreMap.getZoom(),
      }, 800);
      this.maplibreMap.flyTo({
        center: [lon, lat],
        ...(zoom != null && { zoom }),
        duration: durationMs,
      }, { [VIEWPORT_MOVEMENT_EVENT_KEY]: viewportMovementGeneration });
    }
    this.onStateChange?.(this.getState());
  }

  public fitCountry(code: string): void {
    const bbox = getCountryBbox(code);
    if (!bbox || !this.maplibreMap) return;
    const [minLon, minLat, maxLon, maxLat] = bbox;
    this.maplibreMap.fitBounds([[minLon, minLat], [maxLon, maxLat]], {
      padding: 40,
      duration: 800,
      maxZoom: 8,
    });
  }

  /** Where (lat, lon) is drawn in client coordinates. */
  public projectToClient(lat: number, lon: number): { x: number; y: number } | null {
    const point = this.projectToScreen(lat, lon);
    if (!point || !this.maplibreMap) return null;
    const rect = this.maplibreMap.getContainer().getBoundingClientRect();
    return { x: rect.left + point.x, y: rect.top + point.y };
  }

  public getCenter(): { lat: number; lon: number } | null {
    if (this.pendingCenter) return this.pendingCenter;
    if (this.maplibreMap) {
      const center = this.maplibreMap.getCenter();
      return { lat: center.lat, lon: center.lng };
    }
    return null;
  }

  public getBbox(): string | null {
    if (!this.maplibreMap) return null;
    const b = this.maplibreMap.getBounds();
    return `${b.getWest().toFixed(4)},${b.getSouth().toFixed(4)},${b.getEast().toFixed(4)},${b.getNorth().toFixed(4)}`;
  }

  public setTimeRange(range: TimeRange): void {
    this.state.timeRange = range;
    this.rebuildProtestSupercluster();
    this.onTimeRangeChange?.(range);
    this.updateTimeSliderButtons();
    this.render(); // Debounced
  }

  public setWorldOverviewMode(on: boolean): void {
    if (this.worldOverviewMode === on) return;
    this.worldOverviewMode = on;
    if (!on) {
      delete this.container.dataset.worldLegend;
      this.setWorldEvidenceFraming(false);
    }
    this.syncOrbitalWorldCopies();
    this.syncWorldBasemap();
    this.syncWorldPulse();
    this.render();
  }

  /**
   * The first screen draws its own atlas: hide the basemap style's layers
   * (water, labels, roads) and paint the atlas ocean, keeping
   * the country-* layers that carry hover and click hit-testing. Restored when
   * the full view returns; re-applied after a style reload (theme switch).
   */
  private watchWorldBasemap(map: maplibregl.Map): void {
    this.worldHiddenBasemapLayers = null;
    map.on('style.load', () => {
      if (map !== this.maplibreMap) return;
      this.worldHiddenBasemapLayers = null;
      this.syncWorldBasemap(true);
    });
    map.on('load', () => { if (map === this.maplibreMap) this.syncWorldBasemap(true); });
  }

  private syncWorldBasemap(styleReady = false): void {
    const map = this.maplibreMap;
    if (!map) return;
    // `isStyleLoaded` also waits for basemap sources. The style-load event
    // can replace those layers before tile requests finish or fail.
    if (!styleReady && !this.worldHiddenBasemapLayers && !map.isStyleLoaded()) return;
    if (this.worldOverviewMode) {
      const background = 'world-overview-ocean';
      const ocean = getCurrentTheme() === 'dark' ? '#0b0e0d' : '#dce5e4';
      if (!map.getLayer(background)) {
        map.addLayer({ id: background, type: 'background', paint: { 'background-color': ocean } }, map.getStyle()?.layers[0]?.id);
      } else if (map.getPaintProperty(background, 'background-color') !== ocean) {
        map.setPaintProperty(background, 'background-color', ocean);
      }
      if (this.worldHiddenBasemapLayers) return;
      const hidden: string[] = [];
      for (const layer of map.getStyle()?.layers ?? []) {
        if (layer.id === background || layer.id.startsWith('country-')) continue;
        if (map.getLayoutProperty(layer.id, 'visibility') === 'none') continue;
        map.setLayoutProperty(layer.id, 'visibility', 'none');
        hidden.push(layer.id);
      }
      this.worldHiddenBasemapLayers = hidden;
    } else if (this.worldHiddenBasemapLayers) {
      if (map.getLayer('world-overview-ocean')) map.removeLayer('world-overview-ocean');
      for (const id of this.worldHiddenBasemapLayers) {
        if (map.getLayer(id)) map.setLayoutProperty(id, 'visibility', 'visible');
      }
      this.worldHiddenBasemapLayers = null;
    }
  }

  public setWorldOverview(view: WorldMapView | null): void {
    this.worldOverviewView = view;
    if (this.worldOverviewMode) this.syncWorldBasemap();
    this.syncWorldPulse();
    this.render();
  }

  private syncWorldPulse(): void {
    const shouldRun = this.worldOverviewMode && !!this.worldOverviewView?.hotspots.length &&
      !document.hidden && !this.renderPaused && !this.worldReducedMotion.matches;
    if (!shouldRun) {
      if (this.worldPulseRaf !== null) cancelAnimationFrame(this.worldPulseRaf);
      this.worldPulseRaf = null;
      return;
    }
    if (this.worldPulseRaf !== null) return;
    const tick = (timestamp: number): void => {
      this.worldPulseRaf = null;
      if (!(this.worldOverviewMode && this.worldOverviewView?.hotspots.length && !document.hidden && !this.renderPaused && !this.worldReducedMotion.matches)) return;
      if (timestamp - this.worldPulseLastUpdate >= 100) {
        this.worldPulseLastUpdate = timestamp;
        this.worldPulse = (timestamp % 2400) / 2400;
        this.swapWorldHotspotLayer();
      }
      this.worldPulseRaf = requestAnimationFrame(tick);
    };
    this.worldPulseRaf = requestAnimationFrame(tick);
  }

  private scheduleWorldTactical(): void {
    if (this.worldTacticalReady || this.worldTacticalIdle !== null) return;
    const ready = (): void => {
      this.worldTacticalIdle = null;
      if (this.destroyed) return;
      this.worldTacticalReady = true;
      this.render();
    };
    const idle = window.requestIdleCallback as ((cb: IdleRequestCallback, opts?: IdleRequestOptions) => number) | undefined;
    this.worldTacticalIdle = idle ? idle(ready, { timeout: 2000 }) : window.setTimeout(ready, 1200);
  }
  /** Pulse tick: replace only the hotspot ring layer in the committed stack (no full rebuild). */
  private swapWorldHotspotLayer(): void {
    const view = this.worldOverviewView;
    const layers = this.committedLayers;
    const at = layers?.findIndex((layer) => deckLayerId(layer) === 'world-overview-hotspots') ?? -1;
    if (!view || !layers || at < 0 || !this.deckOverlay || this.renderPaused || this.webglLost) return;
    const next = buildWorldHotspotLayer(view, getCurrentTheme() as ThemeName, this.worldPulse);
    if (!next) return;
    const updated = layers.slice();
    updated[at] = next;
    this.committedLayers = updated;
    this.deckFrameProvider.wake();
    this.deckOverlay.setProps({ layers: updated });
    this.maplibreMap?.triggerRepaint();
  }

  private installWorldPulseListeners(): void {
    document.addEventListener('visibilitychange', this.worldPulseEnvironmentChanged);
    this.worldReducedMotion.addEventListener('change', this.worldPulseEnvironmentChanged);
  }

  private removeWorldPulseListeners(): void {
    document.removeEventListener('visibilitychange', this.worldPulseEnvironmentChanged);
    this.worldReducedMotion.removeEventListener('change', this.worldPulseEnvironmentChanged);
  }

  public onWorldLineClicked(cb: (lineId: string) => void): void {
    this.worldLineClickCallback = cb;
    window.removeEventListener('wm:world-line-click', this.worldLineClickListener);
    window.addEventListener('wm:world-line-click', this.worldLineClickListener);
  }

  public zoomBy(delta: number): void {
    if (!this.maplibreMap || !Number.isFinite(delta)) return;
    this.maplibreMap.setZoom(Math.max(0, Math.min(22, this.maplibreMap.getZoom() + delta)));
  }

  public resetWorldView(): void {
    this.state.view = 'global';
    this.syncOrbitalWorldCopies();
    this.fitFocusBounds({
      west: -179.9, east: 179.9, south: -72, north: 78,
      lonSpan: 359.8, latSpan: 150, center: { lon: 0, lat: 3 },
    }, VIEW_PRESETS.global.zoom, { left: 0, right: 0, top: 8, bottom: 8 }, 0);
  }

  public getTimeRange(): TimeRange {
    return this.state.timeRange;
  }

  public setLayers(layers: MapLayers): void {
    const prevCyber = this.state.layers.cyberThreats;
    const prevBases = this.state.layers.bases;
    this.state.layers = { ...layers };
    if (!this.state.layers.military) this.clearFlightTrails();
    this.manageAircraftTimer(this.state.layers.flights);
    if (this.state.layers.bases && !prevBases) this.debouncedFetchBases();
    if (this.state.layers.cyberThreats && !prevCyber && !this.aptGroupsLoaded) this.loadAptGroups();
    this.render(); // Debounced
    this.updateLegend();

    Object.entries(this.state.layers).forEach(([key, value]) => {
      const toggle = this.container.querySelector(`.layer-toggle[data-layer="${key}"] input`) as HTMLInputElement;
      if (toggle) toggle.checked = value;
    });
    this.enforceLayerLimit({ notify: false });
    this.updateLayerGroupCounts();
  }

  public getState(): DeckMapState {
    return {
      ...this.state,
      pan: { ...this.state.pan },
      layers: { ...this.state.layers },
    };
  }

  // Zoom controls - public for external access
  public zoomIn(): void {
    if (this.maplibreMap) {
      this.maplibreMap.zoomIn();
    }
  }

  public zoomOut(): void {
    if (this.maplibreMap) {
      this.maplibreMap.zoomOut();
    }
  }

  private resetView(): void {
    this.setView('global');
  }

  private createUcdpEventsLayer(events: UcdpGeoEvent[]): ScatterplotLayer<UcdpGeoEvent> {
    return new ScatterplotLayer<UcdpGeoEvent>({
      id: 'ucdp-events-layer',
      data: events,
      getPosition: (d) => [d.longitude, d.latitude],
      getRadius: (d) => Math.max(4000, Math.sqrt(d.deaths_best || 1) * 3000),
      getFillColor: (d) => {
        switch (d.type_of_violence) {
          case 'state-based': return COLORS.ucdpStateBased;
          case 'non-state': return COLORS.ucdpNonState;
          case 'one-sided': return COLORS.ucdpOneSided;
          default: return COLORS.ucdpStateBased;
        }
      },
      radiusMinPixels: 3,
      radiusMaxPixels: 20,
      pickable: false,
    });
  }

  private createDisplacementArcsLayer(): ArcLayer<DisplacementFlow> {
    const withCoords = this.displacementFlows.filter(f => f.originLat != null && f.asylumLat != null);
    const top50 = withCoords.slice(0, 50);
    const maxCount = Math.max(1, ...top50.map(f => f.refugees));
    return new ArcLayer<DisplacementFlow>({
      id: 'displacement-arcs-layer',
      data: top50,
      getSourcePosition: (d) => [d.originLon!, d.originLat!],
      getTargetPosition: (d) => [d.asylumLon!, d.asylumLat!],
      getSourceColor: getCurrentTheme() === 'light' ? [50, 80, 180, 220] : [100, 150, 255, 180],
      getTargetColor: getCurrentTheme() === 'light' ? [20, 150, 100, 220] : [100, 255, 200, 180],
      getWidth: (d) => Math.max(1, (d.refugees / maxCount) * 8),
      widthMinPixels: 1,
      widthMaxPixels: 8,
      pickable: false,
    });
  }

  // UNHCR people who crossed into each receiving country. Area scales with the
  // count; an accelerating country gets a thicker ring.
  private createCrossBorderPointsLayer(points: CrossBorderPoint[], deaths = false): ScatterplotLayer<CrossBorderPoint> {
    const light = getCurrentTheme() === 'light';
    const fill = (d: CrossBorderPoint): [number, number, number, number] => {
      if (deaths) return [230, 70, 70, 180];
      if (d.changePct !== undefined) return d.changePct >= 0 ? [240, 100, 60, 140] : [60, 180, 150, 140];
      if (d.kind === 'return') return light ? [30, 130, 80, 110] : [80, 210, 140, 100];
      if (d.kind === 'arrival') return light ? [20, 110, 170, 120] : [70, 180, 240, 110];
      return light ? [120, 60, 170, 110] : [180, 130, 255, 100];
    };
    return new ScatterplotLayer<CrossBorderPoint>({
      id: deaths ? 'cross-border-deaths-layer' : 'cross-border-points-layer',
      data: points,
      getPosition: (d) => [d.lon, d.lat],
      getRadius: (d) => Math.sqrt(d.individuals) * 70,
      radiusMinPixels: 4,
      radiusMaxPixels: 46,
      getFillColor: fill,
      getLineColor: (d) => (d.accelerating ? [255, 70, 70, 240] : light ? [60, 60, 60, 160] : [230, 230, 240, 160]),
      getLineWidth: (d) => (d.accelerating ? 3 : 1),
      lineWidthUnits: 'pixels',
      stroked: true,
      pickable: true,
    });
  }

  // IOM DTM internally displaced people by region. Area scales with the count.
  private createInternalDisplacementRegionsLayer(regions: InternalDisplacementRegion[]): ScatterplotLayer<InternalDisplacementRegion> {
    const light = getCurrentTheme() === 'light';
    return new ScatterplotLayer<InternalDisplacementRegion>({
      id: 'internal-displacement-regions-layer',
      data: regions,
      getPosition: (d) => [d.lon, d.lat],
      getRadius: (d) => Math.sqrt(d.idps) * 60,
      radiusMinPixels: 3,
      radiusMaxPixels: 40,
      getFillColor: light ? [190, 90, 20, 120] : [255, 150, 60, 110],
      getLineColor: light ? [150, 60, 10, 220] : [255, 190, 120, 200],
      stroked: true,
      lineWidthMinPixels: 1,
      pickable: true,
    });
  }

  private createInternalDisplacementRoutesLayer(routes: InternalDisplacementRoute[]): ArcLayer<InternalDisplacementRoute> {
    const top = routes.slice(0, 150);
    const maxCount = Math.max(1, ...top.map((d) => d.idps));
    const light = getCurrentTheme() === 'light';
    return new ArcLayer<InternalDisplacementRoute>({
      id: 'internal-displacement-routes-layer',
      data: top,
      getSourcePosition: (d) => [d.originLon, d.originLat],
      getTargetPosition: (d) => [d.destinationLon, d.destinationLat],
      getSourceColor: light ? [150, 60, 10, 200] : [255, 190, 120, 170],
      getTargetColor: light ? [190, 90, 20, 230] : [255, 120, 40, 210],
      getWidth: (d) => Math.max(1, (d.idps / maxCount) * 6),
      widthMinPixels: 1,
      widthMaxPixels: 6,
      pickable: true,
    });
  }

  private createClimateHeatmapLayer(): ScatterplotLayer<ClimateAnomaly> {
    return new ScatterplotLayer<ClimateAnomaly>({
      id: 'climate-heatmap-layer',
      data: this.climateAnomalies,
      getPosition: (d) => [d.lon, d.lat],
      getRadius: (d) => 14_000 + Math.min(80_000, (Math.abs(d.tempDelta) + Math.abs(d.precipDelta) * 0.1) * 18_000),
      getFillColor: (d) => {
        const weight = Math.abs(d.tempDelta) + Math.abs(d.precipDelta) * 0.1;
        if (weight >= 4) return [255, 50, 50, 120] as [number, number, number, number];
        if (weight >= 2.5) return [255, 140, 50, 110] as [number, number, number, number];
        if (weight >= 1.25) return [255, 220, 80, 95] as [number, number, number, number];
        return [100, 200, 255, 85] as [number, number, number, number];
      },
      radiusMinPixels: 12,
      radiusMaxPixels: 72,
      stroked: false,
      pickable: false,
    });
  }

  private tradeRoutePalette(): Record<'active' | 'disrupted' | 'highRisk' | 'scenario', [number, number, number, number]> {
    const light = getCurrentTheme() === 'light';
    return {
      active: light ? [30, 100, 180, 200] : [100, 200, 255, 160],
      disrupted: light ? [200, 40, 40, 220] : [255, 80, 80, 200],
      highRisk: light ? [200, 140, 20, 200] : [255, 180, 50, 180],
      scenario: light ? [220, 100, 20, 230] : [255, 140, 50, 210],
    };
  }

  private createTradeRoutesLayer(): ArcLayer<TradeRouteSegment> {
    const { active, disrupted, highRisk, scenario } = this.tradeRoutePalette();
    const colorFor = (status: string): [number, number, number, number] =>
      status === 'disrupted' ? disrupted : status === 'high_risk' ? highRisk : active;

    // When a scenario is active, override colors for routes that transit disrupted chokepoints.
    // ROUTE_WAYPOINTS_MAP is module-level so getColor() is O(1) per segment instead of O(n) per frame.
    const scenarioDisrupted = this.scenarioState
      ? new Set(this.scenarioState.disruptedChokepointIds)
      : null;

    const hlActive = this.highlightedRouteIds.size > 0 || Boolean(this.highlightedLane);
    const hlIds = this.highlightedRouteIds;

    const dimColor = (c: [number, number, number, number]): [number, number, number, number] =>
      [c[0], c[1], c[2], 40];

    const getColor = (d: TradeRouteSegment): [number, number, number, number] => {
      let base: [number, number, number, number];
      if (scenarioDisrupted && scenarioDisrupted.size > 0) {
        const waypoints = ROUTE_WAYPOINTS_MAP.get(d.routeId);
        if (waypoints && waypoints.some(wp => scenarioDisrupted.has(wp))) {
          base = scenario;
        } else {
          base = colorFor(d.status);
        }
      } else {
        base = colorFor(d.status);
      }
      if (hlActive && !hlIds.has(d.routeId)) return dimColor(base);
      return base;
    };

    return new ArcLayer<TradeRouteSegment>({
      id: 'trade-routes-layer',
      data: this.tradeRouteSegments,
      getSourcePosition: (d) => d.sourcePosition,
      getTargetPosition: (d) => d.targetPosition,
      getSourceColor: getColor,
      getTargetColor: getColor,
      getWidth: (d) => {
        if (hlActive && hlIds.has(d.routeId)) return 6;
        return d.category === 'energy' ? 3 : 2;
      },
      widthMinPixels: 1,
      widthMaxPixels: 8,
      greatCircle: true,
      pickable: true,
    });
  }

  private buildTradeTrips(): void {
    const activeColor: [number, number, number, number] = [100, 200, 255, 140];
    const disruptedColor: [number, number, number, number] = [255, 80, 80, 180];
    const highRiskColor: [number, number, number, number] = [255, 180, 50, 160];
    const scenarioColor: [number, number, number, number] = [255, 140, 50, 170];

    const scenarioDisrupted = this.scenarioState
      ? new Set(this.scenarioState.disruptedChokepointIds)
      : null;

    const hlActive = this.highlightedRouteIds.size > 0 || Boolean(this.highlightedLane);
    const hlIds = this.highlightedRouteIds;

    const colorForRoute = (routeId: string, status: string): [number, number, number, number] => {
      let base: [number, number, number, number];
      if (scenarioDisrupted && scenarioDisrupted.size > 0) {
        const waypoints = ROUTE_WAYPOINTS_MAP.get(routeId);
        if (waypoints && waypoints.some(wp => scenarioDisrupted.has(wp))) {
          base = scenarioColor;
        } else {
          base = status === 'disrupted' ? disruptedColor : status === 'high_risk' ? highRiskColor : activeColor;
        }
      } else {
        base = status === 'disrupted' ? disruptedColor : status === 'high_risk' ? highRiskColor : activeColor;
      }
      if (hlActive && !hlIds.has(routeId)) return [base[0], base[1], base[2], 40];
      return base;
    };

    const widthFor = (category: string): number =>
      category === 'energy' ? 4 : category === 'container' ? 2.5 : 2;

    const routeGroups = new Map<string, TradeRouteSegment[]>();
    for (const seg of this.tradeRouteSegments) {
      const existing = routeGroups.get(seg.routeId);
      if (existing) existing.push(seg);
      else routeGroups.set(seg.routeId, [seg]);
    }

    const trips: TripData[] = [];
    for (const [, segments] of routeGroups) {
      const sorted = segments.sort((a, b) => a.segmentIndex - b.segmentIndex);
      const fullPath: [number, number][] = [];
      for (let i = 0; i < sorted.length; i++) {
        const seg = sorted[i]!;
        const arcPoints = interpolateGreatCircle(
          seg.sourcePosition,
          seg.targetPosition,
          TRADE_GC_INTERPOLATION_POINTS,
        );
        if (i === 0) {
          fullPath.push(...arcPoints);
        } else {
          fullPath.push(...arcPoints.slice(1));
        }
      }

      const first = sorted[0]!;

      trips.push({
        path: fullPath,
        phase: stableTradeRoutePhase(first.routeId),
        color: colorForRoute(first.routeId, first.status),
        width: widthFor(first.category),
      });
    }
    this.tradeTrips = trips;
  }

  private createTradeRouteTripsLayer(): ScatterplotLayer<TripData> | null {
    if (this.prefersReducedTradeMotion()) return null;

    if (this.tradeTrips.length === 0) this.buildTradeTrips();

    return new ScatterplotLayer<TripData>({
      id: 'trade-route-trips-layer',
      data: this.tradeTrips,
      getPosition: (d: TripData) => positionAlongPath(
        d.path,
        ((this.tradeAnimationTime + d.phase) % TRADE_ANIMATION_CYCLE) / TRADE_ANIMATION_CYCLE,
      ),
      // deck.gl preserves layer state by id across new layer instances; the
      // accessor closes over animation time, so this trigger keeps positions live.
      updateTriggers: { getPosition: [this.tradeAnimationTime] },
      getFillColor: (d: TripData) => d.color,
      getRadius: (d: TripData) => d.width * 20_000,
      radiusMinPixels: 3,
      radiusMaxPixels: 9,
      pickable: false,
    });
  }

  private prefersReducedTradeMotion(): boolean {
    return this.tradeReducedMotionMedia?.matches ?? window.matchMedia(PREFERS_REDUCED_MOTION_QUERY).matches;
  }

  private startTradeAnimation(): void {
    if (this.tradeAnimationFrame !== null) return;
    if (this.renderPaused || this.prefersReducedTradeMotion()) return;

    let lastTime = performance.now();
    const animate = (now: number) => {
      if (this.destroyed) {
        this.tradeAnimationFrame = null;
        return;
      }
      const delta = Math.min(now - lastTime, TRADE_ANIMATION_MAX_DELTA_MS);
      lastTime = now;
      this.tradeAnimationTime = (this.tradeAnimationTime + delta * TRADE_ANIMATION_SPEED) % TRADE_ANIMATION_CYCLE;
      this.tradeAnimationFrame = requestAnimationFrame(animate);
      this.tradeAnimationFrameCount++;
      // Skip this decorative rebuild when input is queued so the pending
      // interaction handler runs sooner (#5042 U2). Frame-predictive and
      // discrete-only; graceful no-op where isInputPending is unsupported.
      if (shouldRenderTradeAnimationFrame(this.tradeAnimationFrameCount, isInputPending)) this.render();
    };
    this.tradeAnimationFrame = requestAnimationFrame(animate);
  }

  private stopTradeAnimation(): void {
    if (this.tradeAnimationFrame !== null) {
      cancelAnimationFrame(this.tradeAnimationFrame);
      this.tradeAnimationFrame = null;
    }
    // Reset so the every-other-frame render gate restarts at a deterministic
    // parity; otherwise a stop/start cycle can delay the first repaint a frame.
    this.tradeAnimationFrameCount = 0;
  }

  private createTradeChokepointsLayer(): ScatterplotLayer {
    const routeWaypointIds = new Set<string>();
    for (const seg of this.tradeRouteSegments) {
      const waypoints = ROUTE_WAYPOINTS_MAP.get(seg.routeId);
      if (waypoints) for (const wp of waypoints) routeWaypointIds.add(wp);
    }
    const chokepoints = STRATEGIC_WATERWAYS.filter(w => routeWaypointIds.has(w.id));
    const isLight = getCurrentTheme() === 'light';

    return new ScatterplotLayer({
      id: 'trade-chokepoints-layer',
      data: chokepoints,
      getPosition: (d: { lon: number; lat: number }) => [d.lon, d.lat],
      getFillColor: isLight ? [200, 140, 20, 200] : [255, 180, 50, 180],
      getLineColor: isLight ? [100, 70, 10, 255] : [255, 220, 120, 255],
      getRadius: 30000,
      stroked: true,
      lineWidthMinPixels: 1,
      radiusMinPixels: 4,
      radiusMaxPixels: 12,
      pickable: false,
    });
  }

  private rebuildHighlightedMarkers(): void {
    const cpIds = new Set<string>(this.highlightedLane?.chokepointIds ?? []);
    for (const routeId of this.highlightedRouteIds) {
      const waypoints = ROUTE_WAYPOINTS_MAP.get(routeId);
      if (waypoints) for (const wp of waypoints) cpIds.add(wp);
    }
    if (cpIds.size === 0) { this.highlightedMarkers = []; return; }
    this.highlightedMarkers = STRATEGIC_WATERWAYS
      .filter(w => cpIds.has(w.id))
      .map(w => {
        const score = this.storedChokepointData?.chokepoints?.find(cp => cp.id === w.id)?.disruptionScore ?? 0;
        return { id: w.id, lon: w.lon, lat: w.lat, name: w.name, score };
      });
  }

  private createHighlightedChokepointMarkers(): ScatterplotLayer | null {
    if (this.highlightedMarkers.length === 0) return null;

    const pulse = Math.sin(this.tradeAnimationTime * CHOKEPOINT_PULSE_FREQ) * CHOKEPOINT_PULSE_AMP + 1;

    return new ScatterplotLayer({
      id: 'highlighted-chokepoint-markers',
      data: this.highlightedMarkers,
      getPosition: (d: HighlightedMarker) => [d.lon, d.lat],
      getRadius: (d: HighlightedMarker) => (d.score >= 70 ? 12000 : d.score > 30 ? 10000 : 8000) * pulse,
      getFillColor: (d: HighlightedMarker) => d.score >= 70
        ? [255, 60, 60, 180] as [number, number, number, number]
        : d.score > 30
          ? [255, 180, 50, 160] as [number, number, number, number]
          : [60, 200, 120, 140] as [number, number, number, number],
      radiusUnits: 'meters' as const,
      pickable: false,
      stroked: true,
      getLineColor: (d: HighlightedMarker) => d.score >= 70
        ? [255, 80, 80, 255] as [number, number, number, number]
        : d.score > 30
          ? [255, 200, 80, 255] as [number, number, number, number]
          : [80, 220, 140, 255] as [number, number, number, number],
      getLineWidth: 2,
      lineWidthUnits: 'pixels' as const,
      updateTriggers: {
        getRadius: [this.tradeAnimationTime],
        getFillColor: [this.storedChokepointData],
      },
    });
  }

  /** The route explorer's lane: only the part of its route between the two countries. */
  private createHighlightedLaneLayer(): ArcLayer<BypassArcDatum> | null {
    const lane = this.highlightedLane;
    if (!lane || lane.path.length < 2) return null;
    const { active, disrupted, highRisk, scenario } = this.tradeRoutePalette();
    // Same rules as the route arcs (refreshTradeRouteStatus, setScenarioState),
    // applied to the lane's own chokepoints only: a disruption past the
    // destination does not color a lane that never reaches it.
    const scores = new Map((this.storedChokepointData?.chokepoints ?? []).map((cp) => [cp.id, cp.disruptionScore ?? 0]));
    const maxScore = lane.chokepointIds.reduce((max, id) => Math.max(max, scores.get(id) ?? 0), 0);
    const scenarioHit = (this.scenarioState?.disruptedChokepointIds ?? []).some((id) => lane.chokepointIds.includes(id));
    const color = scenarioHit
      ? scenario
      : maxScore >= 70 ? disrupted : maxScore > 30 ? highRisk : active;
    const legs: BypassArcDatum[] = [];
    for (let i = 1; i < lane.path.length; i++) legs.push({ source: lane.path[i - 1]!, target: lane.path[i]! });
    return new ArcLayer<BypassArcDatum>({
      id: 'highlighted-lane-layer',
      data: legs,
      getSourcePosition: (d) => d.source,
      getTargetPosition: (d) => d.target,
      getSourceColor: color,
      getTargetColor: color,
      getWidth: 6,
      widthMinPixels: 1,
      widthMaxPixels: 8,
      greatCircle: true,
      pickable: false,
    });
  }

  private createBypassArcsLayer(): ArcLayer | null {
    if (this.bypassArcData.length === 0) return null;
    return new ArcLayer({
      id: 'bypass-arcs-layer',
      data: this.bypassArcData,
      getSourcePosition: (d: BypassArcDatum) => d.source,
      getTargetPosition: (d: BypassArcDatum) => d.target,
      getSourceColor: [60, 200, 120, 160],
      getTargetColor: [60, 200, 120, 160],
      getWidth: 3,
      widthMinPixels: 2,
      greatCircle: true,
      pickable: false,
    });
  }

  private createChinaCorridorSelectionLayers(
    overlay: ChinaCorridorOverlayProjection,
  ): [PolygonLayer, ScatterplotLayer] {
    return [
      new PolygonLayer({
        id: `china-corridor-boundary-${overlay.id}`,
        data: [{ polygon: overlay.polygon }],
        getPolygon: (item: { polygon: [number, number][] }) => item.polygon,
        filled: true,
        stroked: true,
        getFillColor: [40, 165, 220, 35],
        getLineColor: [40, 190, 240, 230],
        getLineWidth: 2,
        lineWidthUnits: 'pixels' as const,
        pickable: false,
      }),
      new ScatterplotLayer({
        id: `china-corridor-nodes-${overlay.id}`,
        data: overlay.nodes,
        getPosition: (item: { position: [number, number] }) => item.position,
        getFillColor: [255, 190, 70, 220],
        getLineColor: [20, 30, 40, 230],
        getRadius: 5,
        radiusUnits: 'pixels' as const,
        lineWidthUnits: 'pixels' as const,
        getLineWidth: 1,
        stroked: true,
        pickable: false,
      }),
    ];
  }

  // Data setters - all use render() for debouncing
  public setEarthquakes(earthquakes: Earthquake[]): void {
    this.earthquakes = earthquakes;
    this.render();
  }

  public setWeatherAlerts(alerts: WeatherAlert[]): void {
    this.weatherAlerts = alerts;
    this.render();
  }

  public setOutages(outages: InternetOutage[]): void {
    this.outages = outages;
    this.render();
  }

  public setTrafficAnomalies(anomalies: ProtoTrafficAnomaly[]): void {
    this.trafficAnomalies = anomalies;
    this.render();
  }

  public setDdosLocations(hits: DdosLocationHit[]): void {
    this.ddosLocations = hits;
    this.render();
  }

  public setCyberThreats(threats: CyberThreat[]): void {
    this.cyberThreats = threats;
    this.render();
  }

  public setIranEvents(events: IranEvent[]): void {
    this.iranEvents = events;
    this.render();
  }

  public setAisData(disruptions: AisDisruptionEvent[], density: AisDensityZone[]): void {
    this.aisDisruptions = disruptions;
    this.aisDensity = density;
    this.render();
  }

  public setRoadCameras(cameras: RoadCamera[]): void {
    this.roadCameraIndex = cameras.length > 0 ? createRoadCameraIndex(cameras) : null;
    this.render();
  }

  private createRoadCameraLayers(): Layer[] {
    const bounds = this.maplibreMap?.getBounds();
    if (!this.roadCameraIndex || !bounds) return [];
    const markers = this.roadCameraIndex.markers(
      [bounds.getWest(), bounds.getSouth(), bounds.getEast(), bounds.getNorth()],
      this.maplibreMap!.getZoom(),
    );
    const clusters = markers.filter((marker): marker is RoadCameraCluster => marker.kind === 'cluster');
    const color: [number, number, number, number] = [15, 118, 110, 225];
    return [
      new ScatterplotLayer<RoadCameraMarker>({
        id: 'road-cameras-layer',
        data: markers.filter((marker) => marker.kind === 'camera'),
        getPosition: (d) => [d.lon, d.lat],
        getRadius: 200,
        radiusMinPixels: 7,
        radiusMaxPixels: 11,
        getFillColor: color,
        stroked: true,
        getLineColor: [255, 255, 255, 220],
        lineWidthMinPixels: 1,
        pickable: true,
      }),
      new ScatterplotLayer<RoadCameraCluster>({
        id: 'road-camera-clusters-layer',
        data: clusters,
        getPosition: (d) => [d.lon, d.lat],
        getRadius: (d) => 9 + Math.min(12, Math.log2(d.count) * 1.6),
        radiusUnits: 'pixels',
        getFillColor: color,
        stroked: true,
        getLineColor: [255, 255, 255, 220],
        lineWidthMinPixels: 1,
        pickable: true,
      }),
      new TextLayer<RoadCameraCluster>({
        id: 'road-camera-clusters-count',
        data: clusters,
        getPosition: (d) => [d.lon, d.lat],
        getText: (d) => String(d.count),
        getColor: [255, 255, 255, 255],
        getSize: 11,
        fontFamily: 'system-ui, sans-serif',
        fontWeight: 700,
        pickable: false,
      }),
    ];
  }

  /**
   * A camera opens its video; several on one spot, or a cluster no zoom can split, open a list to pick from;
   * any other cluster zooms in far enough to split.
   */
  private openRoadCameraMarker(marker: RoadCameraMarker, x: number, y: number): void {
    const index = this.roadCameraIndex;
    if (!index) return;
    if (marker.kind === 'camera') {
      const shared = index.sharing(marker.camera);
      if (shared.length > 1) this.popup.show({ type: 'roadCameraCluster', data: { cameras: shared, total: shared.length }, x, y });
      else this.popup.show({ type: 'roadCamera', data: marker.camera, x, y });
      return;
    }
    const zoom = index.expansionZoom(marker.clusterId);
    if (zoom > ROAD_CAMERA_CLUSTER_MAX_ZOOM) {
      this.popup.show({ type: 'roadCameraCluster', data: { cameras: index.members(marker.clusterId, ROAD_CAMERA_LIST_LIMIT), total: marker.count }, x, y });
      return;
    }
    this.maplibreMap?.easeTo({ center: [marker.lon, marker.lat], zoom });
  }

  public setReservoirLevels(reservoirs: ReservoirLevel[]): void {
    this.reservoirLevels = reservoirs;
    this.render();
  }

  /** Fly to a reservoir and open its popup at the container centre, where the flight ends. */
  public openReservoir(reservoir: ReservoirLevel): void {
    const reveal = () => {
      if (this.destroyed || !this.maplibreMap) return;
      this.setCenter(reservoir.lat, reservoir.lon, 6);
      const { x, y } = this.getContainerCenter();
      this.popup.show({ type: 'reservoirLevel', data: reservoir, x, y });
    };
    if (this.maplibreMap) reveal();
    else void this.whenReady().then(reveal).catch(() => {});
  }

  /**
   * One dot per strategic reservoir, coloured by status from the theme's
   * semantic tokens: red and amber for falling or low, blue for rising or
   * high, grey for normal, and a hollow ring when there is no recent pass or
   * too little history to judge.
   */
  private createReservoirLevelsLayer(): ScatterplotLayer<ReservoirLevel> {
    const theme = getCurrentTheme();
    const rgb = (r: ReservoirLevel) => reservoirToneRgb(reservoirTone(r.status), getCSSColor);
    const outline: [number, number, number, number] = theme === 'light' ? [255, 255, 255, 230] : [10, 12, 16, 230];
    return new ScatterplotLayer<ReservoirLevel>({
      id: 'reservoir-levels-layer',
      data: this.reservoirLevels,
      getPosition: (r) => [r.lon, r.lat],
      getRadius: 9000,
      radiusMinPixels: 6,
      radiusMaxPixels: 12,
      filled: true,
      stroked: true,
      getFillColor: (r) => (isHollowStatus(r.status) ? [0, 0, 0, 0] : [...rgb(r), 235]),
      getLineColor: (r) => (isHollowStatus(r.status) ? [...rgb(r), 255] : outline),
      getLineWidth: (r) => (isHollowStatus(r.status) ? 2 : 1.5),
      lineWidthUnits: 'pixels',
      pickable: true,
      updateTriggers: { getFillColor: theme, getLineColor: theme },
    });
  }

  public setUkmtoIncidents(incidents: UkmtoMapIncident[]): void {
    this.ukmtoIncidents = incidents;
    this.render();
  }

  public setProtests(events: SocialUnrestEvent[]): void {
    this.protests = events;
    this.rebuildProtestSupercluster();
    this.render();
    this.syncPulseAnimation();
  }

  public setFlightDelays(delays: AirportDelayAlert[]): void {
    this.flightDelays = delays;
    this.render();
  }

  public setAircraftPositions(positions: PositionSample[]): void {
    this.aircraftPositions = positions;
    this.render();
  }

  public setMilitaryFlights(flights: MilitaryFlight[], clusters: MilitaryFlightCluster[] = []): void {
    this.militaryFlights = flights;
    this.militaryFlightClusters = clusters;
    // Prune trails for aircraft no longer in the dataset
    if (this.activeFlightTrails.size > 0) {
      const currentHexes = new Set(flights.map(f => f.hexCode.toLowerCase()));
      for (const hex of this.activeFlightTrails) {
        if (!currentHexes.has(hex)) this.activeFlightTrails.delete(hex);
      }
      this.updateClearTrailsBtn();
    }
    this.render();
  }

  public setAircraftEmergencies(markers: import('../../shared/aircraft-emergencies').EmergencyMapMarker[]): void {
    this.emergencyMarkers = markers;
    this.render();
  }

  public setNotamAirspace(restrictions: NotamAirspaceRestriction[]): void {
    this.notamAirspace = restrictions;
    // Split once per snapshot: stable data references let deck.gl skip
    // rebuilding instance attributes on every pan/zoom layer update.
    this.notamAirspaceParts = {
      polygons: restrictions.flatMap((row) => (row.polygons ?? []).map((ring) => ({ row, ring }))),
      circles: restrictions.filter((row) => !row.polygons?.length && row.radiusNm),
      markers: restrictions.filter((row) => !row.polygons?.length && !row.radiusNm),
    };
    this.render();
  }

  public toggleFlightTrail(hexCode: string): void {
    const key = hexCode.toLowerCase();
    if (this.activeFlightTrails.has(key)) {
      this.activeFlightTrails.delete(key);
    } else {
      this.activeFlightTrails.add(key);
    }
    this.updateClearTrailsBtn();
    this.render();
  }

  public clearFlightTrails(): void {
    if (this.activeFlightTrails.size === 0) return;
    this.activeFlightTrails.clear();
    this.updateClearTrailsBtn();
    this.render();
  }

  private updateClearTrailsBtn(): void {
    if (!this.clearTrailsBtn) return;
    this.clearTrailsBtn.style.display = this.activeFlightTrails.size > 0 ? '' : 'none';
  }

  public setMilitaryVessels(vessels: MilitaryVessel[], clusters: MilitaryVesselCluster[] = []): void {
    this.militaryVessels = vessels;
    this.militaryVesselClusters = clusters;
    this.render();
  }

  private fetchServerBases(): void {
    const fetchSeq = ++this.serverBasesFetchSeq;
    this.serverBases = [];
    this.serverBaseClusters = [];
    this.serverBasesLoaded = false;
    this.render();
    if (!this.maplibreMap) return;
    const mapLayers = this.state.layers;
    if (!mapLayers.bases) return;
    const zoom = this.maplibreMap.getZoom();
    if (zoom < 3) return;
    const bounds = this.maplibreMap.getBounds();
    const sw = bounds.getSouthWest();
    const ne = bounds.getNorthEast();
    fetchMilitaryBases(sw.lat, sw.lng, ne.lat, ne.lng, zoom).then((result) => {
      if (!result || this.destroyed || fetchSeq !== this.serverBasesFetchSeq || !this.maplibreMap || !this.state.layers.bases) return;
      const currentBounds = this.maplibreMap.getBounds();
      const currentSw = currentBounds.getSouthWest();
      const currentNe = currentBounds.getNorthEast();
      if (this.maplibreMap.getZoom() !== zoom
        || currentSw.lat !== sw.lat || currentSw.lng !== sw.lng
        || currentNe.lat !== ne.lat || currentNe.lng !== ne.lng) return;
      // Empty-200 / error payloads are not loaded coverage; keep bundled fallback.
      if (result.bases.length === 0 && result.clusters.length === 0 && result.totalInView === 0) return;
      this.serverBases = result.bases;
      this.serverBaseClusters = result.clusters;
      this.serverBasesLoaded = true;
      this.render();
    }).catch((err) => {
      console.error('[bases] fetch error', err);
    });
  }

  private manageAircraftTimer(enabled: boolean): void {
    if (enabled) {
      if (!this.aircraftFetchTimer) {
        this.aircraftFetchTimer = setInterval(() => {
          this.lastAircraftFetchCenter = null; // force refresh on poll
          this.fetchViewportAircraft();
        }, 120_000); // Match server cache TTL (120s anonymous OpenSky tier)
        this.debouncedFetchAircraft();
      }
    } else {
      // Invalidate any viewport request that can still resolve after the
      // layer is disabled. Its response must not repopulate the search source.
      this.aircraftFetchSeq += 1;
      this.setLayerReady('flights', false);
      if (this.aircraftFetchTimer) {
        clearInterval(this.aircraftFetchTimer);
        this.aircraftFetchTimer = null;
      }
      this.aircraftPositions = [];
      this.onAircraftPositionsUpdate?.([]);
    }
  }

  private hasAircraftViewportChanged(): boolean {
    if (!this.maplibreMap) return false;
    if (!this.lastAircraftFetchCenter) return true;
    const center = this.maplibreMap.getCenter();
    const zoom = this.maplibreMap.getZoom();
    if (Math.abs(zoom - this.lastAircraftFetchZoom) >= 1) return true;
    const [prevLng, prevLat] = this.lastAircraftFetchCenter;
    // Threshold scales with zoom — higher zoom = smaller movement triggers fetch
    const threshold = Math.max(0.1, 2 / 2 ** Math.max(0, zoom - 3));
    return Math.abs(center.lat - prevLat) > threshold || Math.abs(center.lng - prevLng) > threshold;
  }

  private fetchViewportAircraft(): void {
    if (!this.maplibreMap) return;
    if (!this.state.layers.flights) return;
    const zoom = this.maplibreMap.getZoom();
    if (zoom < 2) {
      // Zooming out also makes an in-flight viewport response ineligible.
      this.aircraftFetchSeq += 1;
      this.setLayerReady('flights', false);
      if (this.aircraftPositions.length > 0) {
        this.aircraftPositions = [];
        this.onAircraftPositionsUpdate?.([]);
        this.render();
      }
      return;
    }
    if (!this.hasAircraftViewportChanged()) return;
    const bounds = this.maplibreMap.getBounds();
    const sw = bounds.getSouthWest();
    const ne = bounds.getNorthEast();
    const seq = ++this.aircraftFetchSeq;
    this.setLayerLoading('flights', true);
    fetchAircraftPositions({
      swLat: sw.lat, swLon: sw.lng,
      neLat: ne.lat, neLon: ne.lng,
    }).then((positions) => {
      if (seq !== this.aircraftFetchSeq) return; // discard stale response
      this.aircraftPositions = positions;
      this.onAircraftPositionsUpdate?.(positions);
      const center = this.maplibreMap?.getCenter();
      if (center) {
        this.lastAircraftFetchCenter = [center.lng, center.lat];
        this.lastAircraftFetchZoom = this.maplibreMap!.getZoom();
      }
      this.setLayerReady('flights', positions.length > 0);
      this.render();
    }).catch((err) => {
      console.error('[aircraft] fetch error', err);
      if (seq === this.aircraftFetchSeq) {
        this.aircraftPositions = [];
        this.onAircraftPositionsUpdate?.([]);
        this.setLayerReady('flights', false);
        this.render();
      }
    });
  }

  public setNaturalEvents(events: NaturalEvent[]): void {
    this.naturalEvents = events;
    this.render();
  }

  public setFires(fires: Array<{ lat: number; lon: number; brightness: number; frp: number; confidence: number; region: string; acq_date: string; daynight: string }>): void {
    this.firmsFireData = fires;
    this.render();
  }


  public setUcdpEvents(events: UcdpGeoEvent[]): void {
    this.ucdpEvents = events;
    this.render();
  }

  public setDisplacementFlows(flows: DisplacementFlow[]): void {
    this.displacementFlows = flows;
    this.render();
  }

  public setCrossBorderArrivals(data: CrossBorderData): void {
    this.crossBorderArrivals = data;
    this.render();
  }

  public setInternalDisplacement(data: InternalDisplacementData): void {
    this.internalDisplacement = data;
    this.render();
  }

  public setClimateAnomalies(anomalies: ClimateAnomaly[]): void {
    this.climateAnomalies = anomalies;
    this.render();
  }

  public async setGpsJamming(hexes: GpsJamHex[]): Promise<void> {
    const seq = ++this.gpsJammingLoadSeq;
    if (hexes.length === 0) {
      this.gpsJammingHexes = [];
      this.render();
      return;
    }

    try {
      const { cellToBoundary } = await import('h3-js');
      if (seq !== this.gpsJammingLoadSeq) return;
      // Precompute each hex boundary once per data refresh (every ~5 min)
      // instead of calling cellToBoundary per hex on every buildLayers()/render.
      this.gpsJammingHexes = hexes.map(h => ({
        ...h,
        polygon: cellToBoundary(h.h3, true) as [number, number][],
      }));
      this.render();
    } catch (err) {
      if (seq !== this.gpsJammingLoadSeq) return;
      this.gpsJammingHexes = [];
      this.render();
      console.warn('[DeckGLMap] failed to prepare GPS jamming polygons:', (err as Error)?.message);
      throw err;
    }
  }

  public setDiseaseOutbreaks(outbreaks: DiseaseOutbreakItem[]): void {
    this.diseaseOutbreaks = outbreaks;
    this.render();
  }

  public setNewsLocations(data: NewsLocationMarker[]): void {
    const now = Date.now();
    for (const d of data) {
      if (!this.newsLocationFirstSeen.has(d.title)) {
        this.newsLocationFirstSeen.set(d.title, now);
      }
    }
    for (const [key, ts] of this.newsLocationFirstSeen) {
      if (now - ts > 60_000) this.newsLocationFirstSeen.delete(key);
    }
    this.newsLocations = data;
    this.render();

    this.syncPulseAnimation(now);
  }



  public setChokepointData(data: GetChokepointStatusResponse | null): void {
    this.popup.setChokepointData(data);
    this.storedChokepointData = data;
    this.rebuildHighlightedMarkers();
    if (this.storedChokepointData) this.refreshTradeRouteStatus(this.storedChokepointData);
  }

  public setChinaCorridorSelection(corridor: ChinaCorridorControlTower | null): void {
    const overlay = corridor ? projectChinaCorridorOverlay(corridor) : null;
    this.selectedChinaCorridorOverlay = overlay;
    this.render();
    if (!overlay || !this.maplibreMap) return;
    const [minLon, minLat, maxLon, maxLat] = overlay.bounds;
    this.maplibreMap.fitBounds([[minLon, minLat], [maxLon, maxLat]], {
      padding: 48,
      duration: 700,
      maxZoom: 6,
    });
  }

  private refreshTradeRouteStatus(data: GetChokepointStatusResponse): void {
    const scoreMap = new Map(data.chokepoints.map(cp => [cp.id, cp.disruptionScore ?? 0]));
    const initialSegments = resolveTradeRouteSegments();
    this.tradeRouteSegments = initialSegments.map(seg => {
      const waypoints = ROUTE_WAYPOINTS_MAP.get(seg.routeId) ?? [];
      const maxScore = waypoints.reduce((max, id) => Math.max(max, scoreMap.get(id) ?? 0), 0);
      const status: TradeRouteStatus = maxScore >= 70 ? 'disrupted' : maxScore > 30 ? 'high_risk' : 'active';
      return { ...seg, status };
    });
    this.buildTradeTrips();
    this.render();
  }

  /**
   * Activate or deactivate a scenario visual overlay.
   * When active, trade route arcs transiting disrupted chokepoints shift to
   * an orange scenario color. Pass null to restore normal colors.
   */
  public setScenarioState(state: ScenarioVisualState | null): void {
    this.scenarioState = state;
    this.affectedIso2Set = new Set(state?.affectedIso2s ?? []);
    this.buildTradeTrips();
    this.render();
  }

  public highlightRoute(routeIds: string[]): void {
    this.highlightedRouteIds = new Set(routeIds);
    this.highlightedLane = null;
    this.rebuildHighlightedMarkers();
    this.buildTradeTrips();
    this.render();
  }

  /**
   * Highlight one country pair's lane instead of its whole route: every route
   * is dimmed, the lane's own path is drawn, only its chokepoints pulse, and
   * the view fits the lane.
   */
  public highlightLane(
    lane: { routeId: string; path: [number, number][]; chokepointIds: string[] },
    occluder?: { left: number; right: number },
  ): void {
    this.highlightedRouteIds = new Set();
    this.highlightedLane = { routeId: lane.routeId, path: [...lane.path], chokepointIds: [...lane.chokepointIds] };
    this.rebuildHighlightedMarkers();
    this.buildTradeTrips();
    this.fitToPositions(lane.path, occluder);
    this.render();
  }

  public clearHighlightedRoute(): void {
    if (this.highlightedRouteIds.size === 0 && !this.highlightedLane) return;
    this.highlightedRouteIds.clear();
    this.highlightedLane = null;
    this.rebuildHighlightedMarkers();
    this.buildTradeTrips();
    this.render();
  }

  public setBypassRoutes(corridors: Array<{fromPort: [number, number]; toPort: [number, number]}>): void {
    this.bypassArcData = corridors.map(c => ({
      source: c.fromPort,
      target: c.toPort,
    }));
    this.render();
  }

  public setOrbitalTrack(track: PassTrack | null, marker: TrackPoint | null): void {
    this.orbitalTrack = track;
    this.orbitalTrackMarker = track ? marker : null;
    this.syncOrbitalWorldCopies();
    this.render();
  }

  /** Orbital shapes are drawn whole, with longitudes continuous near the looked-up point. */
  private orbitalAroundLon(track: PassTrack): number {
    return this.orbitalTarget?.lon ?? track.closest.lon;
  }

  /**
   * The map draws no world copies, so a pass across the antimeridian would end at the map edge.
   * While one is drawn or framed, the copies are on so the ground past ±180 shows under it.
   */
  private syncOrbitalWorldCopies(framed?: FrameBounds): void {
    const track = this.orbitalTrack;
    const beyond = (lon: number) => lon < -180 || lon > 180;
    if (framed) this.orbitalFramedPastEdge = beyond(framed[0][0]) || beyond(framed[1][0]);
    if (!track && !this.orbitalTarget) this.orbitalFramedPastEdge = false;
    const shapes = track ? continuousTrack(track, this.orbitalAroundLon(track)) : null;
    const past = this.orbitalFramedPastEdge || !!shapes && [shapes.path, ...shapes.footprint].some((line) => line.some(([lon]) => beyond(lon)));
    // MapLibreOverlay uses this flag for deck.gl's viewport copies as well.
    this.maplibreMap?.setRenderWorldCopies(past || this.worldOverviewMode || this.worldEvidenceFraming === true);
  }

  public setWorldEvidenceFraming(active: boolean): void {
    if (this.worldEvidenceFraming === active) return;
    this.worldEvidenceFraming = active;
    // A drawer offset can put the edge of the map outside the main world.
    // Keep the requested camera center instead of clamping it behind the drawer.
    this.syncOrbitalWorldCopies();
  }

  /** Moves the replay to a moment by swapping only the replay layers into the layers already committed to deck.gl. */
  public setOrbitalTrackMarker(point: TrackPoint | null): void {
    if (!this.orbitalTrack) return;
    this.orbitalTrackMarker = point;
    const layers = this.committedLayers?.filter((layer) => !ORBITAL_REPLAY_LAYER_IDS.has(deckLayerId(layer) ?? ''));
    const at = layers?.findIndex((layer) => deckLayerId(layer) === 'orbital-track-layer') ?? -1;
    if (!layers || at < 0 || this.renderRafId !== null || this.renderPaused || this.webglLost || !this.maplibreMap) {
      this.render();
      return;
    }
    layers.splice(at + 1, 0, ...this.createOrbitalReplayLayers());
    this.committedLayers = layers;
    this.deckFrameProvider.wake();
    this.deckOverlay?.setProps({ layers });
    recordDeckLayersDebug(layers);
    this.maplibreMap.triggerRepaint();
  }

  /** The swath swept so far, its leading edge and the satellite, at the replay moment. */
  private createOrbitalReplayLayers(): Layer[] {
    const marker = this.orbitalTrackMarker;
    const track = this.orbitalTrack;
    if (!marker || !track) return [];
    const aroundLon = this.orbitalAroundLon(track);
    const swept = sweptSwath(track, marker.timeMs, aroundLon);
    return [
      new PolygonLayer<FootprintRing>({
        id: ORBITAL_SWEPT_LAYER_ID,
        data: swept.rings,
        getPolygon: (ring) => ring,
        getFillColor: orbitalRgba('--ow-mark', 56),
        stroked: false,
        pickable: false,
      }),
      new PathLayer<Array<[number, number]>>({
        id: ORBITAL_LEADING_EDGE_LAYER_ID,
        data: swept.leadingEdge,
        getPath: (line) => line,
        getColor: orbitalRgba('--ow-mark', 255),
        getWidth: 3,
        widthUnits: 'pixels',
        capRounded: true,
        pickable: false,
      }),
      new ScatterplotLayer<TrackPoint>({
        id: 'orbital-track-marker-layer',
        data: [pointNear(marker, aroundLon)],
        getPosition: (point) => [point.lon, point.lat],
        getRadius: 5,
        radiusUnits: 'pixels',
        getFillColor: orbitalRgba('--ow-text', 255),
        getLineColor: orbitalRgba('--ow-panel', 230),
        stroked: true,
        lineWidthMinPixels: 1.5,
        pickable: false,
      }),
    ];
  }

  public setOrbitalTarget(target: OrbitalTarget | null): void {
    this.orbitalTarget = target;
    this.container.classList.toggle('orbital-pinned', !!target);
    this.syncOrbitalWorldCopies();
    this.render();
  }

  /**
   * Fits the map to a box inside the part of the map left visible by `occluders`, the screen boxes
   * of the lookup's sheet and HUD. Each one pads the side of the map it costs least to give up.
   */
  public frameOrbitalBounds(bounds: FrameBounds, occluders: DOMRect[] = []): void {
    if (!this.maplibreMap) return;
    const box = this.container.getBoundingClientRect();
    const width = box.width || this.container.clientWidth;
    const height = box.height || this.container.clientHeight;
    const padding = { top: 40, bottom: 40, left: 40, right: 40 };
    for (const r of occluders) {
      if (Math.min(r.right, box.right) <= Math.max(r.left, box.left) || Math.min(r.bottom, box.bottom) <= Math.max(r.top, box.top)) continue;
      const cost = { top: r.bottom - box.top, bottom: box.bottom - r.top, left: r.right - box.left, right: box.right - r.left };
      const share = (side: keyof typeof cost) => cost[side] / (side === 'top' || side === 'bottom' ? height : width);
      const side = (Object.keys(cost) as Array<keyof typeof cost>).reduce((best, next) => (share(next) < share(best) ? next : best));
      padding[side] = Math.max(padding[side], Math.round(cost[side]) + 16);
    }
    if (width - padding.left - padding.right < 80 || height - padding.top - padding.bottom < 60) return;
    this.syncOrbitalWorldCopies(bounds);
    const [[west, south], [east, north]] = bounds;
    this.maplibreMap.fitBounds([[west, south], [east, north]], { padding, maxZoom: 9, duration: 600 });
    this.maplibreMap.once('moveend', () => this.render());
  }

  /** The reticle on the looked-up point: an accent ring with a dot and a mono label. */
  private createOrbitalTargetLayer(): Layer[] {
    const target = this.orbitalTarget;
    if (!target) return [];
    const ring = { ...ORBITAL_RETICLE, getPosition: (point: OrbitalTarget) => [point.lon, point.lat] as [number, number] };
    // The tag sits right of the reticle unless that would run it off the map, as at the antimeridian edge.
    const x = this.maplibreMap?.project([target.lon, target.lat]).x;
    const labelWidth = 14 + 7 * Math.max(0, ...target.lines.map((line) => line.length));
    const left = x !== undefined && x + 24 + labelWidth > this.container.clientWidth && x - 24 - labelWidth >= 0;
    return [
      new ScatterplotLayer<OrbitalTarget>({
        id: 'orbital-target-layer',
        data: [target],
        ...ring,
        getRadius: 14,
        radiusUnits: 'pixels',
        filled: false,
        stroked: true,
        getLineColor: orbitalRgba('--ow-mark', 255),
        lineWidthUnits: 'pixels',
        getLineWidth: 2,
      }),
      new ScatterplotLayer<OrbitalTarget>({
        id: 'orbital-target-dot-layer',
        data: [target],
        ...ring,
        getRadius: 3,
        radiusUnits: 'pixels',
        getFillColor: orbitalRgba('--ow-mark', 255),
      }),
      new TextLayer<OrbitalTarget>({
        id: 'orbital-target-label-layer',
        data: [target],
        ...ring,
        getText: (point) => point.lines.join('\n'),
        getSize: 11,
        fontFamily: getCSSColor('--ow-font-mono'),
        fontWeight: 500,
        characterSet: 'auto',
        lineHeight: 1.45,
        getColor: orbitalRgba('--ow-text', 255),
        getTextAnchor: left ? 'end' : 'start',
        getAlignmentBaseline: 'center',
        getPixelOffset: [left ? -24 : 24, 0],
        updateTriggers: { getTextAnchor: left, getPixelOffset: left },
        background: true,
        getBackgroundColor: orbitalRgba('--ow-panel', 225),
        backgroundPadding: [7, 4, 7, 4],
      }),
    ];
  }

  private createOrbitalTrackLayers(): Layer[] {
    const track = this.orbitalTrack;
    if (!track) return this.createOrbitalTargetLayer();
    const shapes = continuousTrack(track, this.orbitalAroundLon(track));
    const layers: Layer[] = [
      new PolygonLayer<FootprintRing>({
        id: 'orbital-footprint-layer',
        data: shapes.footprint,
        getPolygon: (ring) => ring,
        getFillColor: orbitalRgba('--ow-mark', 18),
        getLineColor: orbitalRgba('--ow-mark', 120),
        lineWidthMinPixels: 1,
        pickable: false,
      }),
      new PathLayer<Array<[number, number]>>({
        id: 'orbital-track-layer',
        data: [shapes.path],
        getPath: (path) => path,
        getColor: orbitalRgba('--ow-dim', 230),
        getWidth: 1.5,
        widthUnits: 'pixels',
        pickable: false,
      }),
    ];
    return [...layers, ...this.createOrbitalReplayLayers(), ...this.createOrbitalTargetLayer()];
  }

  public clearBypassRoutes(): void {
    if (this.bypassArcData.length === 0) return;
    this.bypassArcData = [];
    this.render();
  }

  /**
   * Fit the Full View to a set of [lon, lat] positions. Its ordinary camera
   * is held inside one world: a lane
   * across the antimeridian (US to Korea) cannot be framed the short way
   * round, and bounds shifted past 180° are clamped to a view that drops one
   * end. Plain -180..180 bounds keep both ends on screen.
   * `occluder` is the screen box of a panel drawn over the map's left edge
   * (the route explorer); the fit keeps the positions clear of it.
   */
  private fitToPositions(positions: [number, number][], occluder?: { left: number; right: number }): void {
    if (!this.maplibreMap || positions.length === 0) return;
    const lons = positions.map(([lon]) => lon);
    const lats = positions.map(([, lat]) => lat);
    const PAD = 60;
    let left = PAD;
    if (occluder) {
      const box = this.container.getBoundingClientRect();
      const covered = occluder.right - Math.max(box.left, occluder.left);
      // Only a panel over the left edge that still leaves room for the lane moves the fit.
      if (occluder.left <= box.left + 1 && covered > 0 && box.width - covered >= 3 * PAD) left = covered + PAD;
    }
    this.maplibreMap.fitBounds(
      [[Math.min(...lons), Math.min(...lats)], [Math.max(...lons), Math.max(...lats)]],
      { padding: { top: PAD, bottom: PAD, right: PAD, left }, duration: 1000 },
    );
  }

  public zoomToRoutes(routeIds: string[]): void {
    if (!this.maplibreMap || routeIds.length === 0) return;
    const ids = new Set(routeIds);
    let minLng = 180, maxLng = -180, minLat = 90, maxLat = -90;
    let found = false;
    for (const seg of this.tradeRouteSegments) {
      if (!ids.has(seg.routeId)) continue;
      found = true;
      const [sLng, sLat] = seg.sourcePosition;
      const [tLng, tLat] = seg.targetPosition;
      if (sLng < minLng) minLng = sLng;
      if (sLng > maxLng) maxLng = sLng;
      if (sLat < minLat) minLat = sLat;
      if (sLat > maxLat) maxLat = sLat;
      if (tLng < minLng) minLng = tLng;
      if (tLng > maxLng) maxLng = tLng;
      if (tLat < minLat) minLat = tLat;
      if (tLat > maxLat) maxLat = tLat;
    }
    if (!found) return;
    this.maplibreMap.fitBounds([[minLng, minLat], [maxLng, maxLat]], {
      padding: 60,
      duration: 1000,
    });
  }


  public setCIIScores(scores: Array<{ code: string; score: number; level: string }>): void {
    this.ciiScoresMap = new Map(scores.map(s => [s.code, { score: s.score, level: s.level }]));
    this.ciiScoresVersion++;
    this.render();
  }

  public setNo2Activity(snapshot: No2ActivitySnapshot | null): void {
    this.no2Activity = snapshot;
    this.no2CountryRegions = new Map();
    this.no2ClusterRegions = [];
    for (const region of snapshot?.regions ?? []) {
      if (region.kind === 'country' && region.countryCode) this.no2CountryRegions.set(region.countryCode, region);
      else if (region.kind === 'cluster') this.no2ClusterRegions.push(region);
    }
    this.no2ActivityVersion++;
    if (import.meta.env.VITE_E2E === '1') {
      this.container.dataset.wmNo2Regions = String(snapshot?.regions.length ?? 0);
      this.container.dataset.wmNo2Countries = String(this.no2CountryRegions.size);
    }
    this.updateLegend();
    this.render();
  }


  public setRenewableInstallations(installations: RenewableInstallation[]): void {
    this.renewableInstallations = installations;
    this.render();
  }

  public updateHotspotActivity(news: NewsItem[]): void {
    this.news = news; // Store for related news lookup

    // Update hotspot "breaking" indicators based on recent news
    const breakingKeywords = new Set<string>();
    const recentNews = news.filter(n =>
      Date.now() - n.pubDate.getTime() < 2 * 60 * 60 * 1000 // Last 2 hours
    );

    // Count matches per hotspot for escalation tracking
    const matchCounts = new Map<string, number>();

    recentNews.forEach(item => {
      const tokens = tokenizeForMatch(item.title);
      this.hotspots.forEach(hotspot => {
        if (matchesAnyKeyword(tokens, hotspot.keywords)) {
          breakingKeywords.add(hotspot.id);
          matchCounts.set(hotspot.id, (matchCounts.get(hotspot.id) || 0) + 1);
        }
      });
    });

    this.hotspots.forEach(h => {
      h.hasBreaking = breakingKeywords.has(h.id);
      const matchCount = matchCounts.get(h.id) || 0;
      // Calculate a simple velocity metric (matches per hour normalized)
      const velocity = matchCount > 0 ? matchCount / 2 : 0; // 2 hour window
      updateHotspotEscalation(h.id, matchCount, h.hasBreaking || false, velocity);
    });

    this.render();
    this.syncPulseAnimation();
  }

  /** Get news items related to a hotspot by keyword matching */
  private getRelatedNews(hotspot: Hotspot): NewsItem[] {
    const conflictTopics = ['gaza', 'ukraine', 'ukrainian', 'russia', 'russian', 'israel', 'israeli', 'iran', 'iranian', 'china', 'chinese', 'taiwan', 'taiwanese', 'korea', 'korean', 'syria', 'syrian'];

    return this.news
      .map((item) => {
        const tokens = tokenizeForMatch(item.title);
        const matchedKeywords = findMatchingKeywords(tokens, hotspot.keywords);

        if (matchedKeywords.length === 0) return null;

        const conflictMatches = conflictTopics.filter(t =>
          matchKeyword(tokens, t) && !hotspot.keywords.some(k => k.toLowerCase().includes(t))
        );

        if (conflictMatches.length > 0) {
          const strongLocalMatch = matchedKeywords.some(kw =>
            kw.toLowerCase() === hotspot.name.toLowerCase() ||
            hotspot.agencies?.some(a => matchKeyword(tokens, a))
          );
          if (!strongLocalMatch) return null;
        }

        const score = matchedKeywords.length;
        return { item, score };
      })
      .filter((x): x is { item: NewsItem; score: number } => x !== null)
      .sort((a, b) => b.score - a.score)
      .slice(0, 5)
      .map(x => x.item);
  }

  public updateMilitaryForEscalation(flights: MilitaryFlight[], vessels: MilitaryVessel[]): void {
    setMilitaryData(flights, vessels);
  }

  public getHotspotDynamicScore(hotspotId: string) {
    return getHotspotEscalation(hotspotId);
  }

  /** Get military flight clusters for rendering/analysis */
  public getMilitaryFlightClusters(): MilitaryFlightCluster[] {
    return this.militaryFlightClusters;
  }

  /** Get military vessel clusters for rendering/analysis */
  public getMilitaryVesselClusters(): MilitaryVesselCluster[] {
    return this.militaryVesselClusters;
  }

  public highlightAssets(assets: RelatedAsset[] | null): void {
    // Clear previous highlights
    Object.values(this.highlightedAssets).forEach(set => set.clear());

    if (assets) {
      assets.forEach(asset => {
        if (asset?.type && this.highlightedAssets[asset.type]) {
          this.highlightedAssets[asset.type].add(asset.id);
        }
      });
    }

    this.render(); // Debounced
  }

  public setOnNewsClick(callback: (item: Pick<NewsLocationMarker, 'article' | 'title'>) => void): void {
    this.onNewsClick = callback;
  }

  public setOnHotspotClick(callback: (hotspot: Hotspot) => void): void {
    this.onHotspotClick = callback;
  }

  public setOnTradeArcClick(cb: (segment: TradeRouteSegment, waypoints: string[], x: number, y: number) => void): void {
    this.onTradeArcClick = cb;
  }

  public setOnTimeRangeChange(callback: (range: TimeRange) => void): void {
    this.onTimeRangeChange = callback;
  }

  public setOnLayerChange(callback: (layer: keyof MapLayers, enabled: boolean, source: 'user' | 'programmatic') => void): void {
    this.onLayerChange = callback;
  }

  public setOnStateChange(callback: (state: DeckMapState) => void): void {
    this.onStateChange = callback;
  }

  public setOnAircraftPositionsUpdate(callback: (positions: PositionSample[]) => void): void {
    this.onAircraftPositionsUpdate = callback;
  }

  public getHotspotLevels(): Record<string, string> {
    const levels: Record<string, string> = {};
    this.hotspots.forEach(h => {
      levels[h.name] = h.level || 'low';
    });
    return levels;
  }

  public setHotspotLevels(levels: Record<string, string>): void {
    this.hotspots.forEach(h => {
      if (levels[h.name]) {
        h.level = levels[h.name] as 'low' | 'elevated' | 'high';
      }
    });
    this.render(); // Debounced
  }

  public initEscalationGetters(): void {
    setCIIGetter(getCachedCountryScoreValue);
    setGeoAlertGetter(getAlertsNearLocation);
  }

  private layerWarningShown = false;
  // Null until the picker first renders: the layers a visitor starts with are a
  // baseline, not an increase, so they never open the performance notice.
  private lastActiveLayerCount: number | null = null;

  // `notify: false` rebases the count after a bulk change without opening the notice.
  private enforceLayerLimit({ notify = true } = {}): void {
    const WARN_THRESHOLD = 13;
    const togglesEl = this.container.querySelector('.deckgl-layer-toggles');
    if (!togglesEl) return;
    // Skip toggles hidden for this variant, but not rows an active layer search hides.
    const activeCount = Array.from(togglesEl.querySelectorAll<HTMLInputElement>('.layer-toggle:not([data-layer-hidden]) input'))
      .filter(i => i.checked).length;
    const increasing = notify && this.lastActiveLayerCount !== null && activeCount > this.lastActiveLayerCount;
    this.lastActiveLayerCount = activeCount;
    if (activeCount > WARN_THRESHOLD && increasing && !this.layerWarningShown) {
      this.layerWarningShown = true;
      showLayerWarning(WARN_THRESHOLD);
    } else if (activeCount <= WARN_THRESHOLD) {
      this.layerWarningShown = false;
    }
  }

  // UI visibility methods
  public hideLayerToggle(layer: keyof MapLayers): void {
    const toggle = this.container.querySelector(`.layer-toggle[data-layer="${layer}"]`);
    if (toggle) {
      const row = toggle.closest('.layer-toggle-row') as HTMLElement | null;
      const target = (row ?? toggle) as HTMLElement;
      target.style.display = 'none';
      toggle.setAttribute('data-layer-hidden', '');
    }
  }

  public setLayerLoading(layer: keyof MapLayers, loading: boolean): void {
    const toggle = this.container.querySelector(`.layer-toggle[data-layer="${layer}"]`);
    if (toggle) toggle.classList.toggle('loading', loading);
  }

  public setLayerReady(layer: keyof MapLayers, hasData: boolean): void {
    const toggle = this.container.querySelector(`.layer-toggle[data-layer="${layer}"]`);
    if (!toggle) return;

    toggle.classList.remove('loading');
    // Match old Map.ts behavior: set 'active' only when layer enabled AND has data
    if (this.state.layers[layer] && hasData) {
      toggle.classList.add('active');
    } else {
      toggle.classList.remove('active');
    }
  }

  public flashAssets(assetType: AssetType, ids: string[]): void {
    if (!this.highlightedAssets[assetType]) return;
    ids.forEach(id => this.highlightedAssets[assetType].add(id));
    this.render();

    setTimeout(() => {
      ids.forEach(id => this.highlightedAssets[assetType]?.delete(id));
      this.render();
    }, 3000);
  }

  // Enable layer programmatically
  public enableLayer(layer: keyof MapLayers): void {
    if (!this.state.layers[layer]) {
      this.state.layers[layer] = true;
      const toggle = this.container.querySelector(`.layer-toggle[data-layer="${layer}"] input`) as HTMLInputElement;
      if (toggle) toggle.checked = true;
      if (layer === 'cyberThreats' && !this.aptGroupsLoaded) this.loadAptGroups();
      if (layer === 'flights') this.manageAircraftTimer(true);
      if (layer === 'bases') this.debouncedFetchBases();
      this.render();
      this.updateLegend();
      this.onLayerChange?.(layer, true, 'programmatic');
      this.enforceLayerLimit();
    }
  }

  // Toggle layer on/off programmatically
  public toggleLayer(layer: keyof MapLayers): void {
    const prevCyber = this.state.layers.cyberThreats;
    this.state.layers[layer] = !this.state.layers[layer];
    if (layer === 'military' && !this.state.layers[layer]) this.clearFlightTrails();
    const toggle = this.container.querySelector(`.layer-toggle[data-layer="${layer}"] input`) as HTMLInputElement;
    if (toggle) toggle.checked = this.state.layers[layer];
    if (this.state.layers.cyberThreats && !prevCyber && !this.aptGroupsLoaded) this.loadAptGroups();
    if (layer === 'flights') this.manageAircraftTimer(this.state.layers.flights);
    if (layer === 'bases' && this.state.layers.bases) this.debouncedFetchBases();
    this.render();
    this.updateLegend();
    this.onLayerChange?.(layer, this.state.layers[layer], 'programmatic');
    this.enforceLayerLimit();
  }

  // Update legend visibility based on which layers are currently active
  // Get center coordinates for programmatic popup positioning
  private getContainerCenter(): { x: number; y: number } {
    const rect = this.container.getBoundingClientRect();
    return { x: rect.width / 2, y: rect.height / 2 };
  }

  // Project lat/lon to screen coordinates without moving the map
  public projectToScreen(lat: number, lon: number): { x: number; y: number } | null {
    if (!this.maplibreMap) return null;
    const point = this.maplibreMap.project([lon, lat]);
    return { x: point.x, y: point.y };
  }

  // Pan to a chokepoint/waterway and open its popup (chokepoint deep-link target).
  // Unlike the trigger* methods below, this pans first so the waterway lands at
  // the container centre — which is where the popup is anchored.
  //
  // MapContainer can replay a queued chokepoint deep-link during the deferred
  // renderer window — after `new DeckGLMap()` but before initMapLibre() has
  // constructed maplibreMap, when setCenter() silently no-ops. Defer the whole
  // pan+popup until the renderer is ready instead of dropping the pan.
  public openChokepoint(id: string): void {
    const waterway = STRATEGIC_WATERWAYS.find(w => w.id === id || w.chokepointId === id);
    if (!waterway) return;
    const reveal = () => {
      if (this.destroyed || !this.maplibreMap) return;
      this.setCenter(waterway.lat, waterway.lon, 5);
      const { x, y } = this.getContainerCenter();
      this.popup.show({ type: 'waterway', data: waterway, x, y });
    };
    if (this.maplibreMap) reveal();
    else void this.whenReady().then(reveal).catch(() => {});
  }

  // Trigger click methods - show popup at item location without moving the map
  public triggerHotspotClick(id: string): void {
    const hotspot = this.hotspots.find(h => h.id === id);
    if (!hotspot) return;

    // Get screen position for popup
    const screenPos = this.projectToScreen(hotspot.lat, hotspot.lon);
    const { x, y } = screenPos || this.getContainerCenter();

    // Get related news and show popup
    const relatedNews = this.getRelatedNews(hotspot);
    this.popup.show({
      type: 'hotspot',
      data: hotspot,
      relatedNews,
      x,
      y,
    });
    this.popup.loadHotspotGdeltContext(hotspot);
    this.onHotspotClick?.(hotspot);
  }

  public triggerConflictClick(id: string): void {
    const conflict = CONFLICT_ZONES.find(c => c.id === id);
    if (conflict) {
      // Don't pan - show popup at projected screen position or center
      const screenPos = this.projectToScreen(conflict.center[1], conflict.center[0]);
      const { x, y } = screenPos || this.getContainerCenter();
      this.popup.show({ type: 'conflict', data: conflict, x, y });
      this.popup.loadConflictHistory(conflict);
    }
  }

  public triggerBaseClick(id: string): void {
    const base = this.serverBases.find(b => b.id === id) || getCachedMilitaryBases().find(b => b.id === id);
    if (base) {
      const screenPos = this.projectToScreen(base.lat, base.lon);
      const { x, y } = screenPos || this.getContainerCenter();
      this.popup.show({ type: 'base', data: base, x, y });
    } else {
      this.requestBaseConfigRender();
    }
  }

  public triggerPipelineClick(id: string): void {
    const pipeline = PIPELINES.find(p => p.id === id);
    if (pipeline && pipeline.points.length > 0) {
      const midIdx = Math.floor(pipeline.points.length / 2);
      const midPoint = pipeline.points[midIdx];
      // Don't pan - show popup at projected screen position or center
      const screenPos = midPoint ? this.projectToScreen(midPoint[1], midPoint[0]) : null;
      const { x, y } = screenPos || this.getContainerCenter();
      this.popup.show({ type: 'pipeline', data: pipeline, x, y });
    }
  }

  public triggerDatacenterClick(id: string): void {
    const dc = AI_DATA_CENTERS.find(d => d.id === id);
    if (dc) {
      // Don't pan - show popup at projected screen position or center
      const screenPos = this.projectToScreen(dc.lat, dc.lon);
      const { x, y } = screenPos || this.getContainerCenter();
      this.popup.show({ type: 'datacenter', data: dc, x, y });
    }
  }

  public triggerNuclearClick(id: string): void {
    const facility = NUCLEAR_FACILITIES.find(n => n.id === id);
    if (facility) {
      // Don't pan - show popup at projected screen position or center
      const screenPos = this.projectToScreen(facility.lat, facility.lon);
      const { x, y } = screenPos || this.getContainerCenter();
      this.popup.show({ type: 'nuclear', data: facility, x, y });
    }
  }

  public flashLocation(lat: number, lon: number, durationMs = 2000): void {
    // Don't pan - project coordinates to screen position
    const screenPos = this.projectToScreen(lat, lon);
    if (!screenPos) return;

    // Flash effect by temporarily adding a highlight at the location
    const flashMarker = document.createElement('div');
    flashMarker.className = 'flash-location-marker';
    flashMarker.style.cssText = `
      position: absolute;
      width: 40px;
      height: 40px;
      border-radius: 50%;
      background: rgba(255, 255, 255, 0.5);
      border: 2px solid #fff;
      animation: flash-pulse 0.5s ease-out infinite;
      pointer-events: none;
      z-index: 1000;
      left: ${screenPos.x}px;
      top: ${screenPos.y}px;
      transform: translate(-50%, -50%);
    `;

    // Add animation keyframes if not present
    if (!document.getElementById('flash-animation-styles')) {
      const style = document.createElement('style');
      style.id = 'flash-animation-styles';
      style.textContent = `
        @keyframes flash-pulse {
          0% { transform: translate(-50%, -50%) scale(1); opacity: 1; }
          100% { transform: translate(-50%, -50%) scale(2); opacity: 0; }
        }
      `;
      document.head.appendChild(style);
    }

    const wrapper = this.container.querySelector('.deckgl-map-wrapper');
    if (wrapper) {
      wrapper.appendChild(flashMarker);
      setTimeout(() => flashMarker.remove(), durationMs);
    }
  }

  // --- Country click + highlight ---

  private shouldSuppressCountryClickAfterDrag(): boolean {
    return shouldSuppressCountryClick(this.countryClickGesture);
  }

  public setOnCountryClick(cb: (country: CountryClickPayload) => void): void {
    this.onCountryClick = cb;
  }

  public setOnMapContextMenu(cb: (payload: { lat: number; lon: number; screenX: number; screenY: number; countryCode?: string; countryName?: string }) => void): void {
    this.onMapContextMenu = cb;
  }

  private resolveCountryFromCoordinate(lon: number, lat: number): { code: string; name: string } | null {
    const fromGeometry = getCountryAtCoordinates(lat, lon);
    if (fromGeometry) return fromGeometry;
    if (!this.maplibreMap || !this.countryGeoJsonLoaded) return null;
    try {
      if (!this.maplibreMap.getLayer('country-interactive')) return null;
      const point = this.maplibreMap.project([lon, lat]);
      const features = this.maplibreMap.queryRenderedFeatures(point, { layers: ['country-interactive'] });
      const properties = (features?.[0]?.properties ?? {}) as Record<string, unknown>;
      const code = typeof properties['ISO3166-1-Alpha-2'] === 'string'
        ? canonicalizeCountryCode(properties['ISO3166-1-Alpha-2'])
        : '';
      const name = typeof properties.name === 'string'
        ? properties.name.trim()
        : '';
      if (!code || !name) return null;
      return { code, name };
    } catch {
      return null;
    }
  }

  private loadCountryBoundaries(): void {
    if (!this.maplibreMap || this.countryGeoJsonLoaded) return;
    this.countryGeoJsonLoaded = true;

    getCountriesGeoJson()
      .then((geojson) => {
        if (!this.maplibreMap || !geojson) return;
        if (this.maplibreMap.getSource('country-boundaries')) return;
        this.countriesGeoJsonData = geojson;
        this.conflictZoneGeoJson = null;
        this.conflictZoneBounded = null;
        this.conflictZoneContentKey = null;
        this.countriesBounded = null;
        this.culledCountriesGeoJson = null;
        this.culledCountriesContentKey = '';
        // Choropleth data that arrived before the boundaries has nothing to
        // paint onto until now; schedule the frame that paints it.
        this.render();
        if (import.meta.env.VITE_E2E === '1') this.container.dataset.wmCountryBoundaries = String(geojson.features.length);
        this.maplibreMap.addSource('country-boundaries', {
          type: 'geojson',
          data: geojson,
        });
        this.maplibreMap.addLayer({
          id: 'country-interactive',
          type: 'fill',
          source: 'country-boundaries',
          paint: {
            'fill-color': '#3b82f6',
            'fill-opacity': 0,
          },
        });
        if (!this.chrome) {
          this.maplibreMap.addLayer({
            id: 'country-embed-outline',
            type: 'line',
            source: 'country-boundaries',
            paint: {
              'line-color': getCurrentTheme() === 'light' ? '#334155' : '#94a3b8',
              'line-width': 0.8,
              'line-opacity': getCurrentTheme() === 'light' ? 0.26 : 0.32,
            },
          });
        }
        this.maplibreMap.addLayer({
          id: 'country-hover-fill',
          type: 'fill',
          source: 'country-boundaries',
          paint: {
            'fill-color': '#ffffff',
            'fill-opacity': 0.05,
          },
          filter: ['==', ['get', 'ISO3166-1-Alpha-2'], ''],
        });
        this.maplibreMap.addLayer({
          id: 'country-hover-border',
          type: 'line',
          source: 'country-boundaries',
          paint: {
            'line-color': '#ffffff',
            'line-width': 1.5,
            'line-opacity': 0.22,
          },
          filter: ['==', ['get', 'ISO3166-1-Alpha-2'], ''],
        });
        this.maplibreMap.addLayer({
          id: 'country-highlight-fill',
          type: 'fill',
          source: 'country-boundaries',
          paint: {
            'fill-color': '#3b82f6',
            'fill-opacity': 0.12,
          },
          filter: ['==', ['get', 'ISO3166-1-Alpha-2'], ''],
        });
        this.maplibreMap.addLayer({
          id: 'country-highlight-border',
          type: 'line',
          source: 'country-boundaries',
          paint: {
            'line-color': '#3b82f6',
            'line-width': 1.5,
            'line-opacity': 0.5,
          },
          filter: ['==', ['get', 'ISO3166-1-Alpha-2'], ''],
        });

        this.addFocusOutlineLayers();

        if (!this.countryHoverSetup) this.setupCountryHover();
        const paintProvider = getMapProvider();
        const paintMapTheme = getMapTheme(paintProvider);
        this.updateCountryLayerPaint(isLightMapTheme(paintMapTheme) ? 'light' : 'dark');
        if (this.highlightedCountryCode) this.highlightCountry(this.highlightedCountryCode);
        this.applyFocusOutline();
        this.render();
      })
      .catch((err) => console.warn('[DeckGLMap] Failed to load country boundaries:', err));
  }

  private setupCountryHover(): void {
    if (!this.maplibreMap || this.countryHoverSetup) return;
    this.countryHoverSetup = true;
    const map = this.maplibreMap;
    let hoveredIso2: string | null = null;

    const clearHover = () => {
      this.hoveredCountryIso2 = null;
      this.hoveredCountryName = null;
      map.getCanvas().style.cursor = '';
      if (!map.getLayer('country-hover-fill')) return;
      const noMatch = ['==', ['get', 'ISO3166-1-Alpha-2'], ''] as maplibregl.FilterSpecification;
      map.setFilter('country-hover-fill', noMatch);
      map.setFilter('country-hover-border', noMatch);
    };

    // rAF-throttle the per-mousemove feature query (#5042 U3). The canvas is the
    // dominant input-delay surface and queryRenderedFeatures is synchronous, so
    // coalesce to at most one query per frame; the latest pointer position wins.
    const runHoverQuery = (point: maplibregl.Point) => {
      if (!this.onCountryClick || (this.worldOverviewMode && map.isMoving())) return;
      try {
        if (!map.getLayer('country-interactive')) return;
        const features = map.queryRenderedFeatures(point, { layers: ['country-interactive'] });
        const props = features?.[0]?.properties;
        const rawIso2 = props?.['ISO3166-1-Alpha-2'] as string | undefined;
        // Keep MapLibre filters on the feature's property value (rewritten to
        // ISO2 on geometry load) while storing the canonical code for clicks.
        const iso2 = typeof rawIso2 === 'string' ? canonicalizeCountryCode(rawIso2) : undefined;
        const name = props?.['name'] as string | undefined;

        if (iso2 && iso2 !== hoveredIso2) {
          hoveredIso2 = iso2;
          this.hoveredCountryIso2 = iso2;
          this.hoveredCountryName = name ?? null;
          const filter = ['==', ['get', 'ISO3166-1-Alpha-2'], iso2] as maplibregl.FilterSpecification;
          map.setFilter('country-hover-fill', filter);
          map.setFilter('country-hover-border', filter);
          map.getCanvas().style.cursor = 'pointer';
          if (this.worldOverviewView?.lens && this.worldOverviewMode) {
            window.dispatchEvent(new CustomEvent('wm:world:lens-hover', { detail: { code: iso2, x: point.x, y: point.y } }));
          }
        } else if (!iso2 && hoveredIso2) {
          hoveredIso2 = null;
          clearHover();
          if (this.worldOverviewMode) window.dispatchEvent(new Event('wm:world:lens-hover'));
        }
      } catch { /* style not done loading during theme switch */ }
    };
    const hoverQueryThrottle = createCountryHoverQueryController<maplibregl.Point>(
      rafSchedule,
      runHoverQuery,
    );
    this.hoverQueryThrottle = hoverQueryThrottle;

    map.on('mousemove', (e) => {
      if (!this.onCountryClick || (this.worldOverviewMode && map.isMoving())) {
        hoverQueryThrottle.cancel();
        return;
      }
      hoverQueryThrottle.queue(e.point);
    });

    map.on('mouseout', () => {
      // Cancel a queued query so a deferred rAF cannot re-highlight a country the
      // pointer has already left (R8); clearHover stays immediate.
      hoverQueryThrottle.cancel();
      if (hoveredIso2) {
        hoveredIso2 = null;
        try { clearHover(); } catch { /* style not done loading */ }
        if (this.worldOverviewMode) window.dispatchEvent(new Event('wm:world:lens-hover'));
      }
    });
  }

  private countryPulseRaf: number | null = null;
  private hoverQueryThrottle: CountryHoverQueryController<maplibregl.Point> | null = null;

  private getHighlightRestOpacity(): { fill: number; border: number } {
    const theme = isLightMapTheme(getMapTheme(getMapProvider())) ? 'light' : 'dark';
    return { fill: theme === 'light' ? 0.18 : 0.12, border: 0.5 };
  }

  public highlightCountry(code: string): void {
    this.highlightedCountryCode = canonicalizeCountryCode(code);
    if (!this.maplibreMap || !this.countryGeoJsonLoaded) return;
    try {
      if (!this.maplibreMap.getLayer('country-highlight-fill')) return;
      const filter = ['==', ['get', 'ISO3166-1-Alpha-2'], this.highlightedCountryCode] as maplibregl.FilterSpecification;
      this.maplibreMap.setFilter('country-highlight-fill', filter);
      this.maplibreMap.setFilter('country-highlight-border', filter);
      this.pulseCountryHighlight();
    } catch { /* style not yet loaded */ }
  }

  public clearCountryHighlight(): void {
    this.highlightedCountryCode = null;
    if (this.countryPulseRaf) { cancelAnimationFrame(this.countryPulseRaf); this.countryPulseRaf = null; }
    if (!this.maplibreMap) return;
    try {
      if (!this.maplibreMap.getLayer('country-highlight-fill')) return;
      const rest = this.getHighlightRestOpacity();
      const noMatch = ['==', ['get', 'ISO3166-1-Alpha-2'], ''] as maplibregl.FilterSpecification;
      this.maplibreMap.setFilter('country-highlight-fill', noMatch);
      this.maplibreMap.setFilter('country-highlight-border', noMatch);
      this.maplibreMap.setPaintProperty('country-highlight-fill', 'fill-opacity', rest.fill);
      this.maplibreMap.setPaintProperty('country-highlight-border', 'line-opacity', rest.border);
    } catch { /* style unloaded or map torn down between panel close and highlight clear */ }
  }

  private pulseCountryHighlight(): void {
    if (this.countryPulseRaf) { cancelAnimationFrame(this.countryPulseRaf); this.countryPulseRaf = null; }
    const map = this.maplibreMap;
    if (!map) return;
    const rest = this.getHighlightRestOpacity();
    const start = performance.now();
    const duration = 3000;
    const step = (now: number) => {
      try {
        if (!map.getLayer('country-highlight-fill')) { this.countryPulseRaf = null; return; }
      } catch { this.countryPulseRaf = null; return; }
      const t = (now - start) / duration;
      if (t >= 1) {
        this.countryPulseRaf = null;
        map.setPaintProperty('country-highlight-fill', 'fill-opacity', rest.fill);
        map.setPaintProperty('country-highlight-border', 'line-opacity', rest.border);
        return;
      }
      const pulse = Math.sin(t * Math.PI * 3) ** 2;
      const fade = 1 - t * t;
      const fillOp = rest.fill + 0.25 * pulse * fade;
      const borderOp = rest.border + 0.5 * pulse * fade;
      map.setPaintProperty('country-highlight-fill', 'fill-opacity', fillOp);
      map.setPaintProperty('country-highlight-border', 'line-opacity', borderOp);
      this.countryPulseRaf = requestAnimationFrame(step);
    };
    this.countryPulseRaf = requestAnimationFrame(step);
  }

  // --- Dashboard focus outline and fit (#10453) ---

  /**
   * Outline the focus: chosen countries with a solid border (and a faint
   * fill), neighbours with a thinner, fainter one. Separate layers from the
   * country-brief highlight, so opening or closing a brief never clears the
   * focus outline. Null removes it. Markers are untouched.
   */
  public setFocusOutline(outline: { chosen: readonly string[]; neighbours: readonly string[] } | null): void {
    this.focusOutline = outline
      ? { chosen: [...outline.chosen], neighbours: [...outline.neighbours] }
      : null;
    this.applyFocusOutline();
  }

  private addFocusOutlineLayers(): void {
    const map = this.maplibreMap;
    if (!map) return;
    const color = FOCUS_OUTLINE_COLOR[isLightMapTheme(getMapTheme(getMapProvider())) ? 'light' : 'dark'];
    const none = focusCodeFilter([]);
    map.addLayer({
      id: FOCUS_CHOSEN_FILL_LAYER,
      type: 'fill',
      source: 'country-boundaries',
      paint: { 'fill-color': color, 'fill-opacity': FOCUS_OUTLINE_STYLE.chosen.fillOpacity },
      filter: none,
    });
    // Neighbours first, so the chosen border draws over a shared border.
    map.addLayer({
      id: FOCUS_NEIGHBOUR_BORDER_LAYER,
      type: 'line',
      source: 'country-boundaries',
      paint: {
        'line-color': color,
        'line-width': FOCUS_OUTLINE_STYLE.neighbour.width,
        'line-opacity': FOCUS_OUTLINE_STYLE.neighbour.opacity,
      },
      filter: none,
    });
    map.addLayer({
      id: FOCUS_CHOSEN_BORDER_LAYER,
      type: 'line',
      source: 'country-boundaries',
      paint: {
        'line-color': color,
        'line-width': FOCUS_OUTLINE_STYLE.chosen.width,
        'line-opacity': FOCUS_OUTLINE_STYLE.chosen.opacity,
      },
      filter: none,
    });
  }

  private applyFocusOutline(): void {
    const map = this.maplibreMap;
    if (!map || !this.countryGeoJsonLoaded) return;
    try {
      // Boundaries still loading: the load callback applies the outline.
      if (!map.getLayer(FOCUS_CHOSEN_BORDER_LAYER)) return;
      const chosen = focusCodeFilter(this.focusOutline?.chosen ?? []);
      map.setFilter(FOCUS_CHOSEN_FILL_LAYER, chosen);
      map.setFilter(FOCUS_CHOSEN_BORDER_LAYER, chosen);
      map.setFilter(FOCUS_NEIGHBOUR_BORDER_LAYER, focusCodeFilter(this.focusOutline?.neighbours ?? []));
    } catch { /* style swapped mid-call; the next boundaries load re-applies */ }
  }

  /**
   * Frame the focus's chosen countries. `fit.east` is unwrapped past 180
   * when the union crosses the dateline, which MapLibre fits across the
   * Pacific. `maxZoom` is FOCUS_FIT_MAX_ZOOM from that module, passed in so
   * this chunk does not import it statically.
   */
  public fitFocusBounds(fit: FocusFitBounds, maxZoom: number, padding?: { top: number; right: number; bottom: number; left: number }, duration = 800): void {
    const map = this.maplibreMap;
    if (!map) return;
    const camera = map.cameraForBounds(
      [[fit.west, fit.south], [fit.east, fit.north]],
      { padding: padding ?? focusFitPadding(this.container), maxZoom },
    );
    const center = camera?.center ? lngLatOf(camera.center) : null;
    if (!center) return;
    const lon = ((center.lng + 180) % 360 + 360) % 360 - 180;
    const zoom = camera?.zoom ?? map.getZoom();
    this.pendingCenter = { lat: center.lat, lon };
    this.state.zoom = zoom;
    const viewportMovementGeneration = this.markViewportMoving({ lat: center.lat, lon, zoom }, 1_100);
    map.flyTo({
      center: [lon, center.lat],
      zoom,
      duration,
    }, { [VIEWPORT_MOVEMENT_EVENT_KEY]: viewportMovementGeneration });
    this.onStateChange?.(this.getState());
  }

  private async switchBasemap(): Promise<void> {
    const map = this.maplibreMap;
    if (!map) return;
    const seq = ++this.basemapSwitchSeq;
    const provider = getMapProvider();
    const mapTheme = getMapTheme(provider);
    const style = (this.usedFallbackStyle && provider === 'auto')
        ? (isLightMapTheme(mapTheme) ? FALLBACK_LIGHT_STYLE : FALLBACK_DARK_STYLE)
        : await getStyleForProvider(provider, mapTheme);
    if (this.maplibreMap !== map || seq !== this.basemapSwitchSeq) return;
    if (this.countryPulseRaf) { cancelAnimationFrame(this.countryPulseRaf); this.countryPulseRaf = null; }
    this.countryGeoJsonLoaded = false;
    map.setStyle(style, { diff: false });
    map.once('style.load', () => {
      localizeMapLabels(this.maplibreMap);
      improveBasemapLabels(this.maplibreMap, isLightMapTheme(mapTheme));
      this.loadCountryBoundaries();
      const paintTheme = isLightMapTheme(mapTheme) ? 'light' as const : 'dark' as const;
      this.updateCountryLayerPaint(paintTheme);
      this.render();
    });
    if (provider !== 'openfreemap' && !this.usedFallbackStyle) {
      this.monitorTileLoading(mapTheme);
    }
  }

  private monitorTileLoading(mapTheme: string): void {
    if (!this.maplibreMap) return;
    const gen = ++this.tileMonitorGeneration;
    let ok = false;
    let errCount = 0;
    let timeoutId: ReturnType<typeof setTimeout> | null = null;
    const map = this.maplibreMap;

    const cleanup = () => {
      map.off('error', onError);
      map.off('data', onData);
      if (timeoutId) { clearTimeout(timeoutId); timeoutId = null; }
    };

    const onError = (e: { error?: { message?: string }; message?: string }) => {
      if (gen !== this.tileMonitorGeneration) { cleanup(); return; }
      const msg = e.error?.message ?? e.message ?? '';
      if (msg.includes('Failed to fetch') || msg.includes('AJAXError') || msg.includes('CORS') || msg.includes('NetworkError') || msg.includes('403') || msg.includes('Forbidden')) {
        errCount++;
        if (!ok && errCount >= 2) {
          cleanup();
          this.switchToFallbackStyle(mapTheme);
        }
      }
    };

    const onData = (e: { dataType?: string }) => {
      if (gen !== this.tileMonitorGeneration) { cleanup(); return; }
      if (e.dataType === 'source') { ok = true; cleanup(); }
    };

    map.on('error', onError);
    map.on('data', onData);

    timeoutId = setTimeout(() => {
      timeoutId = null;
      if (gen !== this.tileMonitorGeneration) return;
      cleanup();
      if (!ok) this.switchToFallbackStyle(mapTheme);
    }, 10000);
  }

  private switchToFallbackStyle(mapTheme: string): void {
    if (this.usedFallbackStyle || !this.maplibreMap) return;
    this.usedFallbackStyle = true;
    const fallback = isLightMapTheme(mapTheme) ? FALLBACK_LIGHT_STYLE : FALLBACK_DARK_STYLE;
    console.warn(`[DeckGLMap] Basemap tiles failed, falling back to OpenFreeMap: ${fallback}`);
    if (this.countryPulseRaf) { cancelAnimationFrame(this.countryPulseRaf); this.countryPulseRaf = null; }
    this.countryGeoJsonLoaded = false;
    this.maplibreMap.setStyle(fallback, { diff: false });
    this.maplibreMap.once('style.load', () => {
      localizeMapLabels(this.maplibreMap);
      improveBasemapLabels(this.maplibreMap, isLightMapTheme(mapTheme));
      this.loadCountryBoundaries();
      const paintTheme = isLightMapTheme(mapTheme) ? 'light' as const : 'dark' as const;
      this.updateCountryLayerPaint(paintTheme);
      this.render();
    });
  }

  public reloadBasemap(): void {
    this.basemapSwitchSeq++;
    if (!this.maplibreMap) return;
    this.usedFallbackStyle = false;
    void this.switchBasemap();
  }

  private updateCountryLayerPaint(theme: 'dark' | 'light'): void {
    if (!this.maplibreMap || !this.countryGeoJsonLoaded) return;
    if (!this.maplibreMap.style || !this.maplibreMap.getLayer('country-hover-fill')) return;
    if (this.maplibreMap.getLayer(FOCUS_CHOSEN_BORDER_LAYER)) {
      const color = FOCUS_OUTLINE_COLOR[theme];
      this.maplibreMap.setPaintProperty(FOCUS_CHOSEN_FILL_LAYER, 'fill-color', color);
      this.maplibreMap.setPaintProperty(FOCUS_NEIGHBOUR_BORDER_LAYER, 'line-color', color);
      this.maplibreMap.setPaintProperty(FOCUS_CHOSEN_BORDER_LAYER, 'line-color', color);
    }
    const hoverFillOpacity   = theme === 'light' ? 0.08 : 0.05;
    const hoverBorderOpacity = theme === 'light' ? 0.35 : 0.22;
    const highlightOpacity   = theme === 'light' ? 0.18 : 0.12;
    this.maplibreMap.setPaintProperty('country-hover-fill',   'fill-opacity', hoverFillOpacity);
    this.maplibreMap.setPaintProperty('country-hover-border', 'line-opacity', hoverBorderOpacity);
    this.maplibreMap.setPaintProperty('country-highlight-fill', 'fill-opacity', highlightOpacity);
    if (this.maplibreMap.getLayer('country-embed-outline')) {
      this.maplibreMap.setPaintProperty('country-embed-outline', 'line-color', theme === 'light' ? '#334155' : '#94a3b8');
      this.maplibreMap.setPaintProperty('country-embed-outline', 'line-opacity', theme === 'light' ? 0.26 : 0.32);
    }
  }

  public destroy(): void {
    window.removeEventListener('wm:world-line-click', this.worldLineClickListener);
    this.removeWorldPulseListeners();
    if (this.worldPulseRaf !== null) cancelAnimationFrame(this.worldPulseRaf);
    this.worldPulseRaf = null;
    this.controlDisclosureCleanups.forEach(cleanup => cleanup());
    this.controlDisclosureCleanups = [];
    this.destroyed = true;
    this.aircraftFetchSeq += 1;
    this.deckFrameProvider.dispose();
    this.settleViewportMovement(false);
    this.stopTradeAnimation();
    this.activeFlightTrails.clear();
    this.clearTrailsBtn = null;
    window.removeEventListener('theme-changed', this.handleThemeChange);
    window.removeEventListener('map-theme-changed', this.handleMapThemeChange);
    this.tradeReducedMotionMedia?.removeEventListener('change', this.handleTradeMotionPreferenceChange);
    this.tradeReducedMotionMedia = null;
    this.debouncedRebuildLayers.cancel();
    this.debouncedFetchBases.cancel();
    this.debouncedFetchAircraft.cancel();
    this.rafUpdateLayers.cancel();
    this.hoverQueryThrottle?.cancel();
    this.heavyGate.cancel();

    if (this.renderRafId !== null) {
      cancelAnimationFrame(this.renderRafId);
      this.renderRafId = null;
    }

    if (this.countryPulseRaf !== null) {
      cancelAnimationFrame(this.countryPulseRaf);
      this.countryPulseRaf = null;
    }

    if (this.moveTimeoutId) {
      clearTimeout(this.moveTimeoutId);
      this.moveTimeoutId = null;
    }

    if (this.styleLoadTimeoutId) {
      clearTimeout(this.styleLoadTimeoutId);
      this.styleLoadTimeoutId = null;
    }
    this.stopPulseAnimation();
    if (this.aircraftFetchTimer) {
      clearInterval(this.aircraftFetchTimer);
      this.aircraftFetchTimer = null;
    }
    this.stopLiveTankersLoop();

    this.layerCache.clear();
    this.activeNuclearFacilities = null;
    this.activeDatacenters = null;

    this.distanceControl?.destroy();
    this.distanceControl = null;
    this.deckOverlay?.finalize();
    this.deckOverlay = null;
    this.detachMapLibreInteractionHandlers();
    this.maplibreMap?.remove();
    this.maplibreMap = null;
    setTrustedHtml(this.container, trustedHtml('', "legacy direct innerHTML migration"));
  }
}
