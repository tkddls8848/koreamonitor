/**
 * MapContainer - lightweight conditional map renderer
 * Paints a stable shell first, then lazy-loads the selected renderer.
 * Renders DeckGLMap (WebGL) on desktop, fallback to D3/SVG MapComponent on mobile.
 */
import { isMobileDevice } from '@/utils';
import type { UkmtoMapIncident } from '../../shared/ukmto-incidents';
import type { ListUkmtoIncidentsResponse } from '@/generated/client/worldmonitor/maritime/v1/service_client';
import './ukmto-incidents.css';
import '../styles/reservoir-levels.css';
import type { ReservoirLevel } from '@/services/climate';
import type { RoadCamera } from '../../shared/road-cctv';
import { markLcpDebug } from '@/utils/lcp-debug';
import type { FocusFitBounds } from '@/utils/focus-map';
import { type FrameBounds, type OrbitalTarget, type PassTrack, type TrackPoint } from '@/services/orbital/track-geometry';
import { mercatorCenterForOffset, visibleMapArea, type ScreenOffset } from '@/utils/map-point-offset';
import type { RendererKind } from '@/config/map-layer-definitions';
import { t } from '@/services/i18n';
import type { MapComponent } from './Map';
import type { DeckGLMap, DeckMapView, CountryClickPayload } from './DeckGLMap';
import type { WorldMapView } from '@/types/world-overview';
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
  MilitaryFlight,
  MilitaryVessel,
  MilitaryFlightCluster,
  MilitaryVesselCluster,
  NaturalEvent,
  UcdpGeoEvent,
  CyberThreat,
} from '@/types';
import type { AirportDelayAlert, PositionSample } from '@/services/aviation';
import type { CrossBorderData, DisplacementFlow, InternalDisplacementData } from '@/services/displacement';
import type { Earthquake } from '@/services/earthquakes';
import type { ClimateAnomaly } from '@/services/climate';
import type { WeatherAlert } from '@/services/weather';
import type { RenewableInstallation } from '@/services/renewable-installations';
import type { GpsJamHex } from '@/services/gps-interference';
import type { IranEvent } from '@/services/conflict';
import type { TrafficAnomaly as ProtoTrafficAnomaly, DdosLocationHit } from '@/generated/client/worldmonitor/infrastructure/v1/service_client';
import type { AcledConflictEvent } from '@/generated/client/worldmonitor/conflict/v1/service_client';
import type { DiseaseOutbreakItem } from '@/services/disease-outbreaks';
import type { GetChokepointStatusResponse } from '@/services/supply-chain';
import type { ChinaCorridorControlTower } from '../../shared/china-corridor-control-towers';
import { projectChinaCorridorOverlay } from './map/china-corridor-overlay';
import { nearestWorldCopy } from './map/world-copies';
import { AircraftEmergencyLayer } from './AircraftEmergencyLayer';
import { NotamAirspaceLayer } from './NotamAirspaceLayer';
import type { NotamAirspaceRestriction } from '@/services/notam-airspace';
import type { No2ActivitySnapshot } from '@/services/economic/no2-activity';
import type { ScenarioVisualState, ScenarioResult } from '@/config/scenario-templates';

export type { ScenarioVisualState, ScenarioResult };

export type TimeRange = '1h' | '6h' | '24h' | '48h' | '7d' | 'all';
export type MapView = 'global' | 'america' | 'mena' | 'eu' | 'asia' | 'latam' | 'africa' | 'oceania';

type PendingCenter = { lat: number; lon: number; zoom?: number; actionToken?: number };
type PendingViewportAction =
  | { type: 'view'; view: MapView; zoom?: number; actionToken: number }
  | { type: 'zoom'; zoom: number; actionToken: number }
  | { type: 'center'; lat: number; lon: number; zoom?: number; actionToken: number }
  | {
    type: 'focus';
    /** Inside [-180, 180], for the one-world flat renderers (DeckGL, SVG). */
    flatFit: FocusFitBounds;
    maxZoom: number;
    /** humanViewportInteractionToken when the fit was requested. */
    authority: number;
    actionToken: number;
    /** focusFitSeq when requested: a clear or a newer fit supersedes a queued one. */
    seq: number;
  };

/** Chosen countries (solid outline, fitted) and neighbours (lighter outline). */
export interface MapFocusOutline {
  chosen: readonly string[];
  neighbours: readonly string[];
}

// The bbox table and fit math load on the first focus fit, not with the map.
const loadFocusMap = () => import('@/utils/focus-map');

let mapLibreCssPromise: Promise<unknown> | null = null;

function afterFirstPaint(): Promise<void> {
  if (typeof window === 'undefined' || typeof window.requestAnimationFrame !== 'function') {
    return Promise.resolve();
  }
  return new Promise((resolve) => {
    window.requestAnimationFrame(() => {
      window.requestAnimationFrame(() => resolve());
    });
  });
}

function loadMapLibreCss(): Promise<unknown> {
  mapLibreCssPromise ??= import('maplibre-gl/dist/maplibre-gl.css');
  return mapLibreCssPromise;
}

const DECK_RENDERER_VISIBLE_IDLE_DELAY_MS = 3_500;
const DECK_RENDERER_IDLE_TIMEOUT_MS = 5_000;
const DECK_RENDERER_NO_OBSERVER_DELAY_MS = 4_500;
// Absolute upper bound for the demand gate when an IntersectionObserver is
// available: longer than VISIBLE_IDLE + IDLE_TIMEOUT so the visible-idle path
// wins for on-screen maps, but guarantees an off-screen / partially-visible /
// deferred-mounted map still loads instead of hanging on the shell forever.
const DECK_RENDERER_MAX_WAIT_MS = 12_000;

export interface MapContainerState {
  zoom: number;
  pan: { x: number; y: number };
  view: MapView;
  layers: MapLayers;
  timeRange: TimeRange;
}

export interface MapContainerOptions {
  chrome?: boolean;
  mapLibreWorkerUrl?: string;
  preferDesktopRenderer?: boolean;
}

export type ViewportTransitionFailureReason =
  | 'viewport_superseded'
  | 'renderer_changed'
  | 'viewport_interrupted';

export class ViewportTransitionError extends Error {
  public constructor(public readonly reason: ViewportTransitionFailureReason) {
    super(reason === 'viewport_superseded'
      ? 'Map viewport transition was superseded.'
      : reason === 'renderer_changed'
        ? 'Map renderer changed during the viewport transition.'
        : 'Map viewport transition was interrupted.');
    this.name = 'ViewportTransitionError';
  }
}


type FireMarker = { lat: number; lon: number; brightness: number; frp: number; confidence: number; region: string; acq_date: string; daynight: string };
type CIIScore = { code: string; score: number; level: string };

function noLayers(layers: MapLayers): MapLayers {
  return Object.fromEntries(Object.keys(layers).map((key) => [key, false])) as unknown as MapLayers;
}

/**
 * Unified map interface that delegates to either DeckGLMap or MapComponent
 * based on device capabilities
 */
/** A pass's swath is a few degrees wide, so the flat SVG map frames it at its deepest zoom. */
const SVG_ORBITAL_MAX_ZOOM = 5;

export class MapContainer {
  private container: HTMLElement;
  private isMobile: boolean;
  private readonly preferDesktopRenderer: boolean;
  private deckGLMap: DeckGLMap | null = null;
  private svgMap: MapComponent | null = null;
  private supplyChainPanel: import('@/components/SupplyChainPanel').SupplyChainPanel | null = null;
  private initialState: MapContainerState;
  private suppressedLayers: MapLayers | null = null;
  private useDeckGL: boolean;
  private readonly chrome: boolean;
  private readonly mapLibreWorkerUrl: string | undefined;
  private isResizingInternal = false;
  private resizeObserver: ResizeObserver | null = null;
  private rendererDemandCleanup: (() => void) | null = null;
  private rendererInitToken = 0;
  private viewportActionToken = 0;
  private humanViewportInteractionToken = 0;
  private readonly invalidateViewportAuthority = (): void => {
    this.markHumanViewportInteraction();
  };
  private rendererReady = false;
  private rendererInitError: Error | null = null;
  private rendererReadyWaiters = new Set<{
    resolve: () => void;
    reject: (error: Error) => void;
  }>();
  private rendererDemandRequested = false;
  private releaseRendererDemand: (() => void) | null = null;
  private destroyed = false;
  private pendingCenter: PendingCenter | null = null;
  private pendingViewportActions: PendingViewportAction[] = [];
  private focusOutline: MapFocusOutline | null = null;
  private orbitalTrack: PassTrack | null = null;
  private orbitalTrackMarker: TrackPoint | null = null;
  private orbitalTarget: OrbitalTarget | null = null;
  /** Bumped by fits, clears and chosen-country changes; stale fits drop themselves. */
  private focusFitSeq = 0;
  private pendingChokepointOpen: string | null = null;
  private pendingReservoirOpen: ReservoirLevel | null = null;
  private hiddenLayerToggles = new Set<keyof MapLayers>();
  private layerLoadingState = new Map<keyof MapLayers, boolean>();
  private layerReadyState = new Map<keyof MapLayers, boolean>();
  private cachedScenarioState: ScenarioVisualState | null | undefined;
  private escalationGettersRequested = false;
  private worldOverviewMode = false;
  private worldOverviewView: WorldMapView | null = null;
  private worldProjectionChanged: (() => void) | null = null;
  private worldLineClickCallback: ((lineId: string) => void) | null = null;

  // ─── Callback cache (survives map mode switches) ───────────────────────────
  private cachedOnStateChanged: ((state: MapContainerState) => void) | null = null;
  private cachedOnLayerChange: ((layer: keyof MapLayers, enabled: boolean, source: 'user' | 'programmatic') => void) | null = null;
  private cachedOnTimeRangeChanged: ((range: TimeRange) => void) | null = null;
  private cachedOnNewsClicked: ((item: Pick<NewsLocationMarker, 'article' | 'title'>) => void) | null = null;
  private cachedOnCountryClicked: ((country: CountryClickPayload) => void) | null = null;
  private cachedOnHotspotClicked: ((hotspot: Hotspot) => void) | null = null;
  private cachedOnAircraftPositionsUpdate: ((positions: PositionSample[]) => void) | null = null;
  private cachedOnMapContextMenu: ((payload: { lat: number; lon: number; screenX: number; screenY: number; countryCode?: string; countryName?: string }) => void) | null = null;
  private cachedOnChinaCorridorRendererCapabilityChange: ((supported: boolean) => void) | null = null;

