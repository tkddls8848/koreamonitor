import { restoreWildfireBootstrapMetadata, sanitizeBootstrapValue } from './_bootstrap-public-payload.js';
import { validateImfDataset } from './_imf-dataset.js';
import { stripTrailingSlashes } from './_strip-trailing-slashes.js';

import { classifyPublicBootstrapRequest } from './_bootstrap-public-tier.js';
export {
  isPublicOnDemandBootstrapRequest,
  isPublicTierBootstrapRequest,
  isPublicWeatherBootstrapRequest,
} from './_bootstrap-public-tier.js';
import { getCorsHeaders, getPublicCorsHeaders, isDisallowedOrigin } from './_cors.js';
import { jsonResponse } from './_json-response.js';
// @ts-expect-error — JS module, no declaration file
import { redisPipeline } from './_upstash-json.js';
import { unwrapEnvelope } from './_seed-envelope.js';
import {
  PUBLIC_WEATHER_BOOTSTRAP_KEY,
  bootstrapTierKeyNames,
  resolveBootstrapRegistry,
} from './_bootstrap-tier-keys.js';
import { compactNaturalEventsDashboardPayload } from './_natural-events-dashboard.js';
import { compactWildfireDashboardPayload } from './_wildfire-dashboard.js';

export const config = { runtime: 'edge' };

// Iran-events domain sunset (war ended 2026-07). Default OFF: don't ship the
// domain to the client. Set IRAN_EVENTS_ENABLED=true to restore. See api/health.js.
const IRAN_EVENTS_ENABLED = (process.env.IRAN_EVENTS_ENABLED ?? 'false').toLowerCase() === 'true';

const { cacheKeys: BOOTSTRAP_CACHE_KEYS } = resolveBootstrapRegistry({
  iranEventsEnabled: IRAN_EVENTS_ENABLED,
});
const SLOW_KEYS = new Set(bootstrapTierKeyNames('slow', { iranEventsEnabled: IRAN_EVENTS_ENABLED }));
const FAST_KEYS = new Set(bootstrapTierKeyNames('fast', { iranEventsEnabled: IRAN_EVENTS_ENABLED }));

// R4 (#6654) fields that must never appear in a bootstrap-tier payload.
// `text` is the X post body: the first-party panel may render it (via
// /api/x-feed), but alerts, MCP, and embed/OEM partners get derived facts plus
// a permalink only. `pollState` is seed-internal cursor state.

