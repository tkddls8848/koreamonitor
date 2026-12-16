/**
 * Canonical bootstrap cache-key registry.
 *
 * This module is the authored source for the server, the bootstrap-tier
 * publisher, and the generated Edge-safe mirror in api/. Keep the object in
 * response insertion order: the publisher and /api/bootstrap must assemble
 * byte-equivalent payloads for identical Redis contents.
 */

export const BOOTSTRAP_CACHE_KEYS = Object.freeze({
  euGasFlows: 'energy:eu-gas-flows:v1',
  worldOverview: 'world-overview:snapshot:v1',
  krCustomsTrade: 'kr:customs-trade:v1',
  krEcosMacro: 'kr:ecos-macro:v1',
  fundingStress: 'markets:funding-stress:v1',
  treasuryAuctions: 'markets:treasury-auctions:v1',
  pinkSheet: 'economic:pink-sheet:v1',
  imfCofer: 'economic:imf-cofer:v1',
  gpr: 'economic:gpr:v1',
  oecdCli: 'economic:oecd-cli:v1',
  ukmtoIncidents: 'maritime:ukmto-incidents:v1',
  earthquakes: 'seismology:earthquakes:v1',
  outages: 'infra:outages:v1',
  iodaOutages: 'infra:ioda-outages:v1',
  federalRegister: 'policy:federal-register:v1',
  serviceStatuses: 'infra:service-statuses:v1',
  ddosAttacks: 'cf:radar:ddos:v1',
  trafficAnomalies: 'cf:radar:traffic-anomalies:v1',
  marketQuotes: 'market:stocks-bootstrap:v1',
  commodityQuotes: 'market:commodities-bootstrap:v1',
  sectors: 'market:sectors:v2',
  macroSignalsV2: 'economic:macro-signals:v2',
  bisPolicy: 'economic:bis:policy:v1',
  bisExchange: 'economic:bis:eer:v1',
  bisCredit: 'economic:bis:credit:v1',
  bisDsr: 'economic:bis:dsr:v1',
  bisPropertyResidential: 'economic:bis:property-residential:v1',
  bisPropertyCommercial: 'economic:bis:property-commercial:v1',
  imfMacro: 'economic:imf:macro:v2',
  imfGrowth: 'economic:imf:growth:v1',
  imfLabor: 'economic:imf:labor:v1',
  imfExternal: 'economic:imf:external:v1',
  chinaMacro: 'economic:china:macro:v2',
  chinaReleaseCalendar: 'economic:china:release-calendar:v1',
  chinaCorporateDisclosures: 'market:china:corporate-disclosures:v1',
  krDartDisclosures: 'kr:dart-disclosures:v1',
  chinaPolicyEvents: 'china:policy-events:v1',
  chinaDecisionSignals: 'intelligence:china-decision-signals:v1',
  shippingRates: 'supply_chain:shipping:v2',
  chokepoints: 'supply_chain:chokepoints:v4',
  minerals: 'supply_chain:minerals:v2',
  climateAnomalies: 'climate:anomalies:v2',
  climateDisasters: 'climate:disasters:v1',
  co2Monitoring: 'climate:co2-monitoring:v1',
  oceanIce: 'climate:ocean-ice:v1',
  climateNews: 'climate:news-intelligence:v1',
  radiationWatch: 'radiation:observations:v1',
  thermalEscalation: 'thermal:escalation-bootstrap:v1',
  crossSourceSignals: 'intelligence:cross-source-signals:v1',
  wildfires: 'wildfire:fires-bootstrap:v1',
  cyberThreats: 'cyber:threats-bootstrap:v2',
  techReadiness: 'economic:worldbank-techreadiness:v1',
  renewableEnergy: 'economic:worldbank-renewable:v1',
  theaterPosture: 'theater_posture:sebuf:stale:v1',
  riskScores: 'risk:scores:sebuf:stale:v14',
  naturalEvents: 'natural:events:v1',
  flightDelays: 'aviation:delays-bootstrap:v2',
  insights: 'news:insights:v1',
  predictions: 'prediction:markets-bootstrap:v1',
  gulfQuotes: 'market:gulf-quotes:v1',
  unrestEvents: 'unrest:events:v1',
  iranEvents: 'conflict:iran-events:v1',
  ucdpEvents: 'conflict:ucdp-events-bootstrap:v1',
  temporalAnomalies: 'temporal:anomalies:v1',
  weatherAlerts: 'weather:alerts:v1',
  imdCycloneMarine: 'weather:imd-cyclone-marine:v1',
  notamAirspace: 'aviation:notam:airspace:v1',
  liveVideoResolved: 'live-video:resolved:v1',
  crossBorderArrivals: 'displacement:cross-border:v1',
  gdeltIntel: 'intelligence:gdelt-intel:v1',
  correlationCards: 'correlation:cards-bootstrap:v1',
  crossStraitActivity: 'military:cross-strait-activity-bootstrap:v1',
  forecasts: 'forecast:predictions-bootstrap:v1',
  securityAdvisories: 'intelligence:advisories-bootstrap:v1',
  customsRevenue: 'trade:customs-revenue:v1',
  sanctionsPressure: 'sanctions:pressure:v1',
  groceryBasket: 'economic:grocery-basket:v1',
  fuelPrices: 'economic:fuel-prices:v1',
  faoFoodPriceIndex: 'economic:fao-ffpi:v1',
  nationalDebt: 'economic:national-debt:v1',
  euGasStorage: 'economic:eu-gas-storage:v1',
  eurostatCountryData: 'economic:eurostat-country-data:v1',
  eurostatHousePrices: 'economic:eurostat:house-prices:v1',
  eurostatGovDebtQ: 'economic:eurostat:gov-debt-q:v1',
  eurostatIndProd: 'economic:eurostat:industrial-production:v1',
  fearGreedIndex: 'market:fear-greed:v1',
  perpPositioning: 'market:perp-positioning:v1',
  crudeInventories: 'economic:crude-inventories:v1',
  natGasStorage: 'economic:nat-gas-storage:v1',
  ecbFxRates: 'economic:ecb-fx-rates:v1',
  cbrRates: 'economic:cbr-rates:v1',
  fxYoy: 'economic:fx:yoy:v1',
  sharedFxRates: 'shared:fx-rates:v1',
  euFsi: 'economic:fsi-eu:v1',
  shippingStress: 'supply_chain:shipping_stress:v1',
  pizzint: 'intelligence:pizzint:seed:v1',
  diseaseOutbreaks: 'health:disease-outbreaks:v1',
  economicStress: 'economic:stress-index:v1',
  electricityPrices: 'energy:electricity:v1:index',
  jodiOil: 'energy:jodi-oil:v1:_countries',
  chokepointBaselines: 'energy:chokepoint-baselines:v1',
  portwatchChokepointsRef: 'portwatch:chokepoints:ref:v1',
  portwatchPortActivity: 'supply_chain:portwatch-ports:v1:_countries',
  oilStocksAnalysis: 'energy:oil-stocks-analysis:v1',
  lngVulnerability: 'energy:lng-vulnerability:v1',
  sprPolicies: 'energy:spr-policies:v1',
  pipelinesGas: 'energy:pipelines:gas:v1',
  pipelinesOil: 'energy:pipelines:oil:v1',
  storageFacilities: 'energy:storage-facilities:v1',
  fuelShortages: 'energy:fuel-shortages:v1',
  energyDisruptions: 'energy:disruptions:v1',
  energyCrisisPolicies: 'energy:crisis-policies:v1',
  marketCorrelationSeries: 'market:correlation-series:v1',
});