  // ─── Data cache (survives map mode switches) ───────────────────────────────
  private cachedEarthquakes: Earthquake[] | null = null;
  private cachedConflictEvents: AcledConflictEvent[] | null = null;
  private cachedWeatherAlerts: WeatherAlert[] | null = null;
  private cachedOutages: InternetOutage[] | null = null;
  private cachedAisDisruptions: AisDisruptionEvent[] | null = null;
  private cachedUkmtoIncidents: UkmtoMapIncident[] | null = null;
  private cachedUkmtoSnapshot: ListUkmtoIncidentsResponse | null = null;
  private cachedAisDensity: AisDensityZone[] | null = null;
  private cachedProtests: SocialUnrestEvent[] | null = null;
  private cachedFlightDelays: AirportDelayAlert[] | null = null;
  private cachedAircraftPositions: PositionSample[] | null = null;
  private cachedMilitaryFlights: MilitaryFlight[] | null = null;
  private cachedMilitaryFlightClusters: MilitaryFlightCluster[] | null = null;
  private cachedMilitaryVessels: MilitaryVessel[] | null = null;
  private cachedMilitaryVesselClusters: MilitaryVesselCluster[] | null = null;
  private cachedNaturalEvents: NaturalEvent[] | null = null;
  private cachedFires: FireMarker[] | null = null;
  private cachedUcdpEvents: UcdpGeoEvent[] | null = null;
  private cachedDisplacementFlows: DisplacementFlow[] | null = null;
  private cachedInternalDisplacement: InternalDisplacementData | null = null;
  private cachedCrossBorderArrivals: CrossBorderData | null = null;
  private cachedClimateAnomalies: ClimateAnomaly[] | null = null;
  private cachedGpsJamming: GpsJamHex[] | null = null;
  private cachedDiseaseOutbreaks: DiseaseOutbreakItem[] | null = null;
  private cachedCyberThreats: CyberThreat[] | null = null;
  private cachedIranEvents: IranEvent[] | null = null;
  private cachedNewsLocations: NewsLocationMarker[] | null = null;
  private cachedCIIScores: CIIScore[] | null = null;
  private cachedNo2Activity: No2ActivitySnapshot | null = null;
  private cachedReservoirLevels: ReservoirLevel[] | null = null;
  private cachedRoadCameras: RoadCamera[] | null = null;
  private cachedRenewableInstallations: RenewableInstallation[] | null = null;
  private cachedHotspotActivity: NewsItem[] | null = null;
  private cachedEscalationFlights: MilitaryFlight[] | null = null;
  private cachedEscalationVessels: MilitaryVessel[] | null = null;
  private cachedTrafficAnomalies: ProtoTrafficAnomaly[] | null = null;
  private cachedDdosLocations: DdosLocationHit[] | null = null;
  private cachedChokepointData: GetChokepointStatusResponse | null | undefined;
  private cachedChinaCorridorSelection: ChinaCorridorControlTower | null = null;
  private emergencyLayer: AircraftEmergencyLayer;
  // DeckGL-only layer: the feed runs only while the DeckGL renderer is active.
  private notamAirspaceLayer: NotamAirspaceLayer;
  private cachedNotamAirspace: NotamAirspaceRestriction[] = [];

  constructor(container: HTMLElement, initialState: MapContainerState, options: MapContainerOptions = {}) {
    this.container = container;
    this.emergencyLayer = new AircraftEmergencyLayer(container, markers => {
      if (this.useDeckGL) this.deckGLMap?.setAircraftEmergencies(markers);
      else this.svgMap?.setAircraftEmergencies(markers);
    });
    this.notamAirspaceLayer = new NotamAirspaceLayer(restrictions => {
      this.cachedNotamAirspace = restrictions;
      if (this.useDeckGL) this.deckGLMap?.setNotamAirspace(restrictions);
    });
    this.initialState = initialState;
    this.chrome = options.chrome ?? true;
    this.mapLibreWorkerUrl = options.mapLibreWorkerUrl;
    this.isMobile = isMobileDevice();
    this.preferDesktopRenderer = options.preferDesktopRenderer ?? false;
    this.useDeckGL = this.shouldUseDeckGL();

    // A WebMCP viewport action can wait for the UI and renderer to become
    // ready. Any direct map interaction during that wait owns the newer user
    // intent and must make the queued agent action stale before it can apply.
    this.container.addEventListener('pointerdown', this.invalidateViewportAuthority, { passive: true });
    this.container.addEventListener('wheel', this.invalidateViewportAuthority, { passive: true });
    this.container.addEventListener('touchstart', this.invalidateViewportAuthority, { passive: true });
    this.container.addEventListener('keydown', this.invalidateViewportAuthority);

    // init() attaches the resize observer synchronously (before its first await),
    // so the constructor does not need to start it separately.
    void this.init();
  }

  private hasWebGLSupport(): boolean {
    try {
      const canvas = document.createElement('canvas');
      // deck.gl + maplibre rely on WebGL2 features in desktop mode.
      // Some Linux WebKitGTK builds expose only WebGL1, which can lead to
      // an empty/black render surface instead of a usable map.
      const gl2 = canvas.getContext('webgl2');
      if (!gl2) return false;
      const debugInfo = gl2.getExtension('WEBGL_debug_renderer_info');
      if (debugInfo) {
        const renderer = String(gl2.getParameter(debugInfo.UNMASKED_RENDERER_WEBGL) ?? '').toLowerCase();
        if (renderer.includes('swiftshader') || renderer.includes('llvmpipe') || renderer.includes('softpipe') || renderer.includes('software rasterizer')) {
          return false;
        }
      }
      return true;
    } catch {
      return false;
    }
  }

  private shouldUseDeckGL(): boolean {
    // Keep the mobile path on the lightweight SVG renderer: phones should not
    // pull Deck/MapLibre before first paint.
    if (this.isMobile && !this.preferDesktopRenderer) return false;
    if (!this.hasWebGLSupport()) return false;
    return true;
  }

  private getPendingRendererKind(): RendererKind {
    if (this.useDeckGL) return 'deck';
    return 'svg';
  }

  private showRendererShell(kind: RendererKind): void {
    markLcpDebug('wm:map:shell-shown', { kind });
    this.container.classList.remove('deckgl-mode', 'svg-mode');
    this.container.classList.add('map-renderer-shell');
    this.container.dataset.mapRendererPending = kind;
    this.container.setAttribute('aria-busy', 'true');
    this.container.textContent = '';
    const shell = document.createElement('div');
    shell.className = 'map-renderer-shell-surface';
    shell.setAttribute('aria-hidden', 'true');
    this.container.appendChild(shell);
  }

  private prepareRendererDom(modeClass: 'svg-mode' | 'deckgl-mode'): void {
    this.rendererReady = false;
    this.container.classList.remove('map-renderer-shell', 'deckgl-mode', 'svg-mode');
    delete this.container.dataset.mapRendererPending;
    this.container.removeAttribute('aria-busy');
    this.container.textContent = '';
    this.container.classList.add(modeClass);
  }

  private isCurrentRendererInit(token: number): boolean {
    return !this.destroyed && token === this.rendererInitToken;
  }

  private hasActiveRenderer(): boolean {
    return Boolean(this.deckGLMap || this.svgMap);
  }

  private isChokepointRendererReady(): boolean {
    return this.rendererReady && this.hasActiveRenderer();
  }

  private isViewportRendererReady(): boolean {
    return this.rendererReady && this.hasActiveRenderer();
  }

  private replayPendingViewportActions(): void {
    const pendingViewportActions = this.pendingViewportActions.splice(0);
    if (this.pendingCenter) {
      pendingViewportActions.push({
        type: 'center',
        ...this.pendingCenter,
        actionToken: this.pendingCenter.actionToken ?? -1,
      });
      this.pendingCenter = null;
    }
    pendingViewportActions.sort((left, right) => left.actionToken - right.actionToken);
    for (const action of pendingViewportActions) {
      if (action.type === 'view') this.applyView(action.view, action.zoom);
      else if (action.type === 'zoom') this.applyZoom(action.zoom);
      else if (action.type === 'focus') {
        // A viewport command queued after the fit supersedes it, as it does
        // before the fit is queued (setFocusScope's token check).
        if (
          action.actionToken === this.viewportActionToken
          && action.authority === this.humanViewportInteractionToken
          && action.seq === this.focusFitSeq
        ) this.applyFocusFit(action);
      } else this.applyCenter(action.lat, action.lon, action.zoom);
    }
  }

  private markRendererReady(token: number): void {
    // Renderer initialization can overlap a runtime mode switch. Only the
    // currently selected generation may publish readiness; otherwise an old
    // async renderer could wake callers that are waiting on its replacement.
    if (!this.isCurrentRendererInit(token)) return;
    this.rendererInitError = null;
    this.rendererReady = true;
    this.rendererDemandRequested = false;
    this.releaseRendererDemand = null;
    if (this.worldOverviewMode && this.useDeckGL) this.deckGLMap?.resetWorldView();
    // Replay viewport commands before resolving readiness so callers waiting to
    // observe settlement attach to the transition that was actually started.
    this.replayPendingViewportActions();
    if (this.worldOverviewMode) this.worldProjectionChanged?.();
    this.replayPendingChokepointOpen();
    this.replayPendingReservoirOpen();
    const waiters = Array.from(this.rendererReadyWaiters);
    this.rendererReadyWaiters.clear();
    for (const waiter of waiters) waiter.resolve();
  }

  private replayPendingChokepointOpen(): void {
    if (this.pendingChokepointOpen === null) return;
    const pendingChokepointOpen = this.pendingChokepointOpen;
    this.pendingChokepointOpen = null;
    this.showChokepoint(pendingChokepointOpen);
  }

  private replayPendingReservoirOpen(): void {
    if (this.pendingReservoirOpen === null) return;
    const pendingReservoirOpen = this.pendingReservoirOpen;
    this.pendingReservoirOpen = null;
    this.showReservoir(pendingReservoirOpen);
  }

  private startResizeObserver(): void {
    if (this.resizeObserver || typeof ResizeObserver === 'undefined') return;
    this.resizeObserver = new ResizeObserver(() => {
      if (this.isResizingInternal) return;
      this.resize();
    });
    this.resizeObserver.observe(this.container);
  }

