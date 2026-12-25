// Edge function copy — canonical version at server/_shared/personal-providers.ts
import { getCorsHeaders, getPublicCorsHeaders, isDisallowedOrigin } from './_cors.js';
import { jsonResponse } from './_json-response.js';

export function getRelayBaseUrl() {
  const origin = process.env.LOCAL_API_ORIGIN;
  return origin ? `${origin.replace(/\/$/, '')}/api/local-providers` : null;
}

export function getRelayHeaders(baseHeaders = {}) {
  const headers = { ...baseHeaders };
  headers['User-Agent'] ||= 'personal-data-client/1.0';
  if (process.env.LOCAL_API_TOKEN) headers['x-koreamonitor-local-token'] = process.env.LOCAL_API_TOKEN;
  return headers;
}

export async function fetchWithTimeout(url, options, timeoutMs = 15000) {
  // Keep the deadline alive through body consumption after headers arrive.
  const deadline = AbortSignal.timeout(timeoutMs);
  const signal = options?.signal ? AbortSignal.any([options.signal, deadline]) : deadline;
  return fetch(url, { ...options, signal });
}

/** Build the final relay response — wraps non-JSON errors in a JSON envelope
 *  so the client can always parse the body (guards against Cloudflare HTML 502s).
 *  Used by the personal provider handler. */
export function buildRelayResponse(response, body, headers) {
  const ct = (response.headers.get('content-type') || '').toLowerCase();
  // Treat any JSON-compatible type as JSON: application/json, application/problem+json,
  // application/vnd.api+json, application/ld+json, etc.
  const isNonJsonError = !response.ok && !ct.includes('/json') && !ct.includes('+json');
  if (isNonJsonError) {
    console.warn(`[relay] Wrapping non-JSON ${response.status} upstream error (ct: ${ct || 'none'}); body preview: ${String(body).slice(0, 120)}`);
  }
  return new Response(
    isNonJsonError ? JSON.stringify({ error: `Upstream error: HTTP ${response.status}`, status: response.status }) : body,
    {
      status: response.status,
      headers: {
        'Content-Type': isNonJsonError ? 'application/json' : (response.headers.get('content-type') || 'application/json'),
        ...headers,
      },
    },
  );
}

export function createRelayHandler(cfg) {
  return async function handler(req) {
    const corsHeaders = {
      ...getCorsHeaders(req, 'GET, OPTIONS'),
      ...(cfg.publicCors ? { 'Cache-Control': 'no-store' } : {}),
    };

    if (isDisallowedOrigin(req)) {
      return jsonResponse({ error: 'Origin not allowed' }, 403, corsHeaders);
    }

    if (req.method === 'OPTIONS') {
      return new Response(null, { status: 204, headers: corsHeaders });
    }
    if (req.method !== 'GET') {
      return jsonResponse({ error: 'Method not allowed' }, 405, { ...corsHeaders, Allow: 'GET, OPTIONS' });
    }

    // The personal ingress controls access. The legacy requireApiKey and
    // requireRateLimit options are ignored.

    const relayBaseUrl = getRelayBaseUrl();
    if (!relayBaseUrl) {
      if (cfg.fallback) return cfg.fallback(req, corsHeaders);
      return jsonResponse({ error: 'Personal data adapters are not running' }, 503, corsHeaders);
    }

    try {
      const requestUrl = new URL(req.url);
      const path = typeof cfg.buildRelayPath === 'function'
        ? cfg.buildRelayPath(req, requestUrl)
        : cfg.relayPath;
      const search = cfg.forwardSearch !== false ? (requestUrl.search || '') : '';
      const relayUrl = `${relayBaseUrl}${path}${search}`;

      const reqHeaders = cfg.requestHeaders || { Accept: 'application/json' };
      const response = await fetchWithTimeout(relayUrl, {
        headers: getRelayHeaders(reqHeaders),
      }, cfg.timeout || 15000);

      if (cfg.onlyOk && !response.ok && cfg.fallback) {
        return cfg.fallback(req, corsHeaders);
      }

      const extraHeaders = cfg.extraHeaders ? cfg.extraHeaders(response) : {};
      const body = await response.text();
      const isSuccess = response.status >= 200 && response.status < 300;
      const cacheHeaders = cfg.cacheHeaders ? cfg.cacheHeaders(isSuccess) : {};

      const responseCors = cfg.publicCors && isSuccess ? getPublicCorsHeaders('GET, OPTIONS') : corsHeaders;
      return buildRelayResponse(response, body, { ...cacheHeaders, ...extraHeaders, ...responseCors });
    } catch (error) {
      if (cfg.fallback) return cfg.fallback(req, corsHeaders);
      const isTimeout = error?.name === 'AbortError' || error?.name === 'TimeoutError';
      // No `details` in the body: the message can carry relay transport detail
      // (undici cause chains, the internal WS_RELAY_URL) and the client has no
      // use for it. Record it server-side instead — the same posture, and the
      // same reasoning, as api/telegram-feed.js's relay catch. Without this the
      // routes that pass no `cfg.fallback` (api/opensky.js, api/polymarket.js)
      // answer a relay outage with a bare 502/504 and leave no trace anywhere.
      const route = cfg.relayPath || 'api/_relay';
      console.warn(`[relay] ${route} request failed:`, error?.message || String(error));
      // Timeouts capture at `warning`: fetchWithTimeout aborts on cfg.timeout,
      // so those 504s are relay latency rather than product defects.
      return jsonResponse({
        error: isTimeout ? 'Relay timeout' : 'Relay request failed',
      }, isTimeout ? 504 : 502, corsHeaders);
    }
  };
}
