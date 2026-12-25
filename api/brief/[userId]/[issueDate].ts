/**
 * Brief magazine endpoint.
 *
 * GET /api/brief/{userId}/{issueSlot}
 *   -> 200 text/html (rendered magazine)
 *   -> 404 on Redis miss or a userId other than the owner's (minimal
 *      "expired" HTML)
 *
 * Through the personal server’s loopback ingress, a `?t=`
 * token on older links is ignored. The only brief owner is
 * PERSONAL_OWNER_ID (shared/personal-owner.js).
 *
 * The Redis key brief:{userId}:{issueSlot} is per-user and written by
 * the digest composer. The file/variable name still says issueDate for
 * backwards-compatible route plumbing; the value is the slot string
 * (YYYY-MM-DD-HHMM), matching the signing helpers.
 */

export const config = { runtime: 'edge' };

// @ts-expect-error — JS module, no declaration file
import { getCorsHeaders, isDisallowedOrigin } from '../../_cors.js';
import { renderBriefMagazine } from '../../../server/_shared/brief-render.js';
import { briefFontPlatform } from '../../../server/_shared/brief-font-platform.js';
import { readRawJsonFromUpstash } from '../../_upstash-json.js';
import { PERSONAL_OWNER_ID } from '../../../shared/personal-owner.js';

const HTML_HEADERS = {
  'Content-Type': 'text/html; charset=utf-8',
  'Cache-Control': 'private, max-age=0, must-revalidate',
  'X-Content-Type-Options': 'nosniff',
  'Referrer-Policy': 'no-referrer',
};

function htmlResponse(
  req: Request,
  status: number,
  body: string,
  extraHeaders: Record<string, string> = {},
): Response {
  // HEAD must carry the same headers as GET but with an empty body
  // (RFC 7231 §4.3.2). We do this at the response-layer instead of
  // every call site to prevent drift.
  const isHead = req.method === 'HEAD';
  return new Response(isHead ? null : body, {
    status,
    headers: { ...HTML_HEADERS, ...extraHeaders },
  });
}

const ERROR_PAGE_STYLES = (
  'body { margin: 0; min-height: 100vh; display: flex; align-items: center; justify-content: center; '
  + 'font-family: Georgia, serif; background: #0a0a0a; color: #f2ede4; text-align: center; padding: 2rem; } '
  + 'h1 { font-size: clamp(28px, 5vw, 64px); margin: 0 0 1rem; font-weight: 900; letter-spacing: -0.02em; } '
  + 'p { max-width: 48ch; opacity: 0.8; line-height: 1.5; font-size: clamp(16px, 2vw, 20px); } '
  + 'a { color: inherit; text-decoration: underline; }'
);

function renderErrorPage(heading: string, body: string): string {
  return (
    '<!DOCTYPE html><html lang="en"><head>'
    + '<meta charset="UTF-8"><meta name="viewport" content="width=device-width, initial-scale=1">'
    + `<title>${heading} · KoreaMonitor</title>`
    + `<style>${ERROR_PAGE_STYLES}</style>`
    + '</head><body><div>'
    + `<h1>${heading}</h1>`
    + `<p>${body}</p>`
    + '<p><a href="/">Return to KoreaMonitor</a></p>'
    + '</div></body></html>'
  );
}

const EXPIRED_PAGE = renderErrorPage(
  'This brief has expired.',
  'Briefs are kept for seven days after they are issued. Your next brief will be delivered on schedule.',
);

const UNAVAILABLE_PAGE = renderErrorPage(
  'Service temporarily unavailable.',
  'The brief service is not fully configured. Please try again shortly.',
);

export default async function handler(
  req: Request,
  _ctx?: { waitUntil: (p: Promise<unknown>) => void },
): Promise<Response> {
  if (isDisallowedOrigin(req)) {
    return new Response('Origin not allowed', { status: 403 });
  }

  const cors = getCorsHeaders(req, 'GET, OPTIONS');

  if (req.method === 'OPTIONS') {
    return new Response(null, { status: 204, headers: cors });
  }
  if (req.method !== 'GET' && req.method !== 'HEAD') {
    return new Response('Method not allowed', { status: 405, headers: { ...cors, Allow: 'GET, HEAD, OPTIONS' } });
  }

  // Extract path params from URL. Vercel edge functions surface them
  // via the URL pathname; we parse directly to avoid a runtime dep on
  // a route-params helper that may not be available.
  const url = new URL(req.url);
  const parts = url.pathname.split('/').filter(Boolean);
  // Expect: ['api', 'brief', '{userId}', '{issueDate}']
  const [root, route, rawUserId, rawIssueDate] = parts;
  if (parts.length !== 4 || root !== 'api' || route !== 'brief' || !rawUserId || !rawIssueDate) {
    return htmlResponse(req, 404, EXPIRED_PAGE);
  }
  // A malformed percent-escape is a bad link, not a server fault.
  let userId: string;
  let issueDate: string;
  try {
    userId = decodeURIComponent(rawUserId);
    issueDate = decodeURIComponent(rawIssueDate);
  } catch {
    return htmlResponse(req, 404, EXPIRED_PAGE);
  }
  if (userId !== PERSONAL_OWNER_ID) {
    return htmlResponse(req, 404, EXPIRED_PAGE);
  }

  // The helper throws on infrastructure failure (Upstash down, config
  // missing, parse failure). Only a genuine miss returns null. We must
  // distinguish those two — a reader with a valid brief deserves a
  // "service unavailable" state during outages, not a misleading
  // "expired" page.
  let envelope: unknown;
  try {
    // Seeder-owned envelope (#7674): the Railway digest composer writes the
    // per-user brief envelope key bare — read it raw in every environment.
    envelope = await readRawJsonFromUpstash(`brief:${userId}:${issueDate}`, 3_000, true);
  } catch (err) {
    console.error('[api/brief] Upstash read failed:', (err as Error).message);
    return htmlResponse(req, 503, UNAVAILABLE_PAGE);
  }
  if (!envelope) {
    return htmlResponse(req, 404, EXPIRED_PAGE);
  }

  // The followed-country watchlist lived in Convex and only fed the
  // `data-followed` telemetry stamp. The personal build has no server-side
  // watchlist, so every story stamps `followed=false`; visible content and
  // story order are unchanged.
  const followedCountries: string[] = [];

  // Cast to BriefEnvelope; renderBriefMagazine runs its own
  // assertBriefEnvelope at the top and will throw on any shape
  // mismatch, which we catch below.
  let html: string;
  try {
    html = renderBriefMagazine(
      envelope as Parameters<typeof renderBriefMagazine>[0],
      { followedCountries, fontPlatform: briefFontPlatform(req.headers.get('user-agent') ?? '') },
    );
  } catch (err) {
    // Malformed envelope in Redis (composer bug, version drift, etc.)
    // We treat this as an expired brief from the reader's perspective
    // and log the details server-side. The renderer's assertion
    // message is safe to log (no secrets, no user content).
    console.error('[api/brief] malformed envelope for brief:*:*:', (err as Error).message);
    // Distinct log tag so ops can grep composer-bug vs Redis-miss. User
    // still sees the neutral "expired" page.
    return htmlResponse(req, 404, EXPIRED_PAGE);
  }

  // The page links a different font file set per platform (brief-font-platform.js).
  return htmlResponse(req, 200, html, { Vary: 'User-Agent' });
}