  private waitForDeckRendererDemand(token: number): Promise<boolean> {
    if (typeof window === 'undefined') return Promise.resolve(true);
    if (this.rendererDemandRequested) {
      this.rendererDemandRequested = false;
      return Promise.resolve(true);
    }

    this.rendererDemandCleanup?.();
    this.rendererDemandCleanup = null;

    return new Promise((resolve) => {
      let resolved = false;
      let observer: IntersectionObserver | null = null;
      let visibleDelayId: number | null = null;
      let fallbackDelayId: number | null = null;
      let idleCallbackId: number | null = null;
      let idleFallbackDelayId: number | null = null;
      let cancelDemand: (() => void) | null = null;

      const clearVisibleDelay = (): void => {
        if (visibleDelayId !== null) {
          window.clearTimeout(visibleDelayId);
          visibleDelayId = null;
        }
        if (idleCallbackId !== null && typeof window.cancelIdleCallback === 'function') {
          window.cancelIdleCallback(idleCallbackId);
          idleCallbackId = null;
        }
        if (idleFallbackDelayId !== null) {
          window.clearTimeout(idleFallbackDelayId);
          idleFallbackDelayId = null;
        }
      };

      const cleanup = (): void => {
        clearVisibleDelay();
        if (fallbackDelayId !== null) {
          window.clearTimeout(fallbackDelayId);
          fallbackDelayId = null;
        }
        observer?.disconnect();
        observer = null;
        this.container.removeEventListener('pointerdown', finishFromSignal);
        this.container.removeEventListener('wheel', finishFromSignal);
        this.container.removeEventListener('touchstart', finishFromSignal);
        this.container.removeEventListener('keydown', finishFromSignal);
        if (this.rendererDemandCleanup === cancelDemand) this.rendererDemandCleanup = null;
        if (this.releaseRendererDemand === finishIfCurrent) this.releaseRendererDemand = null;
      };

      const settle = (shouldLoadDeck: boolean): void => {
        if (resolved) return;
        resolved = true;
        cleanup();
        resolve(shouldLoadDeck);
      };

      const finish = (): void => {
        this.rendererDemandRequested = false;
        markLcpDebug('wm:map:renderer-demand', { kind: 'deck' });
        settle(true);
      };

      const cancel = (): void => {
        settle(false);
      };

      const finishIfCurrent = (): void => {
        if (this.isCurrentRendererInit(token)) {
          finish();
        } else {
          cancel();
        }
      };

      function finishFromSignal(): void {
        finishIfCurrent();
      }

      const requestIdle = (): void => {
        if (idleCallbackId !== null || idleFallbackDelayId !== null) return;
        if (typeof window.requestIdleCallback === 'function') {
          idleCallbackId = window.requestIdleCallback(() => {
            idleCallbackId = null;
            finishIfCurrent();
          }, { timeout: DECK_RENDERER_IDLE_TIMEOUT_MS });
        } else {
          idleFallbackDelayId = window.setTimeout(() => {
            idleFallbackDelayId = null;
            finishIfCurrent();
          }, 1);
        }
      };

      const scheduleVisibleIdle = (): void => {
        if (visibleDelayId !== null || idleCallbackId !== null || idleFallbackDelayId !== null) return;
        visibleDelayId = window.setTimeout(() => {
          visibleDelayId = null;
          requestIdle();
        }, DECK_RENDERER_VISIBLE_IDLE_DELAY_MS);
      };

      cancelDemand = cancel;
      this.rendererDemandCleanup = cancelDemand;
      this.releaseRendererDemand = finishIfCurrent;
      this.container.addEventListener('pointerdown', finishFromSignal, { once: true, passive: true });
      this.container.addEventListener('wheel', finishFromSignal, { once: true, passive: true });
      this.container.addEventListener('touchstart', finishFromSignal, { once: true, passive: true });
      this.container.addEventListener('keydown', finishFromSignal, { once: true });

      const hasIntersectionObserver = typeof IntersectionObserver === 'function';

      // Absolute backstop so the renderer always loads even when the container
      // never reaches the visibility threshold and no interaction fires (e.g.
      // below-fold, only 1-14% visible, deferred-mount, or a hidden map panel).
      // With an IntersectionObserver the visible-idle path resolves first; this
      // longer timer is purely the safety net that prevents a permanent shell.
      fallbackDelayId = window.setTimeout(
        finishIfCurrent,
        hasIntersectionObserver ? DECK_RENDERER_MAX_WAIT_MS : DECK_RENDERER_NO_OBSERVER_DELAY_MS,
      );

      if (hasIntersectionObserver) {
        observer = new IntersectionObserver((entries) => {
          if (entries.some((entry) => entry.isIntersecting)) {
            scheduleVisibleIdle();
          } else {
            clearVisibleDelay();
          }
        }, { threshold: 0.15 });
        observer.observe(this.container);
      }
    });
  }

  private async initSvgMap(logMessage: string, token: number): Promise<void> {
    console.log(logMessage);
    markLcpDebug('wm:map:svg-init-start');
    this.useDeckGL = false;
    this.deckGLMap = null;
    const { MapComponent } = await import('./Map');
    if (!this.isCurrentRendererInit(token)) return;
    this.prepareRendererDom('svg-mode');
    // DeckGLMap mutates DOM early during construction. If initialization throws,
    // clear partial WebGL nodes before creating the SVG fallback.
    this.svgMap = new MapComponent(this.container, this.initialState, {
      chrome: this.chrome,
      isMobile: this.isMobile,
      onProjectionChange: () => this.worldProjectionChanged?.(),
    });
    if (this.worldOverviewMode && this.worldOverviewView) this.svgMap.setWorldOverview(this.worldOverviewView);
    this.rehydrateActiveMap();
    this.markRendererReady(token);
    markLcpDebug('wm:map:svg-ready');
  }

  private handleDeckGLRuntimeFailure(token: number, error: unknown): void {
    if (token !== this.rendererInitToken || !this.useDeckGL) return;
    console.warn('[MapContainer] DeckGL runtime failure, falling back to SVG map', error);
    const snapshot = this.getState();
    const center = this.getCenter();
    this.initialState = snapshot;
    this.pendingCenter = center ? { ...center, zoom: snapshot.zoom } : null;
    try {
      this.deckGLMap?.destroy();
    } catch (destroyError) {
      console.warn('[MapContainer] DeckGL teardown failed during SVG fallback', destroyError);
    }
    this.deckGLMap = null;
    this.useDeckGL = false;
    const fallbackToken = ++this.rendererInitToken;
    this.showRendererShell('svg');
    void this.initSvgMap('[MapContainer] Initializing SVG map (DeckGL runtime fallback)', fallbackToken).catch((error: unknown) => {
      if (!this.isCurrentRendererInit(fallbackToken)) return;
      this.rendererInitError = error instanceof Error ? error : new Error(String(error));
      console.warn('[MapContainer] SVG fallback initialization failed', this.rendererInitError);
      try {
        this.svgMap?.destroy();
      } catch (destroyError) {
        console.warn('[MapContainer] Partial SVG teardown failed', destroyError);
      }
      this.svgMap = null;
      this.prepareRendererDom('svg-mode');
      this.container.textContent = t('common.unavailable');
      const waiters = Array.from(this.rendererReadyWaiters);
      this.rendererReadyWaiters.clear();
      for (const waiter of waiters) waiter.reject(this.rendererInitError);
    });
  }

  private async createDeckGLMap(token: number): Promise<void> {
    console.log('[MapContainer] Initializing deck.gl map (desktop mode)');
    try {
      markLcpDebug('wm:map:deck-init-start');
      // The MapLibre stylesheet chunk and the DeckGL renderer chunk are
      // independent, and both are needed before the first map paint. Fetching
      // them together removes one serialized round trip from the critical path.
      const [, { DeckGLMap }] = await Promise.all([
        loadMapLibreCss(),
        import('./DeckGLMap'),
      ]);
      if (!this.isCurrentRendererInit(token)) return;
      this.prepareRendererDom('deckgl-mode');
      this.deckGLMap = new DeckGLMap(this.container, {
        ...this.initialState,
        view: this.initialState.view as DeckMapView,
      }, {
        chrome: this.chrome,
        worldOverviewMode: this.worldOverviewMode,
        onProjectionChange: () => this.worldProjectionChanged?.(),
        // Mid-session MapLibre rebuilds (fallback basemap after WebGL loss)
        // can throw GPUInitializationError outside whenReady(); degrade to SVG.
        onFatalError: (error) => this.handleDeckGLRuntimeFailure(token, error),
        mapLibreWorkerUrl: this.mapLibreWorkerUrl,
      });
      if (this.worldOverviewView) this.deckGLMap.setWorldOverview(this.worldOverviewView);
      if (this.worldLineClickCallback) this.deckGLMap.onWorldLineClicked(this.worldLineClickCallback);
      this.rehydrateActiveMap();
      // DeckGLMap defers MapLibre construction behind an async init. Await it so
      // a WebGL/map-construction throw still reaches this catch and degrades to
      // SVG, instead of becoming an unhandled rejection behind a blank map.
      await this.deckGLMap.whenReady();
      if (!this.isCurrentRendererInit(token)) return;
      this.markRendererReady(token);
      markLcpDebug('wm:map:deck-ready');
    } catch (error) {
      if (!this.isCurrentRendererInit(token)) return;
      console.warn('[MapContainer] DeckGL initialization failed, falling back to SVG map', error);
      // Tear down the half-built deck map so its listeners, timers and WebGL
      // context do not leak; initSvgMap then nulls the reference and flips
      // useDeckGL off.
      this.deckGLMap?.destroy();
      await this.initSvgMap('[MapContainer] Initializing SVG map (DeckGL fallback mode)', token);
    }
  }

  private async init(): Promise<void> {
    const token = ++this.rendererInitToken;
    this.rendererInitError = null;
    this.rendererReady = false;
    this.showRendererShell(this.getPendingRendererKind());
    this.startResizeObserver();
    // requestAnimationFrame is paused while the tab is hidden, so the heavy
    // renderer load deferred behind afterFirstPaint() intentionally waits until
    // the tab becomes visible — the lightweight shell is shown until then.
    await afterFirstPaint();
    if (!this.isCurrentRendererInit(token)) return;
    markLcpDebug('wm:map:after-first-paint');

    if (this.useDeckGL) {
      const shouldLoadDeck = await this.waitForDeckRendererDemand(token);
      if (!shouldLoadDeck || !this.isCurrentRendererInit(token)) return;
      await this.createDeckGLMap(token);
    } else {
      await this.initSvgMap('[MapContainer] Initializing SVG map (mobile/fallback mode)', token);
    }
  }

