import type { AppContext } from '@/app/app-context';
import { WorldMasthead, WorldZoomControls, WorldStatusBanner } from '@/components/world/WorldChrome';
import { BattleEvidenceDrawer, BattleMapChrome, battleButton, battleNode, impactRow } from '@/components/world/BattleMapChrome';
import { BattleMapOverlay } from '@/components/world/BattleMapOverlay';
import { WorldCountryDrawer } from '@/components/world/WorldCountryDrawer';
import { WorldAlertScreen } from '@/app/world-alert-screen';
import { loadAlerts } from '@/services/alerts';
import { getFirstScreenView, setFirstScreenView, type FirstScreenView } from '@/services/world-first-screen-prefs';
import { WorldLensWorkbench } from '@/components/world/WorldLensWorkbench';
import { preloadCountryGeometry } from '@/services/country-geometry';
import { loadWorldOverview, setWorldMark } from '@/services/world-overview';
import { buildCountryDrawerData, countryName, endpointCoord } from '@/services/world-overview-view';
import { battleCountryLabels, battleEndpoint, buildBattleView, buildCountryEventMarkers, filterImpactWindow, type ImpactWindow } from '@/services/battle-map-view';
import { loadImpactLinks, type CountryImpactEvent, type GetImpactLinksResponse, type ImpactLink } from '@/services/impact-links';
import { isImpactKind, type ImpactKind } from '@/config/battle-map';
import { buildSupplementalTickerItems, loadTickerItems } from '@/services/world-ticker';
import { loadFundingStress } from '@/services/funding-stress';
import type { FundingStress } from '@/services/funding-stress';
import { loadTreasuryAuctions, type TreasuryAuctions } from '@/services/treasury-auctions';
import { globalIndicatorEvents, globalIndicatorGauges, loadGlobalIndicators, type GlobalIndicators } from '@/services/global-indicators';
import { renderGlobalGauges } from '@/components/world/WorldGlobalGauges';
import { getCurrentLanguage } from '@/services/i18n';
import { loadIodaOutages } from '@/services/internet-outages-ioda';
import { loadFederalRegister } from '@/services/federal-register';
import type { IodaOutage } from '@/services/internet-outages-ioda';
import { loadEuGasFlows } from '@/services/eu-gas-flows';
import type { EuGasFlows } from '@/services/eu-gas-flows';
import { getCurrentTheme, setTheme } from '@/utils/theme-manager';
import { kstDate } from '../../shared/world-overview.js';
import type { CountryDrawerData, FederalRegisterDocument, WorldMapView, WorldMarkRequest } from '@/types/world-overview';
import type { BreakingAlert } from '@/services/breaking-news-alerts';
import { WorldClockStrip, WorldEventLog, WorldThreatBadge } from '@/components/world/WorldOps';
import { buildOpsEvents, computeOpsMetrics } from '@/services/world-ops';
import { loadKrEcosMacro } from '@/services/kr-ecos';
import type { KrEcosMacro } from '@/services/kr-ecos';
import { loadKrCustomsTrade } from '@/services/kr-customs-trade';
import type { KrCustomsTrade } from '@/services/kr-customs-trade';
import { loadKrDartDisclosures } from '@/services/kr-dart';
import type { KrDartDisclosure } from '@/services/kr-dart';

export interface WorldFirstScreenSlots {
  root: HTMLElement;
  masthead: HTMLElement;
  dispatch: HTMLElement;
  stage: HTMLElement;
  shelf: HTMLElement;
}

type WorldSnapshot = NonNullable<Awaited<ReturnType<typeof loadWorldOverview>>['snapshot']>;
const RELOAD_AFTER_MS = 10 * 60 * 1000;
const TICKER_REFRESH_MS = 5 * 60 * 1000;

