import type {
  ServerContext,
  ListAirportDelaysRequest,
  ListAirportDelaysResponse,
  AirportDelayAlert,
} from '../../../../src/generated/server/koreamonitor/aviation/v1/service_server';
import {
  MONITORED_AIRPORTS,
  FAA_AIRPORTS,
} from '../../../../src/config/airports';
import {
  toProtoDelayType,
  toProtoSeverity,
  toProtoRegion,
  toProtoSource,
  buildNotamAlert,
  buildNotamOpenAlert,
  loadNotamClosures,
  mergeNotamWithExistingAlert,
  isValidAirportDelayAlert,
} from './_shared';
import { readCachedJson } from '../../../_shared/redis';
import { markNoStoreFallbackResponse } from '../../../_shared/response-headers';
import { ValidationError } from '../../../../src/generated/server/koreamonitor/aviation/v1/service_server';

const FAA_CACHE_KEY = 'aviation:delays:faa:v1';

const FAA_AIRPORT_SET = new Set(FAA_AIRPORTS);

const ALLOWED_QUERY_PARAMS = new Set(['page_size', 'cursor', 'region', 'min_severity', 'jmespath', '_debug', 'rpc']);

export async function listAirportDelays(
  ctx: ServerContext,
  req: ListAirportDelaysRequest,
): Promise<ListAirportDelaysResponse> {
  const seenParams = new Set<string>();
  for (const [key, value] of new URL(ctx.request.url).searchParams) {
    if (!ALLOWED_QUERY_PARAMS.has(key)) throw new ValidationError([{ field: key, description: `Unsupported airport delay parameter: ${key}` }]);
    if (seenParams.has(key)) throw new ValidationError([{ field: key, description: `Duplicate airport delay parameter: ${key}` }]);
    seenParams.add(key);
    if (key === 'page_size' && value !== '0') throw new ValidationError([{ field: 'page_size', description: 'Airport delay page_size must be 0' }]);
    if (key === 'rpc' && value !== 'list-airport-delays') throw new ValidationError([{ field: 'rpc', description: 'Invalid airport delay route' }]);
  }
  const filters = {
    page_size: (req.pageSize ?? 0) !== 0,
    cursor: Boolean(req.cursor),
    region: Boolean(req.region && req.region !== 'AIRPORT_REGION_UNSPECIFIED'),
    min_severity: Boolean(req.minSeverity && req.minSeverity !== 'FLIGHT_DELAY_SEVERITY_UNSPECIFIED'),
  };
  const filter = Object.keys(filters).find(name => filters[name as keyof typeof filters]);
  if (filter) throw new ValidationError([{ field: filter, description: 'Airport delay filters are not supported' }]);
  // 1. FAA (US) — seed-only read
  // faaSourceCovered = the seed cache hit AND returned a valid alerts array.
  // A miss/parse-error means we have no telemetry for any FAA airport this
  // tick — we MUST NOT publish synthetic "normal" rows for them. See #3707.
  // PERF: the two inputs below are independent (different Redis keys / an
  // independent fetcher) and merge only afterwards — start them concurrently
  // instead of paying two serial round-trips per request.
  const faaRead = (async (): Promise<{ faaAlerts: AirportDelayAlert[]; faaSourceCovered: boolean }> => {
    let faaAlerts: AirportDelayAlert[] = [];
    let faaSourceCovered = false;
    try {
      const seed = await readCachedJson(FAA_CACHE_KEY, true);
      const seedData = seed.status === 'hit' ? seed.value as { alerts?: unknown[] } | null : null;
      if (seedData && Array.isArray(seedData.alerts) && seedData.alerts.every(isValidAirportDelayAlert)) {
        faaSourceCovered = true;
        faaAlerts = seedData.alerts!
          .map(a => {
            const airport = MONITORED_AIRPORTS.find(ap => ap.iata === a.iata);
            if (!airport) return null;
            if (!a.icao || a.icao === '') {
              return { ...a, icao: airport.icao, name: airport.name, city: airport.city, country: airport.country, location: { latitude: airport.lat, longitude: airport.lon }, region: toProtoRegion(airport.region) };
            }
            return a;
          })
          .filter((a): a is AirportDelayAlert => a !== null);
      }
    } catch (err) {
      console.warn(`[Aviation] FAA seed read failed: ${err instanceof Error ? err.message : 'unknown'}`);
      faaSourceCovered = false;
      faaAlerts = [];
    }
    return { faaAlerts, faaSourceCovered };
  })();

  // 2. NOTAM alerts — optional seed-only enrichment. A missing seed is valid;
  // a read or decode failure keeps the response out of caches.
  const notamRead = loadNotamClosures();

  const [{ faaAlerts, faaSourceCovered }, notamReadResult] =
    await Promise.all([faaRead, notamRead]);

  const notamResult = notamReadResult.data;

  const allAlerts = [...faaAlerts];
  if (notamResult) {
    const existingIatas = new Set(allAlerts.map(a => a.iata));
    const applyNotam = (icao: string, severity: 'severe' | 'major', delayType: 'closure' | 'general', fallback: string) => {
      const airport = MONITORED_AIRPORTS.find(a => a.icao === icao);
      if (!airport) return;
      const reason = notamResult.reasons[icao] || fallback;
      if (existingIatas.has(airport.iata)) {
        const idx = allAlerts.findIndex(a => a.iata === airport.iata);
        if (idx >= 0) {
          allAlerts[idx] = mergeNotamWithExistingAlert(airport, reason, allAlerts[idx] ?? null, severity, delayType);
        }
      } else {
        allAlerts.push(buildNotamAlert(airport, reason, severity, delayType));
        existingIatas.add(airport.iata);
      }
    };
    for (const icao of notamResult.closedIcaos ?? []) {
      applyNotam(icao, 'severe', 'closure', 'Airport closure (NOTAM)');
    }
    for (const icao of notamResult.restrictedIcaos ?? []) {
      applyNotam(icao, 'major', 'general', 'Airspace restriction (NOTAM)');
    }
    const total = (notamResult.closedIcaos?.length ?? 0) + (notamResult.restrictedIcaos?.length ?? 0);
    if (total > 0) {
      console.warn(`[Aviation] NOTAM: ${notamResult.closedIcaos?.length ?? 0} closures, ${notamResult.restrictedIcaos?.length ?? 0} restrictions applied`);
    }
  }

  const alertedIatas = new Set(allAlerts.map(a => a.iata));
  const notamCoveredIcaos = new Set(notamResult?.coveredIcaos ?? []);
  for (const airport of MONITORED_AIRPORTS) {
    if (alertedIatas.has(airport.iata)) continue;

    const isFaaCovered = FAA_AIRPORT_SET.has(airport.iata) && faaSourceCovered;

    if (isFaaCovered) {
      allAlerts.push({
        id: `status-${airport.iata}`,
        iata: airport.iata,
        icao: airport.icao,
        name: airport.name,
        city: airport.city,
        country: airport.country,
        location: { latitude: airport.lat, longitude: airport.lon },
        region: toProtoRegion(airport.region),
        delayType: toProtoDelayType('general'),
        severity: toProtoSeverity('normal'),
        avgDelayMinutes: 0,
        delayedFlightsPct: 0,
        cancelledFlights: 0,
        totalFlights: 0,
        reason: 'Normal operations',
        source: toProtoSource('faa'),
        updatedAt: Date.now(),
      });
    } else if (notamCoveredIcaos.has(airport.icao)) {
      allAlerts.push(buildNotamOpenAlert(airport));
    } else {
      allAlerts.push({
        id: `unknown-${airport.iata}`,
        iata: airport.iata,
        icao: airport.icao,
        name: airport.name,
        city: airport.city,
        country: airport.country,
        location: { latitude: airport.lat, longitude: airport.lon },
        region: toProtoRegion(airport.region),
        delayType: toProtoDelayType('general'),
        severity: toProtoSeverity('unknown'),
        avgDelayMinutes: 0,
        delayedFlightsPct: 0,
        cancelledFlights: 0,
        totalFlights: 0,
        reason: 'Coverage unavailable',
        source: toProtoSource('unspecified'),
        updatedAt: Date.now(),
      });
    }
  }

  const response = { alerts: allAlerts };
  return faaSourceCovered && !notamReadResult.unavailable
    ? response
    : markNoStoreFallbackResponse(ctx.request, response);
}