  /** Reload basemap style (called when map provider changes in Settings). */
  public reloadBasemap(): void {
    this.deckGLMap?.reloadBasemap();
  }

  private rehydrateActiveMap(): void {
    // 1. Re-wire callbacks (through own public methods for adapter safety)
    if (this.cachedOnStateChanged) this.onStateChanged(this.cachedOnStateChanged);
    if (this.cachedOnLayerChange) this.setOnLayerChange(this.cachedOnLayerChange);
    if (this.cachedOnTimeRangeChanged) this.onTimeRangeChanged(this.cachedOnTimeRangeChanged);
    if (this.cachedOnCountryClicked) this.onCountryClicked(this.cachedOnCountryClicked);
    if (this.cachedOnNewsClicked) this.onNewsClicked(this.cachedOnNewsClicked);
    if (this.cachedOnHotspotClicked) this.onHotspotClicked(this.cachedOnHotspotClicked);
    if (this.cachedOnAircraftPositionsUpdate) this.setOnAircraftPositionsUpdate(this.cachedOnAircraftPositionsUpdate);
    if (this.cachedOnMapContextMenu) this.onMapContextMenu(this.cachedOnMapContextMenu);
    if (this.escalationGettersRequested) this.applyEscalationGetters();

    // 2. Re-push all cached data
    if (this.cachedEarthquakes) this.setEarthquakes(this.cachedEarthquakes);
    if (this.cachedConflictEvents) this.setConflictEvents(this.cachedConflictEvents);
    if (this.cachedWeatherAlerts) this.setWeatherAlerts(this.cachedWeatherAlerts);
    if (this.cachedOutages) this.setOutages(this.cachedOutages);
    if (this.cachedAisDisruptions != null && this.cachedAisDensity != null) this.setAisData(this.cachedAisDisruptions, this.cachedAisDensity);
    if (this.cachedUkmtoIncidents != null) this.setUkmtoIncidents(this.cachedUkmtoIncidents);
    if (this.cachedUkmtoSnapshot != null) this.renderUkmtoStatus();
    if (this.cachedProtests) this.setProtests(this.cachedProtests);
    if (this.cachedFlightDelays) this.setFlightDelays(this.cachedFlightDelays);
    if (this.cachedAircraftPositions) this.setAircraftPositions(this.cachedAircraftPositions);
    if (this.cachedMilitaryFlights) this.setMilitaryFlights(this.cachedMilitaryFlights, this.cachedMilitaryFlightClusters ?? []);
    this.emergencyLayer.setEnabled(this.getState().layers.aircraftEmergencies === true);
    this.notamAirspaceLayer.setEnabled(this.useDeckGL && this.getState().layers.flights === true);
    if (this.useDeckGL && this.cachedNotamAirspace.length) this.deckGLMap?.setNotamAirspace(this.cachedNotamAirspace);
    if (this.cachedMilitaryVessels) this.setMilitaryVessels(this.cachedMilitaryVessels, this.cachedMilitaryVesselClusters ?? []);
    if (this.cachedNaturalEvents) this.setNaturalEvents(this.cachedNaturalEvents);
    if (this.cachedFires) this.setFires(this.cachedFires);
    if (this.cachedUcdpEvents) this.setUcdpEvents(this.cachedUcdpEvents);
    if (this.cachedDisplacementFlows) this.setDisplacementFlows(this.cachedDisplacementFlows);
    if (this.cachedInternalDisplacement) this.setInternalDisplacement(this.cachedInternalDisplacement);
    if (this.cachedCrossBorderArrivals) this.setCrossBorderArrivals(this.cachedCrossBorderArrivals);
    if (this.cachedClimateAnomalies) this.setClimateAnomalies(this.cachedClimateAnomalies);
    if (this.cachedGpsJamming) {
      void this.setGpsJamming(this.cachedGpsJamming).catch(err => {
        console.warn('[MapContainer] GPS jamming re-init failed:', (err as Error)?.message);
      });
    }
    if (this.cachedDiseaseOutbreaks) this.setDiseaseOutbreaks(this.cachedDiseaseOutbreaks);
    if (this.cachedCyberThreats) this.setCyberThreats(this.cachedCyberThreats);
    if (this.cachedIranEvents) this.setIranEvents(this.cachedIranEvents);
    if (this.cachedNewsLocations) this.setNewsLocations(this.cachedNewsLocations);
    if (this.cachedCIIScores) this.setCIIScores(this.cachedCIIScores);
    if (this.cachedNo2Activity) this.setNo2Activity(this.cachedNo2Activity);
    if (this.cachedReservoirLevels) this.setReservoirLevels(this.cachedReservoirLevels);
    if (this.cachedRoadCameras) this.setRoadCameras(this.cachedRoadCameras);
    if (this.cachedRenewableInstallations) this.setRenewableInstallations(this.cachedRenewableInstallations);
    if (this.cachedHotspotActivity) this.updateHotspotActivity(this.cachedHotspotActivity);
    if (this.cachedEscalationFlights && this.cachedEscalationVessels) this.updateMilitaryForEscalation(this.cachedEscalationFlights, this.cachedEscalationVessels);
    if (this.cachedTrafficAnomalies) this.setTrafficAnomalies(this.cachedTrafficAnomalies);
    if (this.cachedDdosLocations) this.setDdosLocations(this.cachedDdosLocations);
    if (this.cachedChokepointData !== undefined) this.setChokepointData(this.cachedChokepointData);
    if (this.cachedChinaCorridorSelection) {
      const supported = this.applyChinaCorridorSelection(this.cachedChinaCorridorSelection);
      this.cachedOnChinaCorridorRendererCapabilityChange?.(supported);
    }
    for (const [layer, loading] of this.layerLoadingState) this.setLayerLoading(layer, loading);
    for (const [layer, hasData] of this.layerReadyState) this.setLayerReady(layer, hasData);
    if (this.cachedScenarioState !== undefined) this.applyScenarioState(this.cachedScenarioState);
    if (this.focusOutline) this.applyFocusOutline();
    if (this.orbitalTrack) this.applyOrbitalTrack();
    if (this.orbitalTarget) this.applyOrbitalTarget();
    for (const layer of this.hiddenLayerToggles) this.hideLayerToggle(layer);
    // A renderer built while the layers are hidden starts from the real toggles.
    if (this.suppressedLayers) this.drawLayers(noLayers(this.suppressedLayers));
  }

  public isDeckGLActive(): boolean {
    return this.useDeckGL;
  }

  /** Resolves once the currently selected concrete renderer can accept commands. */
  public whenRendererReady(): Promise<void> {
    if (this.rendererReady && this.hasActiveRenderer()) return Promise.resolve();
    if (this.destroyed) return Promise.reject(new Error('Map renderer is no longer available.'));
    if (this.rendererInitError) return Promise.reject(this.rendererInitError);
    this.rendererDemandRequested = true;
    this.releaseRendererDemand?.();
    return new Promise((resolve, reject) => {
      this.rendererReadyWaiters.add({ resolve, reject });
    });
  }

  /** Snapshot direct user interaction so delayed agent work cannot overwrite it. */
  public getViewportAuthorityToken(): number {
    return this.humanViewportInteractionToken;
  }

  private markHumanViewportInteraction(): void {
    this.humanViewportInteractionToken += 1;
  }

  /** Resolves after the current programmatic viewport transition is visible. */
  public async whenViewportSettled(viewportActionToken = this.viewportActionToken): Promise<void> {
    const rendererInitToken = this.rendererInitToken;
    await this.whenRendererReady();
    if (viewportActionToken !== this.viewportActionToken) {
      throw new ViewportTransitionError('viewport_superseded');
    }
    let completed = true;
    if (this.useDeckGL) {
      completed = await this.deckGLMap?.whenViewportSettled() ?? false;
    }
    // SVG viewport mutations are synchronous.
    if (viewportActionToken !== this.viewportActionToken) {
      throw new ViewportTransitionError('viewport_superseded');
    }
    if (rendererInitToken !== this.rendererInitToken) {
      throw new ViewportTransitionError('renderer_changed');
    }
    if (!completed) {
      throw new ViewportTransitionError('viewport_interrupted');
    }
  }

  public supportsLiveConflictEvents(): boolean {
    return !this.useDeckGL;
  }

  // ─── Unified public API - delegates to active map implementation ────────────

  public render(): void {
    if (this.useDeckGL) { this.deckGLMap?.render(); } else { this.svgMap?.render(); }
  }

  public resize(): void {
    if (this.useDeckGL) {
      this.deckGLMap?.resize();
    } else {
      this.svgMap?.resize();
    }
  }

  public setIsResizing(isResizing: boolean): void {
    this.isResizingInternal = isResizing;
    if (this.useDeckGL) { this.deckGLMap?.setIsResizing(isResizing); } else { this.svgMap?.setIsResizing(isResizing); }
  }

  public setView(view: MapView, zoom?: number): number {
    const viewportActionToken = ++this.viewportActionToken;
    this.initialState = zoom == null
      ? { ...this.initialState, view }
      : { ...this.initialState, view, zoom };
    if (!this.isViewportRendererReady()) {
      this.pendingViewportActions.push({ type: 'view', view, zoom, actionToken: viewportActionToken });
      this.pendingReservoirOpen = null; // a newer destination; the reservoir replays last and would override it
      return viewportActionToken;
    }
    this.applyView(view, zoom);
    return viewportActionToken;
  }

  private applyView(view: MapView, zoom?: number): void {
    if (this.useDeckGL) { this.deckGLMap?.setView(view as DeckMapView, zoom); } else { this.svgMap?.setView(view, zoom); }
  }

  public setZoom(zoom: number): void {
    const viewportActionToken = ++this.viewportActionToken;
    this.initialState = { ...this.initialState, zoom };
    if (!this.isViewportRendererReady()) {
      this.pendingViewportActions.push({ type: 'zoom', zoom, actionToken: viewportActionToken });
      return;
    }
    this.applyZoom(zoom);
  }

  private applyZoom(zoom: number): void {
    if (this.useDeckGL) { this.deckGLMap?.setZoom(zoom); } else { this.svgMap?.setZoom(zoom); }
  }