const SLOW_KEY_NAMES = new Set([
  'bisPolicy', 'bisExchange', 'bisCredit', 'chinaMacro', 'chinaReleaseCalendar', 'chinaCorporateDisclosures', 'minerals',
  'sectors', 'wildfires', 'climateAnomalies', 'climateDisasters', 'co2Monitoring', 'oceanIce', 'climateNews',
  'radiationWatch', 'thermalEscalation', 'crossSourceSignals',
  'crossStraitActivity',
  'techReadiness', 'renewableEnergy',
  'naturalEvents',
  'gulfQuotes', 'unrestEvents', 'ucdpEvents',
  'securityAdvisories',
  'customsRevenue',
  'sanctionsPressure',

  'groceryBasket',
  'fuelPrices',
  'faoFoodPriceIndex',
  'nationalDebt',
  'euGasStorage',
  'eurostatCountryData',
  'fearGreedIndex',
  'perpPositioning',
  'crudeInventories',
  'natGasStorage',
  'ecbFxRates',
  'euFsi',
  'diseaseOutbreaks',
  'economicStress',
  'pizzint',
  'oilStocksAnalysis',
  'lngVulnerability',
  'fuelShortages',
  'energyCrisisPolicies',
]);

const FAST_KEY_NAMES = new Set([
  'earthquakes', 'outages', 'serviceStatuses', 'ddosAttacks', 'trafficAnomalies', 'macroSignalsV2', 'chokepoints',
  'marketQuotes', 'commodityQuotes', 'riskScores', 'insights', 'predictions',
  'iranEvents', 'temporalAnomalies', 'weatherAlerts', 'theaterPosture', 'gdeltIntel',
  'shippingRates', 'shippingStress',
]);