// No public/s-maxage: CF (in front of a hosted API) ignores Vary: Origin and would
// pin one origin's ACAO on cached responses, breaking CORS for preview deployments.
// Vercel CDN caching is handled by TIER_CDN_CACHE via CDN-Cache-Control below.
const TIER_CACHE = {
  slow: 'max-age=300, stale-while-revalidate=600, stale-if-error=3600',
  fast: 'max-age=60, stale-while-revalidate=120, stale-if-error=900',
};
const TIER_CDN_CACHE = {
  slow: 'public, s-maxage=7200, stale-while-revalidate=1800, stale-if-error=7200',
  fast: 'public, s-maxage=600, stale-while-revalidate=120, stale-if-error=900',
};
// An on-demand key with no entry here inherits the SLOW shield (s-maxage=7200,
// 2h). Any key published more often than that MUST declare a profile: the CDN
// would otherwise hand browsers a payload api/health.js already calls
// STALE_SEED, and the client stamps it fresh on arrival — a green freshness
// panel over data nobody re-fetched, with nothing to page on because health
// reads Redis and never sees the cached copy.
//
// Size `cdn` to the publisher's own interval, not to the freshness budget: the
// budget is 2-3x the interval to absorb a missed tick, so caching out to the
// budget guarantees the shield outlives a complete seed cycle.
// tests/bootstrap-on-demand-cache-budget.test.mts enforces the ceiling.
const ON_DEMAND_CACHE_PROFILES = {
  treasuryAuctions: {
    browser: 'max-age=60, stale-while-revalidate=60, stale-if-error=300',
    cdn: 'public, s-maxage=600, stale-while-revalidate=60, stale-if-error=300',
  },
  ukmtoIncidents: {
    browser: 'max-age=60, stale-while-revalidate=60, stale-if-error=60',
    cdn: 'public, s-maxage=60, stale-while-revalidate=60, stale-if-error=60',
  },
  // Correlation cards publish every 5 minutes and have a 30-minute health
  // budget. The conservative complete CDN window is 11m.
  correlationCards: {
    browser: 'max-age=60, stale-while-revalidate=60, stale-if-error=300',
    cdn: 'public, s-maxage=300, stale-while-revalidate=60, stale-if-error=300',
  },
  // Hourly publisher, 90-minute health budget. The conservative full CDN
  // serving window is 80m, so one failed refresh cannot be hidden past health.
  forecasts: {
    browser: 'max-age=300, stale-while-revalidate=300, stale-if-error=1800',
    cdn: 'public, s-maxage=3600, stale-while-revalidate=300, stale-if-error=900',
  },
  // Seeded every 15 minutes. Keep the caller-invariant public URL from
  // outliving a complete seed interval; per-group stale/unavailable states
  // remain part of the payload contract.
  chinaDecisionSignals: {
    browser: 'max-age=60, stale-while-revalidate=120, stale-if-error=900',
    cdn: 'public, s-maxage=900, stale-while-revalidate=120, stale-if-error=900',
  },
  // seed-bundle-market-backup member interval 15min, 45min health budget. The
  // default 2h shield was 2.6x the budget.
  marketCorrelationSeries: {
    browser: 'max-age=60, stale-while-revalidate=120, stale-if-error=900',
    cdn: 'public, s-maxage=900, stale-while-revalidate=120, stale-if-error=900',
  },
  // IMD cyclone/port/coastal/marine seeder on a 15min interval against
  // a 45min health budget (#7005). The public on-demand URL would otherwise
  // inherit the 2h slow shield and outlive health's stale declaration.
  imdCycloneMarine: {
    browser: 'max-age=60, stale-while-revalidate=120, stale-if-error=900',
    cdn: 'public, s-maxage=900, stale-while-revalidate=120, stale-if-error=900',
  },
  // FAA NMS seeder on a 5min interval against a 20min health budget.
  notamAirspace: {
    browser: 'max-age=60, stale-while-revalidate=120, stale-if-error=900',
    cdn: 'public, s-maxage=300, stale-while-revalidate=120, stale-if-error=900',
  },
  // seed-aviation aggregate, 90min health budget. Default 2h on-demand
  // shield would outlive the budget after #7046 moved this key off FAST.
  flightDelays: {
    browser: 'max-age=60, stale-while-revalidate=120, stale-if-error=1800',
    cdn: 'public, s-maxage=1800, stale-while-revalidate=300, stale-if-error=1800',
  },
  // seed-live-video-resolved publishes every 6h against an 18h health budget
  // (#8545). A 30-minute shield keeps a fresh video id reaching players within
  // the hour after a refresh; the default 2h shield would hold a rotated id.
  liveVideoResolved: {
    browser: 'max-age=300, stale-while-revalidate=300, stale-if-error=1800',
    cdn: 'public, s-maxage=1800, stale-while-revalidate=300, stale-if-error=3600',
  },
};

// The legacy unmarked weather URL: `?keys=weatherAlerts` with no credentials.
// Still anonymous and still serves the public payload — it is a documented
// public path (docs/api-platform.mdx) and the only bootstrap read the map embed
// could make before the marked URL existed — but it is NEVER shared-cacheable.
//
// That is the whole of #5386: this is the SAME URL a credentialed caller uses,
// and a CDN hit precedes handler auth, so while a warm public entry sat here it
// answered an invalid-key request with the cached anonymous 200 instead of the
// origin's 401. The origin and the edge disagreed about one URL. Keeping every
// response on this URL no-store means the edge never holds an entry that can
// answer for the origin, so an invalid key always reaches validateApiKey.
//
// Deliberately NOT built on the marked public classifier: this predicate is the
// pre-#5386 one, kept verbatim. It accepts HEAD and tolerates whitespace forms
// that the marked shape rejects. Reusing the strict classifier here would narrow
// which requests still reach the documented anonymous path.
export function isAnonymousWeatherBootstrapRequest(req) {
  if (req.method !== 'GET' && req.method !== 'HEAD') return false;

  const url = new URL(req.url);
  const pathname = stripTrailingSlashes(url.pathname);
  if (pathname !== '/api/bootstrap') return false;

  const params = Array.from(url.searchParams.keys());
  if (params.some((key) => key !== 'keys')) return false;

  const keyParams = url.searchParams.getAll('keys');
  if (keyParams.length !== 1) return false;

  const requested = keyParams[0].split(',').map((key) => key.trim()).filter(Boolean);
  return requested.length === 1 && requested[0] === PUBLIC_WEATHER_BOOTSTRAP_KEY;
}