  /** `instant` jumps with no animation, so no frame between the old and new centre can be read. */
  public setCenter(lat: number, lon: number, zoom?: number, options: { instant?: boolean } = {}): number {
    const viewportActionToken = ++this.viewportActionToken;
    if (!this.isViewportRendererReady()) {
      this.pendingCenter = { lat, lon, zoom, actionToken: viewportActionToken };
      this.pendingReservoirOpen = null; // a newer destination; the reservoir replays last and would override it
      if (zoom != null) this.initialState = { ...this.initialState, zoom };
      return viewportActionToken;
    }
    this.applyCenter(lat, lon, zoom, options.instant);
    return viewportActionToken;
  }

  private applyCenter(lat: number, lon: number, zoom?: number, instant = false): void {
    const jump = instant ? [0] as const : [];
    if (this.useDeckGL) {
      this.deckGLMap?.setCenter(lat, lon, zoom, ...jump);
    } else {
      this.svgMap?.setCenter(lat, lon);
      if (zoom != null) this.svgMap?.setZoom(zoom);
    }
  }

  /**
   * Centres the map so (lat, lon) is drawn `offset` pixels from the container centre, e.g. in the part a sheet leaves visible.
   * Returns null before the renderer is ready, because the offset can only be resolved against a live camera.
   */
  public setCenterAt(lat: number, lon: number, zoom: number, offset: ScreenOffset): number | null {
    if (!this.isViewportRendererReady()) return null;
    const centre = this.useDeckGL
      ? mercatorCenterForOffset(lat, lon, zoom, offset)
      : this.svgMap?.centerForOffset(lat, lon, zoom, offset) ?? { lat, lon };
    return this.setCenter(centre.lat, centre.lon, zoom);
  }

  /** Where (lat, lon) is drawn in client coordinates, or null when the renderer cannot say or it faces away. */
  public projectToClient(lat: number, lon: number): { x: number; y: number } | null {
    if (this.useDeckGL) return this.deckGLMap?.projectToClient(lat, lon) ?? null;
    return this.svgMap?.projectToClient(lat, lon) ?? null;
  }

  /** Where the map draws, in client coordinates. */
  public getViewportRect(): DOMRect {
    return this.container.getBoundingClientRect();
  }

  public getCenter(): { lat: number; lon: number } | null {
    if (this.useDeckGL) return this.deckGLMap?.getCenter() ?? null;
    return this.svgMap?.getCenter() ?? null;
  }

  public setTimeRange(range: TimeRange): void {
    this.initialState = { ...this.initialState, timeRange: range };
    if (!this.hasActiveRenderer()) {
      this.cachedOnTimeRangeChanged?.(range);
      return;
    }
    if (this.useDeckGL) { this.deckGLMap?.setTimeRange(range); } else { this.svgMap?.setTimeRange(range); }
  }

  public getTimeRange(): TimeRange {
    if (this.useDeckGL) return this.deckGLMap?.getTimeRange() ?? this.initialState.timeRange;
    return this.svgMap?.getTimeRange() ?? this.initialState.timeRange;
  }

  public setLayers(layers: MapLayers, _options: { bypassEntitlementSanitization?: boolean } = {}): void {
    this.initialState = { ...this.initialState, layers };
    if (this.suppressedLayers) {
      this.suppressedLayers = layers;
      return;
    }
    this.drawLayers(layers);
  }

  public setWorldOverviewMode(on: boolean): void {
    const enteringWorld = on && !this.worldOverviewMode;
    this.worldOverviewMode = on;
    this.deckGLMap?.setWorldOverviewMode(on);
    this.svgMap?.setWorldOverview(on ? this.worldOverviewView : null);
    if (enteringWorld && (this.isMobile || this.rendererReady)) this.resetWorldView();
  }

  public setWorldOverview(view: WorldMapView | null): void {
    this.worldOverviewView = view;
    this.deckGLMap?.setWorldOverview(view);
    this.svgMap?.setWorldOverview(this.worldOverviewMode ? view : null);
  }

  public onWorldProjectionChanged(callback: (() => void) | null): void {
    this.worldProjectionChanged = callback;
  }

  public worldProjector(): ((lat: number, lon: number) => { x: number; y: number } | null) | null {
    if (this.deckGLMap) return (lat, lon) => this.deckGLMap?.projectToScreen(lat, lon) ?? null;
    return this.svgMap?.screenProjector() ?? null;
  }

  /** Keep both endpoints visible in the space left by the evidence drawer. */
  public focusWorldEvidence(from: [number, number], to: [number, number], drawer: DOMRect): void {
    const box = this.container.getBoundingClientRect();
    const area = visibleMapArea(box, [drawer]);
    const width = area.right - area.left;
    const height = area.bottom - area.top;
    const project = this.worldProjector();
    if (!project || width < 60 || height < 45) return;
    const padding = height < 110 ? 10 : 22;
    const margin = {
      left: area.left - box.left + padding, right: box.right - area.right + padding,
      top: area.top - box.top + padding, bottom: box.bottom - area.bottom + padding,
    };
    const source = project(from[1], from[0]);
    const target = project(to[1], to[0]);
    const period = Math.abs((project(0, 180)?.x ?? 0) - (project(0, -180)?.x ?? 0));
    if (source && target) {
      target.x = nearestWorldCopy(target.x, source.x, period);
      const midpoint = (source.x + target.x) / 2;
      const dx = nearestWorldCopy(midpoint, (margin.left + box.width - margin.right) / 2, period) - midpoint;
      if ([source, target].every(({ x, y }) => x + dx >= margin.left && x + dx <= box.width - margin.right
        && y >= margin.top && y <= box.height - margin.bottom)) return;
    }
    const targetLon = nearestWorldCopy(to[0], from[0], 360);
    const west = Math.min(from[0], targetLon);
    const east = Math.max(from[0], targetLon);
    const south = Math.max(-85, Math.min(from[1], to[1]));
    const north = Math.min(85, Math.max(from[1], to[1]));
    const fit: FocusFitBounds = {
      west, east, south, north, lonSpan: east - west, latSpan: north - south,
      center: { lon: (west + east) / 2, lat: (south + north) / 2 },
    };
    const duration = matchMedia('(prefers-reduced-motion: reduce)').matches ? 0 : 600;
    if (this.useDeckGL) {
      this.deckGLMap?.setWorldEvidenceFraming(true);
      this.deckGLMap?.fitFocusBounds(fit, 4.5, margin, duration);
    } else {
      this.svgMap?.fitFocusBounds(fit, 5, {
        width, height,
        x: (area.left + area.right - box.left - box.right) / 2,
        y: (area.top + area.bottom - box.top - box.bottom) / 2,
      }, duration);
    }
  }

  public endWorldEvidenceFocus(): void {
    this.deckGLMap?.setWorldEvidenceFraming(false);
    this.svgMap?.cancelFocusAnimation();
  }

  public onWorldLineClicked(cb: (lineId: string) => void): void {
    this.worldLineClickCallback = cb;
    this.deckGLMap?.onWorldLineClicked(cb);
  }

  public zoomBy(delta: number): void {
    if (!Number.isFinite(delta)) return;
    if (this.useDeckGL && this.deckGLMap) {
      this.deckGLMap.zoomBy(delta);
      return;
    }
    const currentZoom = this.rendererState().zoom ?? this.initialState.zoom;
    this.setZoom(Math.max(0, Math.min(22, currentZoom + delta)));
  }

  public resetWorldView(): void {
    if (this.useDeckGL) this.deckGLMap?.resetWorldView();
    else this.setView('global', 1);
  }

  private drawLayers(layers: MapLayers): void {
    this.renderUkmtoStatus(layers.ais);
    this.emergencyLayer.setEnabled(layers.aircraftEmergencies === true);
    this.notamAirspaceLayer.setEnabled(this.useDeckGL && layers.flights === true);
    if (this.useDeckGL) { this.deckGLMap?.setLayers(layers); } else { this.svgMap?.setLayers(layers); }
  }

  /**
   * Draws no data layer while `suppressed`, then draws the layers as they were.
   * getState() keeps reporting the real layers, so the share URL and the saved
   * toggles never see the hidden state.
   */
  public suppressDataLayers(suppressed: boolean): void {
    if (suppressed === (this.suppressedLayers !== null)) return;
    if (suppressed) {
      const layers = this.getState().layers;
      this.suppressedLayers = layers;
      this.drawLayers(noLayers(layers));
      return;
    }
    const layers = this.suppressedLayers!;
    this.suppressedLayers = null;
    this.drawLayers(layers);
  }

  public getState(): MapContainerState {
    const state = this.rendererState();
    return this.suppressedLayers ? { ...state, layers: this.suppressedLayers } : state;
  }

  private rendererState(): MapContainerState {
    if (this.useDeckGL) {
      const state = this.deckGLMap?.getState();
      return state ? { ...state, view: state.view as MapView } : this.initialState;
    }
    return this.svgMap?.getState() ?? this.initialState;
  }

  // ─── Data setters ────────────────────────────────────────────────────────────

  public setEarthquakes(earthquakes: Earthquake[], options: { replaceEmpty?: boolean } = {}): void {
    this.cachedEarthquakes = earthquakes;
    if (this.useDeckGL) { this.deckGLMap?.setEarthquakes(earthquakes); } else { this.svgMap?.setEarthquakes(earthquakes, options); }
  }

  public setConflictEvents(events: AcledConflictEvent[]): void {
    this.cachedConflictEvents = events;
    if (!this.useDeckGL) {
      this.svgMap?.setConflictEvents(events);
    }
  }

  public setWeatherAlerts(alerts: WeatherAlert[]): void {
    this.cachedWeatherAlerts = alerts;
    if (this.useDeckGL) { this.deckGLMap?.setWeatherAlerts(alerts); } else { this.svgMap?.setWeatherAlerts(alerts); }
  }


  public setOutages(outages: InternetOutage[]): void {
    this.cachedOutages = outages;
    if (this.useDeckGL) { this.deckGLMap?.setOutages(outages); } else { this.svgMap?.setOutages(outages); }
  }

  public setTrafficAnomalies(anomalies: ProtoTrafficAnomaly[]): void {
    this.cachedTrafficAnomalies = anomalies;
    if (this.useDeckGL) { this.deckGLMap?.setTrafficAnomalies(anomalies); }
  }

  public setDdosLocations(hits: DdosLocationHit[]): void {
    this.cachedDdosLocations = hits;
    if (this.useDeckGL) { this.deckGLMap?.setDdosLocations(hits); }
  }

  public setAisData(disruptions: AisDisruptionEvent[], density: AisDensityZone[]): void {
    this.cachedAisDisruptions = disruptions;
    this.cachedAisDensity = density;
    if (this.useDeckGL) {
      this.deckGLMap?.setAisData(disruptions, density);
    } else {
      this.svgMap?.setAisData(disruptions, density);
    }
  }