const ON_DEMAND_KEY_NAMES = new Set([
  'euGasFlows',
  // World overview first screen snapshot, fetched by that screen alone
  'worldOverview',
  'krCustomsTrade',
  'krEcosMacro',
  'fundingStress',
  'ukmtoIncidents',
  'cyberThreats',
  'chinaPolicyEvents', 'chinaDecisionSignals',
  'krDartDisclosures',
  'bisDsr', 'bisPropertyResidential', 'bisPropertyCommercial',
  // One row of this feeds the Central Banks tab's policy-rate list, which BIS
  // cannot supply for Russia. On-demand rather than tiered: the tab fetches it
  // through the credential-less per-key URL when it renders, so the ~8KB never
  // rides a payload every visitor downloads.
  'cbrRates',
  'imfMacro', 'imfGrowth', 'imfLabor', 'imfExternal',
  'eurostatHousePrices', 'eurostatGovDebtQ', 'eurostatIndProd',
  'electricityPrices', 'jodiOil', 'chokepointBaselines',
  'portwatchChokepointsRef', 'portwatchPortActivity', 'sprPolicies',
  'energyDisruptions',
  // Oil/gas pipeline and storage registries. Previously slow-tier freight:
  // every visitor downloaded ~528 KB decoded even when the map layers were
  // off (full/happy defaults) and the panels were below the fold. Demand
  // comes from an enabled layer or a near-viewport energy panel (#7046).
  'pipelinesGas',
  'pipelinesOil',
  'storageFacilities',
  // Flights layer ships disabled on every variant, so this never rendered
  // from the fast payload for a default visitor.
  'flightDelays',
  // The minimum further FAST demotion needed by #7046. Both consumers are
  // demand-gated and read the credential-less per-key URL. Putting them in
  // SLOW would erase the energy-registry reduction; moving additional FAST
  // keys would add default-startup requests after the 20% target is met.
  'forecasts',
  'correlationCards',
  // Both back the opt-in FX panel (#6199). On-demand rather than tiered
  // because that panel ships disabled by default: neither payload should ride
  // a tier every visitor downloads to render a surface almost nobody has on.
  // NOTE: no apostrophes in this block. scripts/docs-stats.mjs scans these
  // Sets with a bare quote matcher, so one apostrophe in prose opens a phantom
  // string and gets registered as a duplicate key.
  'fxYoy', 'sharedFxRates',
  'marketCorrelationSeries',
  // IMD cyclone/port/coastal/marine products (#7005). On-demand: the weather
  // and natural layers fetch this key only when those layers are on, so it
  // never rides a payload every visitor downloads.
  'imdCycloneMarine',
  // FAA NMS airspace restrictions (TFRs, restricted/danger/prohibited areas),
  // ~1.5 MB. On-demand: fetched only when the NOTAM airspace layer is on.
  'notamAirspace',
  'iodaOutages',
  'federalRegister',
  'treasuryAuctions',
  'pinkSheet',
  'imfCofer',
  'gpr',
  'oecdCli',
  // The video each catalog YouTube channel has live now (#8545), fetched by the
  // live video players at play intent and only for slots that list a channel.
  // The get-bootstrap-data RPC also serves any registered key by name, so the
  // payload stays minimal: channel id to video id and timestamps, no titles,
  // enforced by validateResolvedPayload in scripts/seed-live-video-resolved.mjs.
  'liveVideoResolved',
  // Legacy ODP bootstrap/widget contract. The dashboard uses the source-dated
  // movement RPC; retain this on-demand key until legacy clients migrate.
  'crossBorderArrivals',
]);

/**
 * The one tiered key that ALSO has its own credential-less public URL,
 * `?keys=weatherAlerts&public=1` (#5386).
 *
 * Every other single-key public URL is drawn from the on-demand tier, so
 * `bootstrapTierKeyNames('on-demand')` is the shared allowlist. weatherAlerts is
 * the exception: it rides the fast tier, but the map embed fetches it directly
 * (src/services/weather.ts) and that read needs a CDN entry of its own so the
 * BARE `?keys=weatherAlerts` URL — which credentialed callers also use — can
 * stay no-store. Exported so the handler's allowlist (api/bootstrap.js) names
 * the key instead of hardcoding it.
 */
export const PUBLIC_WEATHER_BOOTSTRAP_KEY = 'weatherAlerts';

function tierForKey(name) {
  if (FAST_KEY_NAMES.has(name)) return 'fast';
  if (SLOW_KEY_NAMES.has(name)) return 'slow';
  if (ON_DEMAND_KEY_NAMES.has(name)) return 'on-demand';
  throw new Error(`Bootstrap cache key "${name}" has no tier assignment`);
}

export const BOOTSTRAP_TIERS = Object.freeze(Object.fromEntries(
  Object.keys(BOOTSTRAP_CACHE_KEYS).map((name) => [name, tierForKey(name)]),
));

/** Return registered logical names in canonical response insertion order. */
export function bootstrapTierKeyNames(tier, { iranEventsEnabled = true } = {}) {
  if (tier !== 'fast' && tier !== 'slow' && tier !== 'on-demand') {
    throw new TypeError(`Unknown bootstrap tier: ${tier}`);
  }
  return Object.keys(BOOTSTRAP_CACHE_KEYS).filter((name) => (
    BOOTSTRAP_TIERS[name] === tier && (iranEventsEnabled || name !== 'iranEvents')
  ));
}

/** Return a mutable runtime registry with the Iran sunset gate applied. */
export function resolveBootstrapRegistry({ iranEventsEnabled = true } = {}) {
  const cacheKeys = { ...BOOTSTRAP_CACHE_KEYS };
  const tiers = { ...BOOTSTRAP_TIERS };
  if (!iranEventsEnabled) {
    delete cacheKeys.iranEvents;
    delete tiers.iranEvents;
  }
  return { cacheKeys, tiers };
}