export function mountWorldFirstScreen(
  ctx: AppContext,
  slots: WorldFirstScreenSlots,
  hooks: { openFullView(): void; openCountryBrief(iso2: string): void },
): { destroy(): void; onEnter(): void; onLeave(): void } {
  if (!ctx.map) throw new Error('MapContainer must exist before mounting the world first screen');
  const map = ctx.map!;
  let snapshot: WorldSnapshot | null = null;
  let currentView: WorldMapView | null = null;
  let selectedIso2: string | null = null;
  let selectedLink: ImpactLink | null = null;
  let selectedEvent: CountryImpactEvent | null = null;
  let selectedAlert: BreakingAlert | null = null;
  let returnCountry: string | null = null;
  let selectionTrigger: HTMLElement | SVGElement | null = null;
  let linkListOpen = false;
  let frontOnly = false;
  let impactWindow: ImpactWindow = '7d';
  const activeKinds = new Set<ImpactKind>();
  let domestic = false;
  let impactData: GetImpactLinksResponse | null = null;
  let impactLoading = false;
  let impactError = false;
  let battle = buildBattleView([], {}, 0, null, null);
  let filteredLinks: ImpactLink[] = [];
  let countryEvents: CountryImpactEvent[] = [];
  let lastLoadedAt = 0;
  let loadGeneration = 0;
  let destroyed = false;
  let fundingStress: FundingStress | null = null;
  let treasuryAuctions: TreasuryAuctions | null = null;
  let globalIndicators: GlobalIndicators | null = null;
  let outages: IodaOutage[] = [];
  let federalRegister: FederalRegisterDocument[] = [];
  let gasFlows: EuGasFlows | null = null;
  let krEcos: KrEcosMacro | null = null;
  let krTrade: KrCustomsTrade | null = null;
  let krDisclosures: KrDartDisclosure[] = [];
  let extrasLoadedAt = 0;
  let extrasLoading = false;
  let extrasTimer: ReturnType<typeof setInterval> | null = null;
  let worldShown = true;
  // Alert-centred map by default; the lens workbench is the frozen "세계 분석" view.
  let view: FirstScreenView = getFirstScreenView();
  const breakingAlerts: BreakingAlert[] = [];

  slots.root.classList.add('wfs-root', 'battle-map', 'world-lens');
  slots.root.classList.toggle('wfs-view-alerts', view === 'alerts');
  slots.root.classList.toggle('wfs-view-analysis', view === 'analysis');
  map.setWorldOverviewMode(true);

  const masthead = new WorldMasthead({
    onToggleTheme: () => setTheme(getCurrentTheme() === 'dark' ? 'light' : 'dark'),
    onOpenFullView: hooks.openFullView,
    onTickerClick: () => {
      hooks.openFullView();
      window.dispatchEvent(new CustomEvent('wm:reveal-panel', { detail: { panelId: 'markets' } }));
    },
  });
  let logOpen = false;
  const chrome = new BattleMapChrome({
    toggleLog: () => {
      chrome.more.hidePopover?.();
      if (!logOpen) clearSelection(false);
      setLogOpen(!logOpen);
      if (logOpen) logHeader.querySelector('button')?.focus();
    },
    chooseKind: toggleKind,
    allKinds: () => { activeKinds.clear(); frontOnly = false; applyFilters(); },
    showList: showLinkList,
    setWindow: changeWindow,
    toggleDomestic: () => {
      domestic = !domestic;
      makeView();
    },
    focusFront: () => { frontOnly = !frontOnly; applyFilters(); },
    resetMap: () => { map.resetWorldView(); chrome.more.hidePopover?.(); },
    retry: () => { void refreshImpact(); },
  });
  const threat = new WorldThreatBadge();
  const clocks = new WorldClockStrip();
  const eventLog = new WorldEventLog({ onSelectCountry: selectCountry });
  const gauges = battleNode('section', 'bm-gauges');
  const breaking = battleButton('최근 속보', () => {
    const alert = breakingAlerts[breakingAlerts.length - 1];
    if (!alert) return;
    chrome.more.hidePopover?.();
    locateAlert(alert, chrome.moreToggle);
  });
  breaking.hidden = true;
  gauges.hidden = true;
  chrome.more.prepend(clocks.element, breaking, gauges);
  chrome.more.addEventListener('toggle', (event) => {
    if (event.newState === 'open' && worldShown) clocks.start();
    else clocks.stop();
  });
  const threatMount = masthead.element.querySelector<HTMLElement>('[data-slot="threat"]');
  threatMount?.append(threat.element);
  slots.stage.append(eventLog.element);
  const logHeader = document.createElement('header');
  logHeader.className = 'bm-log-header';
  logHeader.append(document.createTextNode('이벤트 로그'), battleButton('닫기', () => { setLogOpen(false); chrome.moreToggle.focus(); }));
  eventLog.element.prepend(logHeader);
  function setLogOpen(open: boolean): void {
    logOpen = open;
    eventLog.element.dataset.collapsed = String(!open);
    eventLog.element.inert = !open;
    chrome.setLog(open, eventLog.element.querySelectorAll('.wfs-ops-event').length);
    workbench.hideForDetails(open);
  }
  function refreshOps(): void {
    const now = Date.now();
    if (snapshot) {
      const metrics = computeOpsMetrics(snapshot, breakingAlerts.map((alert) => alert.timestamp.getTime()), now, outages);
      threat.setMetrics(metrics);
    }
    const language = getCurrentLanguage();
    const events = buildOpsEvents(snapshot, breakingAlerts, now, {
      outages, disclosures: krDisclosures, federalRegister, treasuryCoupons: treasuryAuctions?.coupons, language,
      indicatorEvents: globalIndicators ? globalIndicatorEvents(globalIndicators, language, now) : [],
    });
    eventLog.setEvents(events);
    chrome.setLog(logOpen, events.length);
  }
  const onBreakingAlert = (event: Event): void => {
    const alert = (event as CustomEvent<BreakingAlert>).detail;
    if (!alert) return;
    breakingAlerts.push(alert);
    if (breakingAlerts.length > 50) breakingAlerts.splice(0, breakingAlerts.length - 50);
    refreshOps();
    breaking.hidden = false;
    breaking.title = alert.headline;
  };
  document.addEventListener('wm:breaking-news', onBreakingAlert);
  const status = new WorldStatusBanner();
  const zoom = new WorldZoomControls({ onZoomIn: () => map.zoomBy(+1), onZoomOut: () => map.zoomBy(-1) });
  const impactControls = battleNode('div', 'wl-impact-controls');
  impactControls.append(chrome.shelf, chrome.windows);
  const workbench = new WorldLensWorkbench({
    selectCountry,
    closeDetails: () => {
      clearSelection(false);
      if (logOpen) setLogOpen(false);
    },
    onMapChange: updateMap,
    impactChanged: makeView,
    compareLinks: (codes) => battle.ranked.filter(link => codes.includes(link.actor) && codes.includes(link.target))
      .map(link => impactRow(link, () => openLink(link))),
  }, chrome.moreToggle, chrome.more);
  setLogOpen(false);
  const countrySearch = battleButton('국가 검색', () => workbench.openSearch(), 'wl-button wl-search wfs-analysis-only');
  const backToAlerts = battleButton('← 경보', () => setView('alerts'), 'wl-button wfs-back-to-alerts wfs-analysis-only');
  masthead.element.querySelector('.wfs-icon-button')?.before(backToAlerts, countrySearch);
  const compact = matchMedia('(max-width: 700px)');
  const placeTicker = () => masthead.moveTicker(compact.matches ? chrome.more : masthead.element);
  compact.addEventListener('change', placeTicker);
  placeTicker();
  const drawer = new WorldCountryDrawer({
    onClose: clearSelection,
    onSelectCountry: selectCountry,
    onMark: markItem,
    onOpenFullPanels: (iso2) => hooks.openCountryBrief(iso2),
    onImpact: (link, trigger) => openLink(link, trigger, true),
    onCountryEvent: (event, trigger) => openCountryEvent(event, trigger, true),
    lensProfile: workbench.profile,
  });
  const evidence = new BattleEvidenceDrawer(() => clearSelection(), selectCountry);
  let alertsLoadedAt = 0;
  const alertScreen = new WorldAlertScreen({
    projector: () => map.worldProjector(),
    focus: (at, panel) => map.focusWorldEvidence(at, at, panel.getBoundingClientRect()),
    endFocus: () => map.endWorldEvidenceFocus(),
    openAnalysis: () => setView('analysis'),
    retry: () => { void refreshAlerts(); },
  });
  const overlay = new BattleMapOverlay(() => map.worldProjector());
  map.onWorldProjectionChanged(() => { workbench.hoverCountry(); overlay.move(); alertScreen.move(); });
  workbench.legend.addEventListener('toggle', () => { if (workbench.overlayVisible) overlay.reproject(); });

  slots.masthead.append(masthead.element);
  slots.dispatch.append(workbench.switcher, alertScreen.bar.element);
  slots.shelf.append(workbench.dock, alertScreen.footer);
  const atlasLoading = battleNode('div', 'wfs-status-banner bm-atlas-loading', '지도 불러오는 중');
  atlasLoading.setAttribute('role', 'status');
  slots.stage.append(overlay.element, workbench.legend, zoom.element, status.element, atlasLoading, chrome.status,
    workbench.panel, workbench.banner, workbench.tooltip, impactControls, drawer.element, evidence.element,
    alertScreen.pins.element, alertScreen.list.element, alertScreen.evidence.element);

  function renderImpactOverlay(): void {
    const anchors = snapshot?.anchors ?? {};
    const visible = workbench.overlayVisible && view === 'analysis';
    const arcs = visible ? battle.arcs : [];
    const eventMarkers = visible && domestic ? buildCountryEventMarkers(countryEvents, anchors) : [];
    const annotations = view === 'analysis' ? workbench.annotations(code => endpointCoord(code, anchors)) : [];
    overlay.element.classList.toggle('wl-overlay-off', !visible && !annotations.length);
    overlay.setView(arcs, battleCountryLabels(arcs, anchors), visible ? battle.crests : [], eventMarkers, !activeKinds.size && !frontOnly && !selectedIso2, {
      selectLink: (arc) => openLink(arc.link, findImpactTrigger(arc.link.id)),
      selectCountry,
      selectEvent: openCountryEvent,
    }, annotations);
    chrome.setLegend(arcs, eventMarkers.map(({ event }) => event), impactData?.sources?.find((source) => source.id === 'ucdp')?.dataAsOf ?? 0);
  }

  async function refreshAlerts(): Promise<void> {
    try {
      const data = await loadAlerts();
      if (destroyed) return;
      alertsLoadedAt = Date.now();
      alertScreen.setData(data);
    } catch {
      if (!destroyed) alertScreen.showError();
    }
  }

  /** Switch between the alert map and the frozen lens workbench. Both stay mounted; CSS shows one. */
  function setView(next: FirstScreenView): void {
    if (next === view) return;
    view = next;
    setFirstScreenView(next);
    slots.root.classList.toggle('wfs-view-alerts', next === 'alerts');
    slots.root.classList.toggle('wfs-view-analysis', next === 'analysis');
    clearSelection(false);
    alertScreen.setShown(next === 'alerts');
    if (next === 'alerts' && logOpen) setLogOpen(false);
    chrome.more.hidePopover?.();
    makeView();
    if (next === 'alerts') alertScreen.reproject();
    else workbench.refresh();
  }

  function updateMap(): void {
    if (!worldShown) return;
    const selected = selectedIso2 ?? selectedLink?.target ?? selectedEvent?.country ?? selectedAlert?.countryCode ?? null;
    // The alert map paints no lens: a neutral base with country borders, and the pins carry the information.
    const base = view === 'analysis' ? workbench.mapView() : { date: '', countries: {} };
    currentView = { ...base, lines: [], blocOutlines: [],
      selectedIso2: selected, relatedIso2: [], hotspots: [] };
    map.setWorldOverview(currentView);
  }

  function makeView(): void {
    const now = Date.now();
    const anchors = snapshot?.anchors ?? {};
    const windowLinks = filterImpactWindow(impactData?.links ?? [], impactWindow, now);
    countryEvents = filterImpactWindow(impactData?.countryEvents ?? [], impactWindow, now);
    filteredLinks = windowLinks.filter((link) => isImpactKind(link.kind) && (!activeKinds.size || activeKinds.has(link.kind)));
    battle = buildBattleView(filteredLinks, anchors, now, selectedIso2, selectedLink, activeKinds.size > 0);
    const fronts = battle.fronts.length;
    if (frontOnly) {
      const frontCodes = new Set(battle.fronts);
      filteredLinks = filteredLinks.filter((link) => frontCodes.has(link.target));
      battle = buildBattleView(filteredLinks, anchors, now, selectedIso2, selectedLink, true);
    }
    updateMap();
    impactControls.hidden = !workbench.overlayVisible;
    renderImpactOverlay();
    alertScreen.reproject();
    chrome.setFilters(activeKinds, windowLinks, impactWindow, battle.arcs.length, fronts, frontOnly, domestic, now);
    chrome.setSources(impactData?.sources ?? [], impactData?.generatedAt ?? 0);
    const state = !workbench.overlayVisible ? 'ok' : impactError ? 'error' : !impactData && impactLoading ? 'loading'
      : !impactData?.links.length && !impactData?.countryEvents?.length ? 'empty' : !filteredLinks.length ? 'filtered' : 'ok';
    chrome.setStatus(state, impactWindow);
  }

  function updateDrawer(): void {
    const code = selectedIso2;
    if (!code) return;
    const base = snapshot ? buildCountryDrawerData(snapshot, code, kstDate(Date.now())) : {
      iso2: code, nameKo: countryName(code, 'ko'), nameEn: countryName(code, 'en'), ciiScore: null,
      level: null, conflictLevel: null, updatedAt: 0, issue: null, relations: [], blocs: [], aiStatus: 'missing' as const, isToday: false,
    };
    const data: CountryDrawerData = { ...base, outages: outages
      .filter((outage) => outage.iso2 === selectedIso2 && (outage.end === null || outage.end >= Date.now() - 6 * 60 * 60 * 1000))
      .map(({ id, start, end, severity, signals, url }) => ({ id, start, end, severity, signals, url })),
      federalRegister: federalRegister.filter((item) => selectedIso2 && item.countries.includes(selectedIso2)).slice(0, 5),
      indicators: globalIndicators ? globalIndicatorGauges(globalIndicators, getCurrentLanguage(), code) : [],
      ...(code === 'KR' ? { korea: { asOf: krEcos?.asOf ?? 0, indicators: krEcos?.indicators ?? [], trade: krTrade, disclosures: krDisclosures } } : {}),
      countryEvents: countryEvents.filter((event) => event.country === code),
      impact: {
        incomingScore: battle.pressure[code] ?? 0,
        incoming: battle.ranked.filter((link) => !link.undirected && link.target === code),
        outgoing: battle.ranked.filter((link) => !link.undirected && link.actor === code),
        bilateral: battle.ranked.filter((link) => link.undirected && (link.actor === code || link.target === code)),
      } };
    if (drawer.isOpen()) drawer.update(data); else drawer.open(data);
  }

  function selectCountry(iso2: string, focusMap = false): void {
    const normalized = iso2.trim().toUpperCase();
    if (!/^[A-Z]{2}$/.test(normalized) || !worldShown) return;
    selectedLink = null;
    selectedEvent = null;
    selectedAlert = null;
    returnCountry = null;
    linkListOpen = false;
    alertScreen.deselect(false);
    map.endWorldEvidenceFocus();
    evidence.hide();
    setLogOpen(false);
    if (selectedIso2 !== normalized) drawer.close(false);
    selectedIso2 = normalized;
    workbench.showProfile(normalized);
    makeView();
    updateDrawer();
    const at = focusMap ? endpointCoord(normalized, snapshot?.anchors ?? {}) : null;
    if (at) map.focusWorldEvidence(at, at, drawer.element.getBoundingClientRect());
    drawer.element.querySelector<HTMLElement>('[data-action="close"]')?.focus({ preventScroll: true });
  }

  function clearSelection(restoreFocus = true): void {
    if (!selectedIso2 && !selectedLink && !selectedEvent && !selectedAlert && !linkListOpen) return;
    const previousLink = selectedLink;
    const previousEvent = selectedEvent;
    const trigger = selectionTrigger;
    const back = returnCountry;
    selectedIso2 = null;
    selectedLink = null;
    selectedEvent = null;
    selectedAlert = null;
    returnCountry = null;
    selectionTrigger = null;
    linkListOpen = false;
    drawer.close(false);
    map.endWorldEvidenceFocus();
    evidence.hide();
    if (restoreFocus && back) {
      selectCountry(back);
      drawer.element.querySelector<HTMLElement>(previousEvent ? '[data-section="country-events"] button' : '[data-section="impact"] button')?.focus();
      return;
    }
    workbench.returnFromProfile();
    workbench.hideForDetails(false);
    makeView();
    if (restoreFocus) (trigger?.isConnected ? trigger : findImpactTrigger(previousLink?.id ?? previousEvent?.id))?.focus();
  }

  function findImpactTrigger(id: string | undefined): HTMLElement | SVGElement | null {
    if (!id) return null;
    return [...slots.root.querySelectorAll<HTMLElement | SVGElement>('[data-impact-id], [data-link-id], [data-event-id]')]
      .find((node) => node.dataset.impactId === id || node.dataset.linkId === id || node.dataset.eventId === id) ?? null;
  }

  function openLink(link: ImpactLink, trigger: HTMLElement | SVGElement | null = null, fromCountry = false): void {
    if (fromCountry) returnCountry = selectedIso2;
    if (trigger) selectionTrigger = trigger;
    selectedIso2 = null;
    selectedLink = link;
    selectedEvent = null;
    selectedAlert = null;
    drawer.close(false);
    setLogOpen(false);
    workbench.hideForDetails(true);
    makeView();
    const bundle = filteredLinks.filter((candidate) => candidate.actor === link.actor && candidate.target === link.target);
    evidence.showLink(link, bundle, (candidate) => openLink(candidate), () =>
      workbench.showExposure({ linkId: link.id }, `관측 영향선 여파 · ${link.actor} → ${link.target}`));
    finishEvidenceOpen();
    const from = battleEndpoint(link.actor, snapshot?.anchors ?? {});
    const to = battleEndpoint(link.target, snapshot?.anchors ?? {});
    if (from && to) map.focusWorldEvidence(from, to, evidence.element.getBoundingClientRect());
  }

  function openCountryEvent(event: CountryImpactEvent, trigger: HTMLElement | SVGElement, fromCountry = false): void {
    returnCountry = fromCountry ? selectedIso2 : null;
    selectionTrigger = trigger;
    selectedIso2 = null;
    selectedLink = null;
    selectedAlert = null;
    selectedEvent = event;
    drawer.close(false);
    setLogOpen(false);
    workbench.hideForDetails(true);
    makeView();
    evidence.showCountryEvent(event);
    finishEvidenceOpen();
    const at = endpointCoord(event.country, snapshot?.anchors ?? {});
    if (at) map.focusWorldEvidence(at, at, evidence.element.getBoundingClientRect());
  }

  function finishEvidenceOpen(): void {
    if (returnCountry) evidence.element.querySelector('header')?.append(battleButton(`← ${countryName(returnCountry, 'ko')} 브리핑`, () => clearSelection()));
    evidence.element.querySelector<HTMLButtonElement>('header button')?.focus({ preventScroll: true });
  }

  function showLinkList(trigger: HTMLElement): void {
    chrome.more.hidePopover?.();
    clearSelection(false);
    setLogOpen(false);
    workbench.hideForDetails(true);
    selectionTrigger = chrome.more.contains(trigger) ? chrome.moreToggle : trigger;
    linkListOpen = true;
    evidence.showList(battle.ranked, (link) => openLink(link));
    evidence.element.querySelector<HTMLButtonElement>('header button')?.focus();
  }

  function applyFilters(): void {
    if (selectedLink || linkListOpen) clearSelection(false);
    else makeView();
    if (selectedIso2) updateDrawer();
  }

  function toggleKind(kind: ImpactKind): void {
    const alreadyActive = activeKinds.has(kind);
    activeKinds.clear();
    if (!alreadyActive) activeKinds.add(kind);
    frontOnly = false;
    applyFilters();
  }

  function changeWindow(window: ImpactWindow): void {
    impactWindow = window;
    if (selectedEvent && !filterImpactWindow([selectedEvent], window, Date.now()).length) clearSelection(false);
    applyFilters();
  }

  async function refreshImpact(): Promise<void> {
    if (destroyed || !worldShown || impactLoading) return;
    impactLoading = true;
    if (!impactData) makeView();
    try {
      const result = await loadImpactLinks({ window: '7d', limit: 500 });
      if (destroyed) return;
      if (!Array.isArray(result.links)) throw new Error('Invalid impact-links response');
      impactData = result;
      impactError = false;
    } catch {
      impactError = true;
    } finally {
      impactLoading = false;
      if (!destroyed && worldShown) {
        makeView();
        if (selectedIso2) updateDrawer();
      }
    }
  }

  async function loadToday(): Promise<void> {
    const generation = ++loadGeneration;
    status.setState('loading');
    try {
      const result = await loadWorldOverview();
      if (destroyed || generation !== loadGeneration) return;
      if (!result.snapshot) { status.setState('empty'); return; }
      snapshot = result.snapshot;
      refreshOps();
      lastLoadedAt = Date.now();
      status.setState('ok');
      makeView();
      void refreshExtras();
      startExtrasTimer();
      if (selectedIso2) updateDrawer();
    } catch (error) {
      if (destroyed || generation !== loadGeneration) return;
      status.setState('error', error instanceof Error ? error.message : undefined);
      threat.setError();
    }
  }

  async function markItem(request: WorldMarkRequest): Promise<void> {
    try {
      await setWorldMark(request);
      await loadToday();
    } catch (error) {
      if (!destroyed) status.setState('error', error instanceof Error ? error.message : undefined);
    }
  }

  function locateAlert(alert: BreakingAlert, trigger: HTMLElement): void {
    clearSelection(false);
    setLogOpen(false);
    selectedAlert = alert;
    selectionTrigger = trigger;
    workbench.hideForDetails(true);
    const coords = alert as BreakingAlert & { lat?: number; lon?: number; latitude?: number; longitude?: number; coordinates?: [number, number] };
    const lat = coords.lat ?? coords.latitude ?? (Array.isArray(coords.coordinates) ? coords.coordinates[1] : undefined);
    const lon = coords.lon ?? coords.longitude ?? (Array.isArray(coords.coordinates) ? coords.coordinates[0] : undefined);
    const at: [number, number] | null = typeof lat === 'number' && typeof lon === 'number' && Number.isFinite(lat) && Number.isFinite(lon)
      ? [lon, lat] : alert.countryCode ? endpointCoord(alert.countryCode, snapshot?.anchors ?? {}) : null;
    makeView();
    evidence.showBreaking(alert, at !== null);
    finishEvidenceOpen();
    if (at) map.focusWorldEvidence(at, at, evidence.element.getBoundingClientRect());
  }

  const onCountryClick = (event: Event): void => {
    const detail = (event as CustomEvent<{ code?: unknown; shiftKey?: boolean }>).detail;
    const code = detail?.code;
    if (!worldShown || typeof code !== 'string' || !/^[A-Z]{2}$/.test(code)) return;
    if (detail.shiftKey) workbench.addCompare(code);
    else selectCountry(code);
  };
  const onEmptyMapClick = (): void => {
    if (!worldShown) return;
    clearSelection(false);
    alertScreen.deselect(false);
    alertScreen.collapseSheet();
    if (logOpen) setLogOpen(false);
  };
  const onCountryHover = (event: Event): void => {
    if (worldShown) workbench.hoverCountry((event as CustomEvent<{ code: string; x: number; y: number }>).detail);
  };
  const onThemeChanged = (): void => {
    workbench.themeChanged();
    if (worldShown && currentView) {
      map.setWorldOverview(currentView);
      renderImpactOverlay();
    }
  };
  window.addEventListener('wm:world:country-click', onCountryClick);
  window.addEventListener('wm:world:empty-map-click', onEmptyMapClick);
  window.addEventListener('wm:world:lens-hover', onCountryHover);
  window.addEventListener('theme-changed', onThemeChanged);
  const onKeyDown = (event: KeyboardEvent): void => {
    if (!worldShown || event.defaultPrevented || event.ctrlKey || event.metaKey || event.altKey) return;
    if (event.key === 'Escape') {
      if (typeof chrome.more.hidePopover === 'function'
        && (chrome.more.matches(':popover-open') || threat.element.querySelector(':popover-open'))) return;
      if (view === 'alerts' && alertScreen.selected) alertScreen.deselect(true);
      else if (selectedIso2 || selectedLink || selectedEvent || selectedAlert || linkListOpen) clearSelection();
      else if (logOpen) { setLogOpen(false); chrome.moreToggle.focus(); }
      else if (workbench.legend.open) workbench.legend.open = false;
      else workbench.escape();
      return;
    }
    if (event.target instanceof HTMLElement && event.target.closest('input, select, textarea, [contenteditable="true"]')) return;
    // The workbench shortcuts belong to 세계 분석.
    if (view !== 'analysis') return;
    if (event.key === '/') { event.preventDefault(); workbench.openSearch(); return; }
    if (event.key === '[' || event.key === ']') workbench.stepFromKeyboard(event.key === '[' ? -1 : 1);
    if (event.key.toLowerCase() === 'l') workbench.toggleOverlay();
    if (event.key.toLowerCase() === 't') changeWindow(impactWindow === '7d' ? '24h' : '7d');
    if (/^[1-4]$/.test(event.key)) workbench.selectDomainKey(event.key);
  };
  document.addEventListener('keydown', onKeyDown);

  const tickerRefresh = (): void => {
    if (destroyed) return;
    void loadTickerItems().then((items) => {
      if (destroyed) return;
      const indicator = krEcos?.indicators.find((entry) => entry.id === 'ktb10y');
      const ktb10y = indicator ? { value: indicator.value, changeBp: indicator.changeKind === 'bp' ? indicator.change : null } : null;
      masthead.setTickerItems([...items, ...buildSupplementalTickerItems({
        fundingStress, treasuryAuctions, gasFlows, korea: { ktb10y, trade: krTrade },
      }, getCurrentLanguage())]);
    }).catch(() => { /* keep the last row */ });
  };
  async function refreshIndicators(): Promise<void> {
    const data = await loadGlobalIndicators();
    if (destroyed) return;
    globalIndicators = data;
    const language = getCurrentLanguage();
    const values = globalIndicatorGauges(data, language);
    renderGlobalGauges(gauges, values, '글로벌 지표');
    refreshOps();
    if (selectedIso2) updateDrawer();
  }
  async function refreshExtras(): Promise<void> {
    if (destroyed || !worldShown || extrasLoading) return;
    extrasLoading = true;
    const [stressResult, outageResult, gasResult, ecosResult, tradeResult, dartResult, registerResult, auctionsResult] = await Promise.allSettled([
      loadFundingStress(), loadIodaOutages(), loadEuGasFlows(), loadKrEcosMacro(),
      loadKrCustomsTrade(), loadKrDartDisclosures(), loadFederalRegister(), loadTreasuryAuctions(),
    ]);
    if (!destroyed) {
      if (stressResult.status === 'fulfilled') fundingStress = stressResult.value;
      if (outageResult.status === 'fulfilled') outages = outageResult.value;
      if (gasResult.status === 'fulfilled') gasFlows = gasResult.value;
      if (ecosResult.status === 'fulfilled') krEcos = ecosResult.value;
      if (tradeResult.status === 'fulfilled') krTrade = tradeResult.value;
      if (dartResult.status === 'fulfilled') krDisclosures = dartResult.value;
      if (registerResult.status === 'fulfilled') federalRegister = registerResult.value;
      if (auctionsResult.status === 'fulfilled') treasuryAuctions = auctionsResult.value;
      extrasLoadedAt = Date.now();
      refreshOps();
      if (selectedIso2) updateDrawer();
      tickerRefresh();
    }
    extrasLoading = false;
  }
  function startExtrasTimer(): void {
    if (destroyed || !worldShown || extrasTimer !== null) return;
    extrasTimer = setInterval(() => {
      void refreshIndicators();
      void refreshExtras();
      void refreshImpact();
      void refreshAlerts();
      workbench.refresh();
    }, RELOAD_AFTER_MS);
  }
  tickerRefresh();
  let tickerTimer: ReturnType<typeof setInterval> | null = setInterval(tickerRefresh, TICKER_REFRESH_MS);

  void loadToday();
  workbench.refresh();
  void refreshImpact();
  void refreshAlerts();
  void refreshIndicators();
  startExtrasTimer();
  // Line endpoints resolve from country geometry; redraw once it is loaded.
  void preloadCountryGeometry().then(() => { if (!destroyed) makeView(); }).catch(() => { /* lines stay hidden */ });
  return {
    destroy(): void {
      if (destroyed) return;
      destroyed = true;
      loadGeneration++;
      window.removeEventListener('wm:world:country-click', onCountryClick);
      window.removeEventListener('wm:world:empty-map-click', onEmptyMapClick);
      window.removeEventListener('wm:world:lens-hover', onCountryHover);
      document.removeEventListener('wm:breaking-news', onBreakingAlert);
      document.removeEventListener('keydown', onKeyDown);
      window.removeEventListener('theme-changed', onThemeChanged);
      compact.removeEventListener('change', placeTicker);
      map.onWorldProjectionChanged(null);
      if (tickerTimer !== null) clearInterval(tickerTimer);
      tickerTimer = null;
      if (extrasTimer !== null) clearInterval(extrasTimer);
      extrasTimer = null;
      clocks.destroy(); eventLog.destroy(); threat.element.remove();
      masthead.destroy(); workbench.destroy(); drawer.destroy();
      chrome.status.remove(); evidence.element.remove(); overlay.destroy(); impactControls.remove();
      zoom.element.remove(); status.element.remove(); alertScreen.destroy();
      atlasLoading.remove();
      slots.root.classList.remove('wfs-root', 'battle-map', 'world-lens', 'wfs-view-alerts', 'wfs-view-analysis');
    },
    onEnter(): void {
      if (destroyed) return;
      worldShown = true;
      map.setWorldOverviewMode(true);
      startExtrasTimer();
      if (Date.now() - extrasLoadedAt >= RELOAD_AFTER_MS) {
        void refreshIndicators();
        void refreshExtras();
      }
      makeView();
      if (view === 'analysis') workbench.refresh();
      if (Date.now() - lastLoadedAt > RELOAD_AFTER_MS) void loadToday();
      if (Date.now() - (impactData?.generatedAt ?? 0) > RELOAD_AFTER_MS) void refreshImpact();
      if (Date.now() - alertsLoadedAt > RELOAD_AFTER_MS) void refreshAlerts();
    },
    onLeave(): void {
      worldShown = false;
      workbench.suspend();
      map.endWorldEvidenceFocus();
      chrome.more.hidePopover?.();
      clocks.stop();
      if (extrasTimer !== null) clearInterval(extrasTimer);
      extrasTimer = null;
    },
  };
}