  public setUkmtoIncidents(incidents: UkmtoMapIncident[]): void {
    this.cachedUkmtoIncidents = incidents;
    if (this.useDeckGL) this.deckGLMap?.setUkmtoIncidents(incidents);
    else this.svgMap?.setUkmtoIncidents(incidents);
  }

  public setUkmtoSnapshot(snapshot: ListUkmtoIncidentsResponse): void {
    this.cachedUkmtoSnapshot = snapshot;
    this.setUkmtoIncidents(snapshot.incidents.map(item => ({ ...item, stale: snapshot.stale })));
    this.renderUkmtoStatus();
  }

  private renderUkmtoStatus(enabled = this.getState().layers.ais): void {
    let status = this.container.querySelector<HTMLDivElement>('.ukmto-map-status');
    const snapshot = this.cachedUkmtoSnapshot;
    if (!snapshot || !enabled) {
      status?.remove();
      return;
    }
    if (!status) {
      status = document.createElement('div');
      status.className = 'ukmto-map-status';
      status.setAttribute('role', 'status');
      this.container.appendChild(status);
    }
    const key = !snapshot.dataAvailable ? 'unavailable' : snapshot.stale ? 'stale' : snapshot.incidents.length === 0 ? 'empty' : 'current';
    const checked = snapshot.fetchedAt ? ` · ${new Date(snapshot.fetchedAt).toISOString().slice(0, 16).replace('T', ' ')} UTC` : '';
    status.textContent = `UKMTO · ${t(`ukmto.${key}`)}${checked}`;
  }

  public setProtests(events: SocialUnrestEvent[]): void {
    this.cachedProtests = events;
    if (this.useDeckGL) {
      this.deckGLMap?.setProtests(events);
    } else {
      this.svgMap?.setProtests(events);
    }
  }

  public setFlightDelays(delays: AirportDelayAlert[]): void {
    this.cachedFlightDelays = delays;
    if (this.useDeckGL) {
      this.deckGLMap?.setFlightDelays(delays);
    } else {
      this.svgMap?.setFlightDelays(delays);
    }
  }

  public setAircraftPositions(positions: PositionSample[]): void {
    this.cachedAircraftPositions = positions;
    if (this.useDeckGL) {
      this.deckGLMap?.setAircraftPositions(positions);
    } else {
      this.svgMap?.setAircraftPositions(positions);
    }
  }

  public setMilitaryFlights(flights: MilitaryFlight[], clusters: MilitaryFlightCluster[] = []): void {
    this.cachedMilitaryFlights = flights;
    this.cachedMilitaryFlightClusters = clusters;
    if (this.useDeckGL) { this.deckGLMap?.setMilitaryFlights(flights, clusters); } else { this.svgMap?.setMilitaryFlights(flights, clusters); }
  }

  public setMilitaryVessels(vessels: MilitaryVessel[], clusters: MilitaryVesselCluster[] = []): void {
    this.cachedMilitaryVessels = vessels;
    this.cachedMilitaryVesselClusters = clusters;
    if (this.useDeckGL) { this.deckGLMap?.setMilitaryVessels(vessels, clusters); } else { this.svgMap?.setMilitaryVessels(vessels, clusters); }
  }

  public setNaturalEvents(events: NaturalEvent[]): void {
    this.cachedNaturalEvents = events;
    if (this.useDeckGL) { this.deckGLMap?.setNaturalEvents(events); } else { this.svgMap?.setNaturalEvents(events); }
  }

  public setFires(fires: FireMarker[]): void {
    this.cachedFires = fires;
    if (this.useDeckGL) {
      this.deckGLMap?.setFires(fires);
    } else {
      this.svgMap?.setFires(fires);
    }
  }


  public setUcdpEvents(events: UcdpGeoEvent[]): void {
    this.cachedUcdpEvents = events;
    if (this.useDeckGL) {
      this.deckGLMap?.setUcdpEvents(events);
    }
  }

  public setDisplacementFlows(flows: DisplacementFlow[]): void {
    this.cachedDisplacementFlows = flows;
    if (this.useDeckGL) {
      this.deckGLMap?.setDisplacementFlows(flows);
    } else {
      this.svgMap?.setDisplacementFlows(flows);
    }
  }

  public setCrossBorderArrivals(data: CrossBorderData): void {
    this.cachedCrossBorderArrivals = data;
    if (this.useDeckGL) {
      this.deckGLMap?.setCrossBorderArrivals(data);
    } else {
      this.svgMap?.setCrossBorderArrivals(data);
    }
  }

  public setInternalDisplacement(data: InternalDisplacementData): void {
    this.cachedInternalDisplacement = data;
    if (this.useDeckGL) {
      this.deckGLMap?.setInternalDisplacement(data);
    } else {
      this.svgMap?.setInternalDisplacement(data);
    }
  }

  public setClimateAnomalies(anomalies: ClimateAnomaly[]): void {
    this.cachedClimateAnomalies = anomalies;
    if (this.useDeckGL) {
      this.deckGLMap?.setClimateAnomalies(anomalies);
    }
  }

  public async setGpsJamming(hexes: GpsJamHex[]): Promise<void> {
    this.cachedGpsJamming = hexes;
    if (this.useDeckGL) {
      await this.deckGLMap?.setGpsJamming(hexes);
    }
  }

  public setDiseaseOutbreaks(outbreaks: DiseaseOutbreakItem[]): void {
    this.cachedDiseaseOutbreaks = outbreaks;
    if (this.useDeckGL) this.deckGLMap?.setDiseaseOutbreaks(outbreaks);
  }

  public setCyberThreats(threats: CyberThreat[]): void {
    this.cachedCyberThreats = threats;
    if (this.useDeckGL) {
      this.deckGLMap?.setCyberThreats(threats);
    } else {
      this.svgMap?.setCyberThreats(threats);
    }
  }

  public setIranEvents(events: IranEvent[]): void {
    this.cachedIranEvents = events;
    if (this.useDeckGL) {
      this.deckGLMap?.setIranEvents(events);
    } else {
      this.svgMap?.setIranEvents(events);
    }
  }

  public setNewsLocations(data: NewsLocationMarker[]): void {
    this.cachedNewsLocations = data;
    if (this.useDeckGL) {
      this.deckGLMap?.setNewsLocations(data);
    } else {
      this.svgMap?.setNewsLocations(data);
    }
  }




  public setChokepointData(data: GetChokepointStatusResponse | null): void {
    this.cachedChokepointData = data;
    if (this.useDeckGL) { this.deckGLMap?.setChokepointData(data); return; }
    this.svgMap?.setChokepointData(data);
  }

  private applyChinaCorridorSelection(corridor: ChinaCorridorControlTower): boolean {
    if (this.useDeckGL) {
      this.deckGLMap?.setChinaCorridorSelection(corridor);
      return true;
    }
    const { center, bounds } = projectChinaCorridorOverlay(corridor);
    const span = Math.max(bounds[2] - bounds[0], bounds[3] - bounds[1]);
    this.setCenter(center.lat, center.lon, span > 25 ? 3 : span > 8 ? 4 : 5);
    return false;
  }

  public setChinaCorridorSelection(
    corridor: ChinaCorridorControlTower,
  ): boolean | undefined {
    this.cachedChinaCorridorSelection = corridor;
    if (!this.hasActiveRenderer()) return undefined;
    return this.applyChinaCorridorSelection(corridor);
  }

  public setOnChinaCorridorRendererCapabilityChange(
    callback: (supported: boolean) => void,
  ): void {
    this.cachedOnChinaCorridorRendererCapabilityChange = callback;
  }

  public setCIIScores(scores: CIIScore[]): void {
    this.cachedCIIScores = scores;
    if (this.useDeckGL) { this.deckGLMap?.setCIIScores(scores); }
  }

  public setReservoirLevels(reservoirs: ReservoirLevel[]): void {
    this.cachedReservoirLevels = reservoirs;
    if (this.useDeckGL) this.deckGLMap?.setReservoirLevels(reservoirs);
    else this.svgMap?.setReservoirLevels(reservoirs);
  }

  public setRoadCameras(cameras: RoadCamera[]): void {
    this.cachedRoadCameras = cameras;
    if (this.useDeckGL) this.deckGLMap?.setRoadCameras(cameras);
    else this.svgMap?.setRoadCameras(cameras);
  }

  /** Centre the map on a reservoir and open its popup (Strategic Water Levels row click). */
  public openReservoir(reservoir: ReservoirLevel): void {
    ++this.viewportActionToken;
    this.showReservoir(reservoir);
  }

  private showReservoir(reservoir: ReservoirLevel): void {
    // A renderer switch clears the renderer before its async init finishes; keep the
    // latest selection and replay it on readiness, as openChokepoint does.
    if (!this.isChokepointRendererReady()) {
      this.pendingReservoirOpen = reservoir;
      return;
    }
    this.pendingReservoirOpen = null;
    if (this.useDeckGL) this.deckGLMap?.openReservoir(reservoir);
    else this.svgMap?.openReservoir(reservoir);
  }

  public setNo2Activity(snapshot: No2ActivitySnapshot | null): void {
    this.cachedNo2Activity = snapshot;
    if (this.useDeckGL) this.deckGLMap?.setNo2Activity(snapshot);
  }


  public setRenewableInstallations(installations: RenewableInstallation[]): void {
    this.cachedRenewableInstallations = installations;
    if (this.useDeckGL) {
      this.deckGLMap?.setRenewableInstallations(installations);
    }
    // SVG map does not support renewable installations layer
  }

  public updateHotspotActivity(news: NewsItem[]): void {
    this.cachedHotspotActivity = news;
    if (this.useDeckGL) {
      this.deckGLMap?.updateHotspotActivity(news);
    } else {
      this.svgMap?.updateHotspotActivity(news);
    }
  }

  public updateMilitaryForEscalation(flights: MilitaryFlight[], vessels: MilitaryVessel[]): void {
    this.cachedEscalationFlights = flights;
    this.cachedEscalationVessels = vessels;
    if (this.useDeckGL) {
      this.deckGLMap?.updateMilitaryForEscalation(flights, vessels);
    } else {
      this.svgMap?.updateMilitaryForEscalation(flights, vessels);
    }
  }

