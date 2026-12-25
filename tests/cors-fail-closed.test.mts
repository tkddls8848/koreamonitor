import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { performance } from 'node:perf_hooks';
import { describe, it } from 'node:test';

// Hosted web origins. This repository has no hosted app, so none may carry credentialed CORS access.
const HOSTED_ORIGINS = [
  'https://koreamonitor.test',
  'https://www.koreamonitor.test',
  'https://app.koreamonitor.test',
  'https://api.koreamonitor.test',
  'https://energy.koreamonitor.test',
  'https://finance.koreamonitor.test',
  'https://commodity.koreamonitor.test',
];
import { getCorsHeaders, isAllowedOrigin } from '../server/cors.ts';
import {
  getCorsHeaders as getCorsHeadersJs,
  getPublicCorsHeaders as getPublicCorsHeadersJs,
  isDisallowedOrigin as isDisallowedOriginJs,
} from '../api/_cors.js';

// Regression coverage for issue #3705: CORS-header generation errors must
// fail closed rather than fall back to a wildcard ACAO.

// Named for self-documenting failure messages and so a future companion
// guard elsewhere can re-use the same shape.
const WILDCARD_ACAO_LITERAL = /Access-Control-Allow-Origin['"]?\s*:\s*['"]\*['"]/i;