const NEG_SENTINEL = '__WM_NEG__';
export const compactWildfireBootstrapPayload = compactWildfireDashboardPayload;
export { compactNaturalEventsDashboardPayload };

async function getCachedJsonBatch(keys) {
  const result = new Map();
  if (keys.length === 0) return result;

  // Always read unprefixed keys — bootstrap is a read-only consumer of
  // production cache data. Preview/branch deploys don't run handlers that
  // populate prefixed keys, so prefixing would always miss. Declared
  // explicitly since #7674 made the shared pipeline helpers prefix
  // app-owned keys by default.
  const pipeline = keys.map((k) => ['GET', k]);
  const data = await redisPipeline(pipeline, 3000, true);
  if (!Array.isArray(data) || data.length !== pipeline.length) {
    throw new Error('Bootstrap Redis pipeline unavailable');
  }

  for (let i = 0; i < keys.length; i++) {
    const entry = data[i];
    if (
      !entry
      || typeof entry !== 'object'
      || !('result' in entry)
      || entry.error != null
    ) {
      throw new Error('Bootstrap Redis pipeline command failed');
    }
    const raw = entry.result;
    if (raw) {
      try {
        const parsed = JSON.parse(raw);
        if (parsed === NEG_SENTINEL) continue;
        // Envelope-aware: bootstrap is a public-boundary consumer — strip _seed
        // from contract-mode canonical keys so clients never see envelope
        // metadata. Legacy bare-shape values pass through unchanged.
        const { data: payload, _seed } = unwrapEnvelope(parsed);
        result.set(keys[i], keys[i] === BOOTSTRAP_CACHE_KEYS.wildfires
          ? restoreWildfireBootstrapMetadata(payload, _seed)
          : payload);
      } catch { /* skip malformed */ }
    }
  }
  return result;
}

// The personal server serves the full payload. The kind selects cache headers:
// marked public URLs stay shared-cacheable, while other reads use no-store.
function resolveBootstrapKind(req) {
  const publicBootstrap = classifyPublicBootstrapRequest(req);
  if (publicBootstrap) return publicBootstrap.authKind;
  if (isAnonymousWeatherBootstrapRequest(req)) {
    return 'anonymous-weather';
  }
  return 'owner';
}

// Kinds that serve the shared public seed payload with no per-user variation.
// They all get ACAO:* and the retryable-outage contract; only the subset below
// is additionally allowed into a shared cache.
function isPublicBootstrapKind(authKind) {
  return authKind === 'public-weather'
    || authKind === 'anonymous-weather'
    || authKind === 'public-tier'
    || authKind === 'public-on-demand';
}

// Only the explicitly-marked `&public=1` URLs may be stored by a shared cache.
// The unmarked weather URL is public but no-store — see
// isAnonymousWeatherBootstrapRequest for why (#5386).
function isSharedCacheableBootstrapKind(authKind) {
  return authKind === 'public-weather' || authKind === 'public-tier' || authKind === 'public-on-demand';
}

function getPublicBootstrapHeaders() {
  return {
    ...getPublicCorsHeaders(),
    'Timing-Allow-Origin': '*',
  };
}

// `tier` is the requested tier, or null for a single-key read. The on-demand
// default lives here rather than at the call site so there is ONE resolution
// path: a test that re-derived "on-demand falls back to slow" would be checking
// its own copy of the rule, which is the rule that was wrong (#6763).
function successCacheHeaders(requestedTier, authKind, cors, onDemandKey = null) {
  // Most on-demand keys carry slow-tier seed data. Keys with a faster publisher
  // cadence must override that through ON_DEMAND_CACHE_PROFILES — the slow CDN
  // shield is 2h, which outlives the freshness budget of anything seeded more
  // often than that.
  const tier = requestedTier ?? (authKind === 'public-on-demand' ? 'slow' : null);
  if (!isPublicBootstrapKind(authKind)) {
    return {
      ...cors,
      'Cache-Control': 'no-store',
    };
  }

  // Public seed payload with no per-user variation: serve with ACAO:* (no
  // Vary: Origin, no Access-Control-Allow-Credentials) so the shared CDN stores
  // ONE entry per URL instead of one per Origin, and no preview/embed origin can
  // pin an echoed ACAO onto a cached response. Safe because isDisallowedOrigin()
  // already rejected unauthorized origins at the handler entry (this is exactly
  // the contract getPublicCorsHeaders documents).
  const publicCors = getPublicBootstrapHeaders();
  if (!isSharedCacheableBootstrapKind(authKind)) {
    return {
      ...publicCors,
      'Cache-Control': 'no-store',
    };
  }
  const onDemandProfile = authKind === 'public-on-demand'
    ? ON_DEMAND_CACHE_PROFILES[onDemandKey]
    : null;
  const cacheControl = onDemandProfile?.browser
    || (tier && TIER_CACHE[tier])
    || 'public, s-maxage=600, stale-while-revalidate=120, stale-if-error=900';
  return {
    ...publicCors,
    'Cache-Control': cacheControl,
    'CDN-Cache-Control': onDemandProfile?.cdn
      || (tier && TIER_CDN_CACHE[tier])
      || TIER_CDN_CACHE.fast,
  };
}