  public getHotspotDynamicScore(hotspotId: string) {
    if (this.useDeckGL) {
      return this.deckGLMap?.getHotspotDynamicScore(hotspotId);
    }
    return this.svgMap?.getHotspotDynamicScore(hotspotId);
  }

  public highlightAssets(assets: RelatedAsset[] | null): void {
    if (this.useDeckGL) {
      this.deckGLMap?.highlightAssets(assets);
    } else {
      this.svgMap?.highlightAssets(assets);
    }
  }

  // ─── Callback setters ────────────────────────────────────────────────────────

  public onHotspotClicked(callback: (hotspot: Hotspot) => void): void {
    this.cachedOnHotspotClicked = callback;
    if (this.useDeckGL) { this.deckGLMap?.setOnHotspotClick(callback); } else { this.svgMap?.onHotspotClicked(callback); }
  }

  public onTimeRangeChanged(callback: (range: TimeRange) => void): void {
    this.cachedOnTimeRangeChanged = callback;
    if (this.useDeckGL) { this.deckGLMap?.setOnTimeRangeChange(callback); } else { this.svgMap?.onTimeRangeChanged(callback); }
  }

  public setOnLayerChange(callback: (layer: keyof MapLayers, enabled: boolean, source: 'user' | 'programmatic') => void): void {
    this.cachedOnLayerChange = callback;
    const notify = (layer: keyof MapLayers, enabled: boolean, source: 'user' | 'programmatic'): void => {
      if (this.suppressedLayers) {
        this.suppressedLayers = { ...this.suppressedLayers, [layer]: enabled };
        this.initialState = { ...this.initialState, layers: { ...this.initialState.layers, [layer]: enabled } };
        // The renderer drew the toggled layer; hide it again until the layers come back.
        if (enabled) this.drawLayers(noLayers(this.suppressedLayers));
        callback(layer, enabled, source);
        return;
      }
      if (layer === 'ais') this.renderUkmtoStatus(enabled);
      if (layer === 'aircraftEmergencies') this.emergencyLayer.setEnabled(enabled);
      if (layer === 'flights') this.notamAirspaceLayer.setEnabled(this.useDeckGL && enabled);
      callback(layer, enabled, source);
    };
    if (this.useDeckGL) { this.deckGLMap?.setOnLayerChange(notify); } else { this.svgMap?.setOnLayerChange(notify); }
  }

  public setOnAircraftPositionsUpdate(callback: (positions: PositionSample[]) => void): void {
    this.cachedOnAircraftPositionsUpdate = callback;
    if (this.useDeckGL) {
      this.deckGLMap?.setOnAircraftPositionsUpdate(callback);
    }
  }

  public getBbox(): string | null {
    if (this.useDeckGL) return this.deckGLMap?.getBbox() ?? null;
    return null;
  }

  public onStateChanged(callback: (state: MapContainerState) => void): void {
    this.cachedOnStateChanged = callback;
    if (this.useDeckGL) {
      this.deckGLMap?.setOnStateChange((state) => {
        callback({ ...state, view: state.view as MapView });
      });
    } else {
      this.svgMap?.onStateChanged(callback);
    }
  }

  public getHotspotLevels(): Record<string, string> {
    if (this.useDeckGL) {
      return this.deckGLMap?.getHotspotLevels() ?? {};
    }
    return this.svgMap?.getHotspotLevels() ?? {};
  }

  public setHotspotLevels(levels: Record<string, string>): void {
    if (this.useDeckGL) {
      this.deckGLMap?.setHotspotLevels(levels);
    } else {
      this.svgMap?.setHotspotLevels(levels);
    }
  }

  public initEscalationGetters(): void {
    this.escalationGettersRequested = true;
    this.applyEscalationGetters();
  }

  private applyEscalationGetters(): void {
    if (this.useDeckGL) {
      this.deckGLMap?.initEscalationGetters();
    } else {
      this.svgMap?.initEscalationGetters();
    }
  }

  // UI visibility methods
  public hideLayerToggle(layer: keyof MapLayers): void {
    this.hiddenLayerToggles.add(layer);
    if (this.useDeckGL) {
      this.deckGLMap?.hideLayerToggle(layer);
    } else {
      this.svgMap?.hideLayerToggle(layer);
    }
  }

  public setLayerLoading(layer: keyof MapLayers, loading: boolean): void {
    this.layerLoadingState.set(layer, loading);
    if (this.useDeckGL) {
      this.deckGLMap?.setLayerLoading(layer, loading);
    } else {
      this.svgMap?.setLayerLoading(layer, loading);
    }
  }

  public setLayerReady(layer: keyof MapLayers, hasData: boolean): void {
    this.layerReadyState.set(layer, hasData);
    if (this.useDeckGL) {
      this.deckGLMap?.setLayerReady(layer, hasData);
    } else {
      this.svgMap?.setLayerReady(layer, hasData);
    }
  }

  public flashAssets(assetType: AssetType, ids: string[]): void {
    if (this.useDeckGL) {
      this.deckGLMap?.flashAssets(assetType, ids);
    }
    // SVG map doesn't have flashAssets - only supported in deck.gl mode
  }

  // Layer enable/disable and trigger methods
  public enableLayer(layer: keyof MapLayers): void {
    this.initialState = {
      ...this.initialState,
      layers: { ...this.initialState.layers, [layer]: true },
    };
    if (this.suppressedLayers) {
      // Saved now and drawn when the layers come back.
      if (this.suppressedLayers[layer]) return;
      this.suppressedLayers = { ...this.suppressedLayers, [layer]: true };
      this.cachedOnLayerChange?.(layer, true, 'programmatic');
      return;
    }
    if (!this.hasActiveRenderer()) return;
    if (this.useDeckGL) {
      this.deckGLMap?.enableLayer(layer);
    } else {
      this.svgMap?.enableLayer(layer);
    }
    // The renderer reports the change through onLayerChange, which also starts
    // the emergency feed. Start it here too in case no listener is attached yet.
    if (layer === 'aircraftEmergencies') this.emergencyLayer.setEnabled(this.getState().layers.aircraftEmergencies === true);
    if (layer === 'flights') this.notamAirspaceLayer.setEnabled(this.useDeckGL && this.getState().layers.flights === true);
  }

  public triggerHotspotClick(id: string): void {
    if (this.useDeckGL) {
      this.deckGLMap?.triggerHotspotClick(id);
    } else {
      this.svgMap?.triggerHotspotClick(id);
    }
  }

  public triggerConflictClick(id: string): void {
    if (this.useDeckGL) {
      this.deckGLMap?.triggerConflictClick(id);
    } else {
      this.svgMap?.triggerConflictClick(id);
    }
  }

  public triggerBaseClick(id: string): void {
    if (this.useDeckGL) {
      this.deckGLMap?.triggerBaseClick(id);
    } else {
      this.svgMap?.triggerBaseClick(id);
    }
  }

  public triggerPipelineClick(id: string): void {
    if (this.useDeckGL) {
      this.deckGLMap?.triggerPipelineClick(id);
    } else {
      this.svgMap?.triggerPipelineClick(id);
    }
  }

  public triggerDatacenterClick(id: string): void {
    if (this.useDeckGL) {
      this.deckGLMap?.triggerDatacenterClick(id);
    } else {
      this.svgMap?.triggerDatacenterClick(id);
    }
  }

  public triggerNuclearClick(id: string): void {
    if (this.useDeckGL) {
      this.deckGLMap?.triggerNuclearClick(id);
    } else {
      this.svgMap?.triggerNuclearClick(id);
    }
  }

  // Pan to a chokepoint and open its waterway popup.
  public openChokepoint(id: string): void {
    ++this.viewportActionToken;
    this.showChokepoint(id);
  }

  private showChokepoint(id: string): void {
    if (!this.isChokepointRendererReady()) {
      this.pendingChokepointOpen = id;
      this.pendingReservoirOpen = null; // a newer destination; the reservoir replays last and would override it
      return;
    }
    this.pendingChokepointOpen = null;
    if (this.useDeckGL) {
      this.deckGLMap?.openChokepoint(id);
    } else {
      this.svgMap?.openChokepoint(id);
    }
  }

  public flashLocation(lat: number, lon: number, durationMs?: number): void {
    if (this.useDeckGL) {
      this.deckGLMap?.flashLocation(lat, lon, durationMs);
    } else {
      this.svgMap?.flashLocation(lat, lon, durationMs);
    }
  }

  public onNewsClicked(callback: (item: Pick<NewsLocationMarker, 'article' | 'title'>) => void): void {
    this.cachedOnNewsClicked = callback;
    if (this.useDeckGL) { this.deckGLMap?.setOnNewsClick(callback); } else { this.svgMap?.setOnNewsClick(callback); }
  }

  public onCountryClicked(callback: (country: CountryClickPayload) => void): void {
    this.cachedOnCountryClicked = callback;
    if (this.useDeckGL) { this.deckGLMap?.setOnCountryClick(callback); } else { this.svgMap?.setOnCountryClick(callback); }
  }

  public onMapContextMenu(callback: (payload: { lat: number; lon: number; screenX: number; screenY: number; countryCode?: string; countryName?: string }) => void): void {
    this.cachedOnMapContextMenu = callback;
    if (this.useDeckGL) { this.deckGLMap?.setOnMapContextMenu(callback); }
  }

  public fitCountry(code: string): void {
    if (this.useDeckGL) {
      this.deckGLMap?.fitCountry(code);
    } else {
      this.svgMap?.fitCountry(code);
    }
  }