// Strip JS line and block comments so the wildcard-literal guard only
// fires on real code, not on a comment that documents the anti-pattern
// (e.g. a future PR description quoted in JSDoc above the fail-closed
// branch). This keeps the test honest if someone documents the original
// bug verbatim while keeping the fix intact.
function stripComments(source: string): string {
  return source
    .replace(/\/\*[\s\S]*?\*\//g, '')
    .replace(/\/\/.*$/gm, '');
}

const corsRequest = () =>
  new Request('https://api.koreamonitor.test/api/notification-channels', {
    headers: { Origin: 'http://localhost:3000' },
  });

const exposedHeaders = (headers: Record<string, string>) =>
  headers['Access-Control-Expose-Headers']
    .split(',')
    .map((name) => name.trim());

const CORS_SURFACES: Array<[string, () => Record<string, string>]> = [
  ['server/cors.ts getCorsHeaders', () => getCorsHeaders(corsRequest())],
  ['api/_cors.js getCorsHeaders', () => getCorsHeadersJs(corsRequest())],
  ['api/_cors.js getPublicCorsHeaders', () => getPublicCorsHeadersJs()],
];

describe('cors helper', () => {
  it('returns headers for a well-formed request', () => {
    const req = new Request('https://koreamonitor.test/x', {
      headers: { Origin: 'http://localhost:3000' },
    });
    const headers = getCorsHeaders(req);
    assert.equal(headers['Access-Control-Allow-Origin'], 'http://localhost:3000');
    assert.match(
      headers['Access-Control-Allow-Headers'],
      /(?:^|,\s*)Idempotency-Key(?:,|$)/,
      'browser clients must be allowed to send Idempotency-Key on POST preflights',
    );
    assert.match(
      headers['Access-Control-Expose-Headers'],
      /(?:^|,\s*)Idempotency-Key(?:,|$)/,
      'browser clients must be able to read echoed Idempotency-Key',
    );
    assert.match(
      headers['Access-Control-Expose-Headers'],
      /(?:^|,\s*)Idempotent-Replayed(?:,|$)/,
      'browser clients must be able to read idempotent replay status',
    );
    assert.match(
      headers['Access-Control-Expose-Headers'],
      /(?:^|,\s*)X-RateLimit-Limit(?:,|$)/,
      'browser clients must be able to read rate-limit ceilings',
    );
    assert.match(
      headers['Access-Control-Expose-Headers'],
      /(?:^|,\s*)X-RateLimit-Remaining(?:,|$)/,
      'browser clients must be able to read remaining rate-limit budget',
    );
    assert.match(
      headers['Access-Control-Expose-Headers'],
      /(?:^|,\s*)X-RateLimit-Reset(?:,|$)/,
      'browser clients must be able to read rate-limit reset timestamps',
    );
    assert.match(
      headers['Access-Control-Expose-Headers'],
      /(?:^|,\s*)X-RateLimit-Mode(?:,|$)/,
      'browser clients must be able to read limiter degradation (X-RateLimit-Mode)',
    );
    assert.match(
      headers['Access-Control-Expose-Headers'],
      /(?:^|,\s*)X-Wm-Upstream-Timeout(?:,|$)/,
      'premium-fetch must read the mcp-proxy upstream-timeout marker cross-origin',
    );
  });

  it('propagates exceptions (caller must wrap in fail-closed try/catch)', () => {
    const throwingReq = {
      headers: {
        get(): string {
          throw new Error('simulated header failure');
        },
      },
    } as unknown as Request;
    assert.throws(() => getCorsHeaders(throwingReq), /simulated header failure/);
  });
});

// Vercel previews are trusted only on their own deployment, by exact hostname
// (VERCEL_URL / VERCEL_BRANCH_URL). A `koreamonitor-*-owner.vercel.app` name
// pattern is claimable by any Vercel account (a project's `<name>.vercel.app`
// goes to whoever registers the name first), so it must never be allowlisted.
describe('isAllowedOrigin — Vercel preview origins', () => {
  // Origin for the JS twin (api/_cors.js exports isDisallowedOrigin, not the
  // bare predicate) — same allow/deny outcome proves both files stay in sync.
  const allowedByJsTwin = (origin: string) =>
    !isDisallowedOriginJs(new Request('https://koreamonitor.test/x', { headers: { Origin: origin } }));

  const withPreviewEnv = (fn: () => void) => {
    const keys = ['VERCEL_ENV', 'VERCEL_URL', 'VERCEL_BRANCH_URL'] as const;
    const saved = keys.map((k) => process.env[k]);
    process.env.VERCEL_ENV = 'preview';
    process.env.VERCEL_URL = 'koreamonitor-abc123def456-owner.vercel.app';
    process.env.VERCEL_BRANCH_URL = 'koreamonitor-git-feature-owner.vercel.app';
    try {
      fn();
    } finally {
      keys.forEach((k, i) => {
        if (saved[i] === undefined) delete process.env[k];
        else process.env[k] = saved[i];
      });
    }
  };

  it('a preview deployment trusts its own deployment URL and branch alias', () => {
    withPreviewEnv(() => {
      for (const origin of [
        'https://koreamonitor-abc123def456-owner.vercel.app',
        'https://koreamonitor-git-feature-owner.vercel.app',
      ]) {
        assert.equal(isAllowedOrigin(origin), true, `server/cors.ts must allow ${origin}`);
        assert.equal(allowedByJsTwin(origin), true, `api/_cors.js must allow ${origin}`);
      }
    });
  });

  it('a preview deployment rejects look-alike previews it does not own', () => {
    withPreviewEnv(() => {
      for (const origin of [
        'https://koreamonitor-attacker-owner.vercel.app',
        'https://koreamonitor-git-other-owner.vercel.app',
        'http://koreamonitor-git-feature-owner.vercel.app',
      ]) {
        assert.equal(isAllowedOrigin(origin), false, `server/cors.ts must reject ${origin}`);
        assert.equal(allowedByJsTwin(origin), false, `api/_cors.js must reject ${origin}`);
      }
    });
  });

  it('production ignores VERCEL_URL / VERCEL_BRANCH_URL', () => {
    withPreviewEnv(() => {
      process.env.VERCEL_ENV = 'production';
      const origin = 'https://koreamonitor-git-feature-owner.vercel.app';
      assert.equal(isAllowedOrigin(origin), false);
      assert.equal(allowedByJsTwin(origin), false);
    });
  });

  const ALLOWED = [
    ['localhost dev origin', 'http://localhost:3000'],
    ['loopback dev origin', 'http://127.0.0.1:5173'],
    ['desktop webview origin', 'https://tauri.localhost'],
    ['trailing-dot localhost (#6411)', 'http://localhost.:3000'],
    ['trailing-dot desktop webview (#6411)', 'https://tauri.localhost.'],
  ];

  const REJECTED = [
    ['third-party project named like an own preview', 'https://koreamonitor-attacker-owner.vercel.app'],
    ['preview-shaped git-branch alias outside its own deployment', 'https://koreamonitor-git-feature-owner.vercel.app'],
    ['preview-shaped hash URL outside its own deployment', 'https://koreamonitor-abc123def456-owner.vercel.app'],
    ['non-koreamonitor vercel.app origin', 'https://some-other-app-owner.vercel.app'],
    ['foreign team scope', 'https://koreamonitor-git-feature-attacker.vercel.app'],
    ['bare koreamonitor vercel.app (no scope segment)', 'https://koreamonitor.vercel.app'],
    ['suffix-spoofed preview origin', 'https://koreamonitor-git-feature-owner.vercel.app.evil.com'],
    ['dead personal-scope preview (post-migration)', 'https://koreamonitor-feature-personal-abc123.vercel.app'],
    ['unrelated translate.goog host', 'https://evil-example-com.translate.goog'],
    ['hyphen-encoded lookalike translate host', 'https://evil--koreamonitor-test.translate.goog'],
    ['trailing-dot unrelated origin', 'https://evil.example.com.'],
    ['hosted web origin', 'https://koreamonitor.test'],
    ['Google Translate form of a hosted origin', 'https://koreamonitor-test.translate.goog'],
  ];

  for (const [label, origin] of ALLOWED) {
    it(`allows ${label}`, () => {
      assert.equal(isAllowedOrigin(origin), true, `server/cors.ts must allow ${origin}`);
      assert.equal(allowedByJsTwin(origin), true, `api/_cors.js must allow ${origin}`);
    });
  }

  for (const [label, origin] of REJECTED) {
    it(`rejects ${label}`, () => {
      assert.equal(isAllowedOrigin(origin), false, `server/cors.ts must reject ${origin}`);
      assert.equal(allowedByJsTwin(origin), false, `api/_cors.js must reject ${origin}`);
    });
  }
});

/**
 * #5622: every billing-verification denial sets `X-Billing-Verification`
 * (server/_shared/entitlement-check.ts) and the public docs tell clients to
 * branch on it — but it was missing from Access-Control-Expose-Headers, so a
 * cross-origin browser client could not read it and had to fall back to parsing
 * `code` out of the body.
 *
 * Asserted against the header each surface actually produces, not against the
 * source constant: a list is only exposed if it reaches the response.
 *
 * The IETF RateLimit fields have their own parity assertion below because all
 * four browser-facing CORS surfaces must expose the same standard fields.
 */
describe('X-Billing-Verification is readable cross-origin (#5622)', () => {
  for (const [label, build] of CORS_SURFACES) {
    it(`${label} exposes X-Billing-Verification`, () => {
      assert.ok(
        exposedHeaders(build()).includes('X-Billing-Verification'),
        `${label} must expose X-Billing-Verification so clients can tell a retryable `
        + 'verification blip from a terminal lapse without reading the body',
      );
    });

    it(`${label} still exposes Retry-After alongside it`, () => {
      // The two travel together on a retryable denial; exposing one without the
      // other leaves the client knowing it should retry but not when.
      assert.ok(exposedHeaders(build()).includes('Retry-After'), `${label} must expose Retry-After`);
    });
  }
});

/**
 * #7270: oauth/token, wm-session, and the gateway set `X-RateLimit-Mode: degraded`
 * when the Upstash limiter is unconfigured or throws. The Limit/Remaining/Reset
 * triplet was already exposed; Mode was not, so a cross-origin browser or
 * desktop-webview client saw `response.headers.get('X-RateLimit-Mode') === null`.
 */
describe('X-RateLimit-Mode is readable cross-origin (#7270)', () => {
  for (const [label, build] of CORS_SURFACES) {
    it(`${label} exposes X-RateLimit-Mode`, () => {
      assert.ok(
        exposedHeaders(build()).includes('X-RateLimit-Mode'),
        `${label} must expose X-RateLimit-Mode so clients can tell fail-open limiter `
        + 'degradation from a healthy grant without parsing the body',
      );
    });
  }
});

describe('RFC 9745 / RFC 8594 lifecycle headers are readable cross-origin', () => {
  const LIFECYCLE_HEADERS = ['Link', 'Deprecation', 'Sunset'];
  for (const [label, build] of CORS_SURFACES) {
    it(`${label} exposes Link, Deprecation, and Sunset`, () => {
      const exposed = new Set(exposedHeaders(build()));
      for (const name of LIFECYCLE_HEADERS) {
        assert.ok(
          exposed.has(name),
          `${label} must expose ${name} so agents can read policy-discovery and sunset signals`,
        );
      }
    });
  }
});

/**
 * The per-header suites above only guard the headers someone remembered to
 * list. #9140 added X-Wm-Upstream-Timeout to api/_cors.js and server/cors.ts
 * but not to the Worker, which overwrites Expose-Headers on every
 * api.koreamonitor.test response. Browsers could not read the marker, so
 * premium-fetch kept reporting relayed MCP timeouts.
 * Every surface must expose exactly the set api/_cors.js does.
 */
describe('every CORS surface exposes the same header set', () => {
  const canonical = [...new Set(exposedHeaders(getCorsHeadersJs(corsRequest())))].sort();
  for (const [label, build] of CORS_SURFACES) {
    it(`${label} matches api/_cors.js getCorsHeaders`, () => {
      assert.deepEqual([...new Set(exposedHeaders(build()))].sort(), canonical);
    });
  }
});

/**
 * Same drift on the request side: the MCP 2026-07-28 metadata headers
 * (Mcp-Method, Mcp-Name) reached api/_cors.js only, so the Worker's preflight
 * on api.koreamonitor.test refused browser MCP clients that sent them.
 * Every surface must allow exactly the set api/_cors.js does.
 */
describe('every CORS surface allows the same request header set', () => {
  const allowedHeaders = (headers: Record<string, string>) =>
    [...new Set(headers['Access-Control-Allow-Headers'].split(',').map((name) => name.trim()))].sort();
  const canonical = allowedHeaders(getCorsHeadersJs(corsRequest()));
  for (const [label, build] of CORS_SURFACES) {
    it(`${label} matches api/_cors.js getCorsHeaders`, () => {
      assert.deepEqual(allowedHeaders(build()), canonical);
    });
  }
});

describe('IETF RateLimit headers are readable across every CORS surface', () => {
  const IETF_RATE_LIMIT_HEADERS = [
    'RateLimit',
    'RateLimit-Policy',
    'RateLimit-Limit',
    'RateLimit-Remaining',
    'RateLimit-Reset',
  ];
  for (const [label, build] of CORS_SURFACES) {
    it(`${label} exposes every IETF RateLimit field`, () => {
      const exposed = new Set(exposedHeaders(build()));
      for (const name of IETF_RATE_LIMIT_HEADERS) {
        assert.ok(exposed.has(name), `${label} must expose ${name}`);
      }
    });
  }
});

describe('CORS triplet parity — trailing-dot helper stays in sync (#6411)', () => {
  const TWINS = [
    '../server/cors.ts',
    '../api/_cors.js',
  ];

  for (const rel of TWINS) {
    it(`${rel} normalizes trailing-dot FQDN origins before matching`, async () => {
      const source = await readFile(new URL(rel, import.meta.url), 'utf8');
      assert.ok(
        source.includes('originForAllowlistMatch'),
        `${rel} must share the trailing-dot normalizer name`,
      );
      assert.ok(
        !source.includes('replace(/\\.+$/'),
        `${rel} must avoid backtracking when stripping trailing DNS dots`,
      );
    });
  }
});

describe('bounded CORS Origin validation (#9315)', () => {
  const surfaces = [
    ['API', (origin: string) => !isDisallowedOriginJs(new Request('https://api.koreamonitor.test/x', { headers: { Origin: origin } }))],
    ['gateway', isAllowedOrigin],
  ] as const;

  for (const [surface, allows] of surfaces) {
    it(`${surface} accepts 300 bytes and rejects 301 bytes before normalization`, () => {
      for (const base of ['http://localhost', 'https://tauri.localhost']) {
        const atLimit = base + '.'.repeat(300 - base.length);
        assert.equal(allows(atLimit), true);
        assert.equal(allows(`${atLimit}.`), false);
      }
    });

    it(`${surface} limits UTF-8 bytes rather than only code units`, () => {
      const origin = 'http://localhost' + '\u00ad'.repeat(145) + '.';
      assert.ok(origin.length < 300);
      assert.ok(new TextEncoder().encode(origin).byteLength > 300);
      assert.equal(allows(origin), false);
    });

    it(`${surface} preserves raw trailing-dot origins and rejects internal empty labels`, () => {
      for (const origin of ['http://localhost...', 'https://tauri.localhost...']) {
        assert.equal(allows(origin), true);
        const req = new Request('https://api.koreamonitor.test/x', { headers: { Origin: origin } });
        for (const headers of [getCorsHeaders(req), getCorsHeadersJs(req)]) {
          assert.equal(headers['Access-Control-Allow-Origin'], origin);
        }
      }
      assert.equal(allows(`https://a${'.'.repeat(280)}a`), false);
    });

    it(`${surface} rejects 60000 internal dots within a generous CPU budget`, () => {
      const origin = `https://a${'.'.repeat(60_000)}a`;
      const start = performance.now();
      assert.equal(allows(origin), false);
      const elapsed = performance.now() - start;
      assert.ok(elapsed < 250, `${surface} validation took ${elapsed.toFixed(1)}ms`);
    });
  }

  it('rejects oversized origins before URL parsing in both implementations', () => {
    const origin = 'http://localhost' + '.'.repeat(300);
    const req = new Request('https://api.koreamonitor.test/x', { headers: { Origin: origin } });
    const OriginalURL = globalThis.URL;
    let parses = 0;
    globalThis.URL = class extends OriginalURL {
      constructor(input: string | URL, base?: string | URL) {
        parses++;
        super(input, base);
      }
    };
    try {
      assert.equal(isDisallowedOriginJs(req), true);
      assert.equal(isAllowedOrigin(origin), false);
      assert.equal(parses, 0);
    } finally {
      globalThis.URL = OriginalURL;
    }
  });
});

describe('CORS triplet parity — no vercel.app name pattern in any twin', () => {
  // Any Vercel account can claim `<project>.vercel.app`, so a vercel.app name
  // pattern in a credentialed allowlist trusts third-party projects. Previews
  // are trusted by exact own hostname on the function side only.
  const TWINS = [
    '../server/cors.ts',
    '../api/_cors.js',
  ];

  for (const rel of TWINS) {
    it(`${rel} has no vercel.app origin pattern`, async () => {
      const source = await readFile(new URL(rel, import.meta.url), 'utf8');
      assert.ok(
        !/\\\.vercel\\\.app/.test(source),
        `${rel} must not allowlist Vercel previews by name pattern`,
      );
    });
  }
});

describe('gateway CORS error path (issue #3705)', () => {
  it('does not contain a wildcard ACAO fallback in source (comments stripped)', async () => {
    const source = await readFile(
      new URL('../server/gateway.ts', import.meta.url),
      'utf8',
    );
    // The pre-#3705 fallback was:
    //   corsHeaders = { 'Access-Control-Allow-Origin': '*' };
    // After stripping comments, no such literal should remain — that
    // would mean the wildcard widening regressed back into real code.
    assert.ok(
      !WILDCARD_ACAO_LITERAL.test(stripComments(source)),
      'gateway.ts must not emit wildcard ACAO in code — see issue #3705',
    );
  });

  it('logs CORS exceptions and returns 500 (no wildcard)', async () => {
    const source = await readFile(
      new URL('../server/gateway.ts', import.meta.url),
      'utf8',
    );
    // The fail-closed branch must log the original error and return a 5xx
    // instead of a permissive CORS response.
    assert.ok(
      /catch \(err\)[\s\S]{0,500}console\.error\([^)]*CORS[^)]*, err\)/.test(source),
      'gateway.ts cors catch must log the original error',
    );
  });

  it('returns a non-cacheable 500 on CORS error so CDNs cannot pin it', async () => {
    const source = await readFile(
      new URL('../server/gateway.ts', import.meta.url),
      'utf8',
    );
    // Find the catch block for cors_headers and assert Cache-Control:
    // no-store appears inside the response headers within it.
    const catchBlock = source.match(/catch \(err\)[\s\S]{0,1500}?\n\s{4}\}/);
    assert.ok(catchBlock, 'expected to find the cors catch block in gateway.ts');
    assert.ok(
      /['"]Cache-Control['"]:\s*['"]no-store['"]/.test(catchBlock![0]),
      'cors fail-closed 500 must set Cache-Control: no-store',
    );
  });
});