export default async function handler(req, _ctx) {
  // no-store because this rejection is decided by the Origin header, which no
  // cache layer here keys on (CF ignores Vary — see TIER_CACHE above). Without
  // it, a 403 minted by one disallowed origin is an ordinary cacheable response
  // on a `&public=1` URL that every other caller shares, and a shared cache is
  // free to replay it to legitimate ones. Same reasoning as the split below:
  // anything whose answer depends on the request must never be cacheable.
  if (isDisallowedOrigin(req))
    return new Response('Forbidden', { status: 403, headers: { 'Cache-Control': 'no-store' } });

  const cors = getCorsHeaders(req);
  if (req.method === 'OPTIONS')
    return new Response(null, { status: 204, headers: cors });

  const auth = { kind: resolveBootstrapKind(req) };

  const url = new URL(req.url);
  const tier = url.searchParams.get('tier');
  let registry;
  if (tier === 'slow' || tier === 'fast') {
    const tierSet = tier === 'slow' ? SLOW_KEYS : FAST_KEYS;
    registry = Object.fromEntries(Object.entries(BOOTSTRAP_CACHE_KEYS).filter(([k]) => tierSet.has(k)));
  } else {
    const requested = url.searchParams.get('keys')?.split(',').filter(Boolean).sort();
    registry = requested
      ? Object.fromEntries(Object.entries(BOOTSTRAP_CACHE_KEYS).filter(([k]) => requested.includes(k)))
      : BOOTSTRAP_CACHE_KEYS;
  }

  const keys = Object.values(registry);
  const names = Object.keys(registry);

  let cached;
  try {
    cached = await getCachedJsonBatch(keys);
  } catch {
    const isPublic = isPublicBootstrapKind(auth.kind);
    if (isPublic) {
      // Infrastructure failure is not an empty registry. Make it retryable and
      // omit every CDN cache header so the outage response cannot replace a
      // healthy public snapshot at the shared cache key.
      const response = jsonResponse(
        { error: 'Bootstrap service temporarily unavailable' },
        503,
        {
          ...getPublicBootstrapHeaders(),
          'Cache-Control': 'no-store',
          'Retry-After': '5',
        },
      );
      return response;
    }
    return jsonResponse({ data: {}, missing: names }, 200, { ...cors, 'Cache-Control': 'no-store' });
  }

  const data = {};
  const missing = [];
  for (let i = 0; i < names.length; i++) {
    const raw = cached.get(keys[i]);
    const val = raw === undefined ? undefined : validateImfDataset(names[i], raw);
    if (val !== undefined) {
      data[names[i]] = sanitizeBootstrapValue(names[i], val);
    } else {
      missing.push(names[i]);
    }
  }

  // Credentialed browser requests cannot consume ACAO: * responses, even
  // for public bootstrap data.
  const onDemandKey = auth.kind === 'public-on-demand' && names.length === 1
    ? names[0]
    : null;
  // A public on-demand miss is an empty body, not a payload. Caching it at the
  // publisher interval would hide a recovered seeder until the shield expires
  // (#6784): health probes Redis, so nothing pages, and the client stamps the
  // empty hit as a fresh read.
  const cacheHeaders = onDemandKey && missing.includes(onDemandKey)
    ? { ...getPublicBootstrapHeaders(), 'Cache-Control': 'no-store' }
    : successCacheHeaders(tier, auth.kind, cors, onDemandKey);
  const response = jsonResponse(
    { data, missing },
    200,
    cacheHeaders,
  );
  return response;
}

export const __testing__ = {
  // The real resolver, so the CDN-shield guard in
  // tests/bootstrap-on-demand-cache-budget.test.mts calls the same code the
  // handler does instead of restating the fallback chain.
  successCacheHeaders,
};