  /**
   * Dashboard focus (#10453). Outlines the chosen countries solid and the
   * neighbours lighter on whichever renderer is active (and on any renderer
   * switched to later), and, when `fit` is set, frames the chosen countries
   * only. Markers are never filtered. Null removes the outline and leaves
   * the view where it is.
   *
   * The fit is a viewport command like setView or setCenter, ordered by the
   * same action token. It is dropped when, before it runs, a later viewport
   * command lands (a team dashboard's saved view, a region pick, an agent
   * action) or the user moves the map. Before the renderer is ready it
   * queues with the other pending viewport commands.
   */
  public setFocusScope(focus: MapFocusOutline | null, options: { fit: boolean }): void {
    const previousChosen = new Set(this.focusOutline?.chosen ?? []);
    const nextChosen = new Set(focus?.chosen ?? []);
    const chosenChanged = previousChosen.size !== nextChosen.size
      || [...nextChosen].some((code) => !previousChosen.has(code));
    this.focusOutline = focus
      ? { chosen: [...focus.chosen], neighbours: [...focus.neighbours] }
      : null;
    this.applyFocusOutline();
    if (!focus) {
      this.focusFitSeq += 1;
      return;
    }
    if (!options.fit) {
      if (chosenChanged) this.focusFitSeq += 1;
      return;
    }
    const seq = ++this.focusFitSeq;
    const actionToken = ++this.viewportActionToken;
    const authority = this.humanViewportInteractionToken;
    const chosen = [...focus.chosen];
    void loadFocusMap().then(({ focusSingleWorldFitBounds, FOCUS_FIT_MAX_ZOOM }) => {
      if (this.destroyed || seq !== this.focusFitSeq) return;
      if (actionToken !== this.viewportActionToken || authority !== this.humanViewportInteractionToken) return;
      const flatFit = focusSingleWorldFitBounds(chosen);
      if (!flatFit) return;
      const action: Extract<PendingViewportAction, { type: 'focus' }> = {
        type: 'focus',
        flatFit,
        maxZoom: FOCUS_FIT_MAX_ZOOM,
        authority,
        actionToken,
        seq,
      };
      if (!this.isViewportRendererReady()) {
        this.pendingViewportActions.push(action);
        return;
      }
      this.applyFocusFit(action);
    }).catch((error: unknown) => {
      console.warn('[MapContainer] Focus fit failed to load', error);
    });
  }

  private applyFocusOutline(): void {
    const outline = this.focusOutline;
    this.deckGLMap?.setFocusOutline(outline);
    this.svgMap?.setFocusOutline(outline);
  }

  private applyFocusFit(action: Extract<PendingViewportAction, { type: 'focus' }>): void {
    if (this.useDeckGL) this.deckGLMap?.fitFocusBounds(action.flatFit, action.maxZoom);
    else this.svgMap?.fitFocusBounds(action.flatFit);
  }

  /** Draws a satellite pass's ground track and sensor footprint; null removes it. */
  public setOrbitalTrack(track: PassTrack | null): void {
    this.orbitalTrack = track;
    this.orbitalTrackMarker = null;
    this.applyOrbitalTrack();
  }

  /** Moves the replay marker along the drawn pass; null hides it. */
  public setOrbitalTrackMarker(point: TrackPoint | null): void {
    if (!this.orbitalTrack) return;
    this.orbitalTrackMarker = point;
    this.deckGLMap?.setOrbitalTrackMarker(point);
    this.svgMap?.setOrbitalTrackMarker(point);
  }

  /** Pins the point a satellite lookup is about; null removes the pin. */
  public setOrbitalTarget(target: OrbitalTarget | null): void {
    this.orbitalTarget = target;
    this.applyOrbitalTarget();
  }

  /** Frames a box on the active map, longitudes continuous so a box over the antimeridian stays local. */
  public frameOrbitalBounds(bounds: FrameBounds, occluders: DOMRect[] = []): void {
    const [[west, south], [east, north]] = bounds;
    const lonSpan = Math.max(east - west, 0.05);
    const latSpan = Math.max(north - south, 0.05);
    const centerLon = ((((west + east) / 2) + 540) % 360) - 180;
    const westLon = (((west + 540) % 360) - 180);
    const fit: FocusFitBounds = { south, north, west: westLon, east: westLon + lonSpan, lonSpan, latSpan, center: { lat: (south + north) / 2, lon: centerLon } };
    if (this.useDeckGL) this.deckGLMap?.frameOrbitalBounds(bounds, occluders);
    else {
      const box = this.container.getBoundingClientRect();
      const area = visibleMapArea(box, occluders);
      this.svgMap?.fitFocusBounds(fit, SVG_ORBITAL_MAX_ZOOM, {
        width: area.right - area.left,
        height: area.bottom - area.top,
        x: (area.left + area.right - box.left - box.right) / 2,
        y: (area.top + area.bottom - box.top - box.bottom) / 2,
      });
    }
  }

  private applyOrbitalTarget(): void {
    this.deckGLMap?.setOrbitalTarget(this.orbitalTarget);
    this.svgMap?.setOrbitalTarget(this.orbitalTarget);
  }

  private applyOrbitalTrack(): void {
    this.deckGLMap?.setOrbitalTrack(this.orbitalTrack, this.orbitalTrackMarker);
    this.svgMap?.setOrbitalTrack(this.orbitalTrack, this.orbitalTrackMarker);
  }

  public highlightCountry(code: string): void {
    if (this.useDeckGL) {
      this.deckGLMap?.highlightCountry(code);
    }
  }

  public clearCountryHighlight(): void {
    if (this.useDeckGL) {
      this.deckGLMap?.clearCountryHighlight();
    }
  }

  public setRenderPaused(paused: boolean): void {
    if (this.useDeckGL) {
      this.deckGLMap?.setRenderPaused(paused);
    }
  }

  // ─── Route Highlight ─────────────────────────────────────────────────────────

  public highlightRoute(routeIds: string[]): void {
    this.deckGLMap?.highlightRoute(routeIds);
  }

  public highlightLane(
    lane: { routeId: string; path: [number, number][]; chokepointIds: string[] },
    occluder?: { left: number; right: number },
  ): void {
    this.deckGLMap?.highlightLane(lane, occluder);
  }

  public clearHighlightedRoute(): void {
    this.deckGLMap?.clearHighlightedRoute();
  }

  public setBypassRoutes(corridors: Array<{fromPort: [number, number]; toPort: [number, number]}>): void {
    this.deckGLMap?.setBypassRoutes(corridors);
  }

  public clearBypassRoutes(): void {
    this.deckGLMap?.clearBypassRoutes();
  }

  public zoomToRoutes(routeIds: string[]): void {
    this.deckGLMap?.zoomToRoutes(routeIds);
  }

  // ─── Scenario Engine ─────────────────────────────────────────────────────────

  public setSupplyChainPanel(panel: import('@/components/SupplyChainPanel').SupplyChainPanel): void {
    this.supplyChainPanel = panel;
  }

  /**
   * Activate a scenario across all active renderers.
   *
   * @param scenarioId  Template ID from scenario-templates.ts
   * @param result      Computed result from the scenario worker
   */
  private applyScenarioState(state: ScenarioVisualState | null): void {
    this.deckGLMap?.setScenarioState(state);
    this.svgMap?.setScenarioState(state);
  }

  public activateScenario(scenarioId: string, result: ScenarioResult): void {
    const state: ScenarioVisualState = {
      scenarioId,
      disruptedChokepointIds: result.template?.disruptionPct === 0 ? [] : result.affectedChokepointIds,
      affectedIso2s: result.topImpactCountries.filter(c => c.totalImpact > 0).map(c => c.iso2),
    };
    this.cachedScenarioState = state;
    this.applyScenarioState(state);
    this.supplyChainPanel?.showScenarioSummary(scenarioId, result);
  }

  /**
   * Deactivate the current scenario and restore normal visual state.
   */
  public deactivateScenario(): void {
    this.cachedScenarioState = null;
    this.applyScenarioState(null);
    this.supplyChainPanel?.hideScenarioSummary();
  }

  // Utility methods
  public isDeckGLMode(): boolean {
    return this.useDeckGL;
  }

  public isMobileMode(): boolean {
    return this.isMobile;
  }

  public destroy(): void {
    this.emergencyLayer.destroy();
    this.notamAirspaceLayer.destroy();
    this.destroyed = true;
    this.container.removeEventListener('pointerdown', this.invalidateViewportAuthority);
    this.container.removeEventListener('wheel', this.invalidateViewportAuthority);
    this.container.removeEventListener('touchstart', this.invalidateViewportAuthority);
    this.container.removeEventListener('keydown', this.invalidateViewportAuthority);
    this.rendererReady = false;
    const rendererReadyWaiters = Array.from(this.rendererReadyWaiters);
    this.rendererReadyWaiters.clear();
    for (const waiter of rendererReadyWaiters) {
      waiter.reject(new Error('Map renderer is no longer available.'));
    }
    this.releaseRendererDemand = null;
    this.resizeObserver?.disconnect();
    this.rendererDemandCleanup?.();
    this.rendererDemandCleanup = null;
    this.rendererInitToken++;
    this.deckGLMap?.destroy();
    this.svgMap?.destroy();
    this.clearCache();
  }

  private clearCache(): void {
    this.cachedOnStateChanged = null;
    this.cachedOnLayerChange = null;
    this.cachedOnTimeRangeChanged = null;
    this.cachedOnCountryClicked = null;
    this.cachedOnNewsClicked = null;
    this.cachedOnHotspotClicked = null;
    this.cachedOnAircraftPositionsUpdate = null;
    this.cachedOnMapContextMenu = null;
    this.cachedOnChinaCorridorRendererCapabilityChange = null;
    this.cachedEarthquakes = null;
    this.cachedConflictEvents = null;
    this.cachedWeatherAlerts = null;
    this.cachedOutages = null;
    this.cachedAisDisruptions = null;
    this.cachedUkmtoIncidents = null;
    this.cachedUkmtoSnapshot = null;
    this.cachedReservoirLevels = null;
    this.cachedAisDensity = null;
    this.cachedProtests = null;
    this.cachedFlightDelays = null;
    this.cachedAircraftPositions = null;
    this.cachedMilitaryFlights = null;
    this.cachedMilitaryFlightClusters = null;
    this.cachedMilitaryVessels = null;
    this.cachedMilitaryVesselClusters = null;
    this.cachedNaturalEvents = null;
    this.cachedFires = null;
    this.cachedUcdpEvents = null;
    this.cachedDisplacementFlows = null;
    this.cachedClimateAnomalies = null;
    this.cachedGpsJamming = null;
    this.cachedDiseaseOutbreaks = null;
    this.cachedCyberThreats = null;
    this.cachedIranEvents = null;
    this.cachedNewsLocations = null;
    this.cachedCIIScores = null;
    this.cachedRenewableInstallations = null;
    this.cachedHotspotActivity = null;
    this.cachedEscalationFlights = null;
    this.cachedEscalationVessels = null;
    this.cachedTrafficAnomalies = null;
    this.cachedDdosLocations = null;
    this.cachedChokepointData = undefined;
    this.cachedChinaCorridorSelection = null;
    this.pendingCenter = null;
    this.pendingViewportActions = [];
    this.pendingChokepointOpen = null;
    this.pendingReservoirOpen = null;
    this.hiddenLayerToggles.clear();
    this.layerLoadingState.clear();
    this.layerReadyState.clear();
    this.cachedScenarioState = undefined;
    this.escalationGettersRequested = false;
  }
}