// No hosted, vendor or sibling host inherits credentialed CORS access.
describe('credentialed CORS app-host boundary', () => {
  const checks = [
    ['Edge', (origin: string) => !isDisallowedOriginJs(new Request('https://api.koreamonitor.test/x', { headers: { Origin: origin } }))],
    ['gateway', isAllowedOrigin],
  ] as const;
  for (const [surface, allows] of checks) {
    it(`${surface} rejects every hosted origin, including trailing-dot and translated forms`, () => {
      for (const hostedOrigin of HOSTED_ORIGINS) {
        const host = new URL(hostedOrigin).hostname;
        for (const origin of [`https://${host}`, `https://${host}.`, `https://${host.replaceAll('.', '-')}.translate.goog`]) {
          assert.equal(allows(origin), false, origin);
        }
      }
    });
    it(`${surface} rejects vendor, unknown and nested hosts including translated forms`, () => {
      for (const label of ['clerk.', 'abacus.', 'unknown.', 'nested.tech.']) {
        const host = `${label}koreamonitor.test`;
        for (const origin of [`https://${host}`, `https://${host}.`, `https://${host.replaceAll('.', '-')}.translate.goog`]) {
          assert.equal(allows(origin), false, origin);
          const request = new Request('https://api.koreamonitor.test/x', { headers: { Origin: origin } });
          for (const headers of [getCorsHeaders(request), getCorsHeadersJs(request)]) {
            assert.notEqual(headers['Access-Control-Allow-Origin'], origin, 'successful responses must not grant the refused origin');
          }
        }
      }
    });
  }
});
