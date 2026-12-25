# Architecture

> **KoreaMonitor.** This repository (`tkddls8848/koreamonitor`) is a fork of World Monitor with one screen, `korea.html`. The old World Monitor browser app was removed; the last commit that has it is `c982ec57e`. The server side of that product, the world RPCs, the collectors and the health checks, is still here and described below, but no screen shows it. Where a section below still says "dashboard", "panel" or "variant", it describes that removed app or the data it read.

## Personal fork runtime

This fork is a single-owner personal setup on one machine. It has four parts:

| Part | Command | Role |
|------|---------|------|
| Personal server | `npm run start:personal` (`scripts/personal-server.mjs`) | Serves the built dashboard (`dist/`) and the local API on loopback, `private, no-store` |
| Local API | `scripts/local/local-api-server.mjs`, started by the personal server | Runs the `api/` handlers (built with `npm run build:personal`) on a loopback port, with cloud fallback off |
| Embedded store | `scripts/local/embedded-store.mjs`, started when `WM_PERSONAL_STORE=embedded` | Redis REST compatible store on `127.0.0.1:8079`, snapshot in `.personal/store.ndjson`; implements only the commands and pinned scripts the collectors and handlers use |
| Collectors | `npm run collect:personal` (`scripts/personal-collect.mjs`) | Run the `seed-*` collectors against the store, once or with `--watch N` |

`npm run scenario:local` evaluates a supplied exposure snapshot without a queue or store. The intelligence history is a `node:sqlite` file (`.personal/intel-history.sqlite`). The personal server also starts the scenario worker when a store is configured.

`npm run build:personal` runs the strict VITE secret guard, builds the API handler bundles and builds the KoreaMonitor screen into `dist/`. The browser has no sign-in, checkout, analytics, error reporting or service worker. The personal setup uses explicit OpenRouter `:free` models. The server and collectors record requests in a shared SQLite quota ledger under `.personal/`. External access uses an HTTPS reverse proxy in front of the loopback listener.

### The screen: KoreaMonitor

The personal server shows one screen, KoreaMonitor: `korea.html` with `src/korea/` (design: [the spec](superpowers/specs/2026-12-24-korea-monitor-design.md)). `/` and `/dashboard` open it; it is the only page the build emits and every other `.html` is a 404.

It has two screens: the incidents (사고·재난, the default) and 구경 (`#tour`, `#tour=<place id>`; [design](superpowers/specs/2026-12-25-tour-mode-design.md)), which marks hand-picked places on a map (`tour-map.ts`) and shows one at a time as a live road camera or YouTube video (`tour-places.ts`), with weather and sunrise/sunset from `get-place-weather` (Open-Meteo, cached 10 minutes; terms in [source-terms.md](source-terms.md)). Only one video plays on the whole page.

The third screen, 지역 통계 (`#stats`, `#stats=<indicator>/<code>`; [design](superpowers/specs/2026-12-25-region-stats-design.md)), paints the regions as SVG from the boundary files (`stats*.ts`), beside one region in detail (the figure as a sentence, its line over the months, and links to the incidents and tour places inside it; for population change also births minus deaths and net migration). Five indicators stand above the map; search, the other sixteen and the ranking are under 더 보기. Behind it the server holds regional statistics for the 16 시도 and 256 시군구: resident registration by month (`jumin.mois.go.kr`, data.go.kr) and the 2025 traffic accident and crime files. Counts are stored without expiry in `korea:stats:v1` and ratios are computed on read (`shared/korea-region-stats.ts`); `list-region-indicators`, `get-region-stats` and `get-region-profile` answer from the store and fetch a newly published month behind the response (`region-stats-collect.ts`: one at a time, 6 hours after a failure). Seven figures come from the KOSIS open API with `KOSIS_API_KEY` (`shared/korea-region-kosis.ts` matches each table's own region codes onto the current ones, `region-stats-kosis-collect.ts` fetches by each table's publication rhythm into `korea:stats:kosis:v1`; the key is never logged, stored or returned). `npm run collect:personal -- region-stats` fills both stores; it is not a default collector. Boundaries are `public/data/korea-sido.json` and `korea-sgg.json`, keyed by administrative codes (`shared/korea-regions.ts` maps them to the ISO 시도 codes).

It stands on its own: MapLibre used directly, its own stylesheet, Wanted Sans (`public/fonts/wanted-sans/`, OFL). It reads the local API through the generated infrastructure client (`list-korea-incidents`, `list-nearby-road-cameras`, `list-road-cameras`, `get-road-camera-stream`, `get-place-weather`) and plays camera video with `src/services/live-video/session.ts` (hls.js). It imports from outside `src/korea/` only the modules listed in `tests/korea-screen-imports.test.mjs`, which fails if it reaches code that was removed with the old screen. The basemap is OpenFreeMap vector tiles; when they do not arrive the markers, the province shapes and the list still work.

Seeded datasets keep the existing store contracts; personal startup accepts only a loopback store endpoint. A dataset with no collected data is unavailable, not an empty observation.

> **Ownership rule**: When the runtime topology, API surface, or bootstrap keys change, this document must be updated in the same commit.

> **Design philosophy**: For the "why" behind architectural decisions, intelligence tradecraft, and algorithmic choices, see [Design Philosophy](architecture.md).

KoreaMonitor shows the accidents and disasters in Korea now. Its data comes from agencies (ITS, UTIC, KMA, AirKorea, and later the emergency messages) that the server fetches on demand into the shared cache; the server also carries, unchanged, everything the old World Monitor collected from dozens of world sources.

---

## 1. System Overview

```
┌──────────────────────────────────────────────────────────────┐
│                           Browser                             │
│  ┌────────────────────┐  ┌──────────────────┐                │
│  │ MapLibre map       │  │ list + detail    │                │
│  └─────────┬──────────┘  └────────┬─────────┘                │
│            └──────────────────────┘ hls.js camera video       │
│                     │ fetch /api/*                            │
└─────────────────────┼────────────────────────────────────────┘
                      │
           ┌──────────▼──────────┐       ┌────────────────────┐
           │  Personal server    │       │  Collectors        │
           │  (static + ingress) │       │  collect:personal  │
           │          │          │       └─────────┬──────────┘
           │   Local API server  │                 │
           │   (api/ handlers)   │                 │
           └──────────┬──────────┘                 │
                      │                            │
               ┌──────▼────────────────────────────▼──┐
               │ Embedded store (127.0.0.1:8079)      │
               │ + node:sqlite intelligence history   │
               └──────────────────┬───────────────────┘
                                  │
              ┌───────────────────┼──────────────────┐
        ┌─────▼───┐         ┌─────▼───┐         ┌────▼────┐
        │ Finnhub │         │  Yahoo  │         │ ACLED   │
        │ OpenSky │         │  GDELT  │         │ UCDP    │
        │   ...   │         │   ...   │         │   ...   │
        └─────────┘         └─────────┘         └─────────┘
        upstream hosts: docs/source-terms.md
```

**Source files**: `package.json`, `scripts/personal-server.mjs`, `scripts/local/`

---

## 2. Personal runtime topology

| Process | Role |
|---------|------|
| Node.js personal server | Loopback-only static screen, local API and embedded store |
| Collectors | Fetch enabled providers using the owner's credentials |
| Scenario worker | Runs queued scenario jobs from the store |
| Optional HTTPS proxy | Private external access to the same personal server |

Container images, Compose, nginx, supervisor configuration and the hosted deployment (Vercel, Railway, Convex, Clerk) are removed. `docs/internal/public-launch-disclosures.md` lists what a future public launch would have to disclose.

## 3. Frontend Architecture

The browser code is `korea.html` and `src/korea/`, plain TypeScript with MapLibre GL and hls.js, built by `vite.config.ts` as one entry. There is no framework, no router and no global state library.

| File | Role |
|------|------|
| `src/korea/main.ts` | Entry: installs the DOM fallbacks, loads the stylesheet, starts `app.ts` |
| `src/korea/app.ts` | The screen: refreshing about once a minute while the tab is visible, selection shared by the list and the map, the detail, the source panel, the theme |
| `src/korea/model.ts` | Turns the server's incident list into the model the screen draws (filters, ordering, times, "ended" handling) |
| `src/korea/view.ts`, `dom.ts`, `icons.ts` | List rows and detail text built with `el()`; agency text only ever becomes text nodes |
| `src/korea/map.ts`, `basemap.ts`, `geo.ts` | MapLibre map, the OpenFreeMap vector style, province shapes (`public/data/korea-provinces.geojson`), distance helpers |
| `src/korea/camera.ts` | The camera player on top of `src/services/live-video/session.ts` (hls.js) |
| `src/korea/api.ts` | The only door to the server: the generated infrastructure client |

Modules outside `src/korea/` that it imports are pinned by `tests/korea-screen-imports.test.mjs`. The other browser-side files that remain under `src/` (`config/`, `services/`, `shared/`, `types/`, `utils/`) are kept because `server/`, `api/`, `scripts/` or `shared/` import them; no screen uses them.

**Source files**: `korea.html`, `src/korea/`, `vite.config.ts`, `src/services/live-video/`

---

## 4. API Layer

### API entries

The `api/` directory holds two kinds of endpoints. `npm run build:personal` bundles them and the local API server runs them in-process:

- **Domain intelligence gateways** — generated from proto contracts and backed by handlers under `server/worldmonitor/**`. The per-domain thin entry points (`api/<domain>/v<N>/[rpc].ts`) are produced via `createDomainGateway` (`server/gateway.ts`) and esbuild-bundled into `api/<domain>/v<N>/[rpc].js` (gitignored build output).
- **Operational endpoints** — hand-written for concerns that don't fit the contract model: bootstrap/health, the brief reader, RSS and feed proxies, Trip Assessment (`api/travel-risk-assessment.ts`) and a few data passthroughs.

Compact health separates actionable `problems` from bounded `pending` diagnostics. Both retain the source diagnosis. Pending deadlines also bound the verdict cache lifetime.

Entries are bundled per file, a constraint enforced by `tests/edge-functions.test.mjs` and the pre-push esbuild bundle check. Hand-written endpoints that genuinely cannot be proto-defined are listed in `api/api-route-exceptions.json` and enforced by `npm run lint:api-contract`.

### Shared Helpers

| File | Purpose |
|------|---------|
| `_cors.js` | Origin allowlist |
| `_personal-providers.js` | Internal calls to the adapters inside the personal server; no external relay configuration |
| `_upstash-json.js` | Store reads for legacy entries |
| `_json-response.js` | JSON response helper |

### Gateway Factory

`server/gateway.ts` provides `createDomainGateway(routes)` for per-domain bundles. Pipeline:

1. Origin check (403 if disallowed)
2. CORS headers
3. OPTIONS preflight
4. Route matching (static Map lookup, then dynamic `{param}` scan)
5. POST-to-GET compatibility (for stale clients). Unmatched POSTs with a trusted `Content-Length` under 1 MB may be retried as GET when a GET handler exists for the path. The body is all-or-nothing: JSON objects of scalars and scalar arrays become query parameters; object values, nested/non-scalar array members, non-object JSON, malformed JSON, and unread bodies return 400 without applying a partial translation. Empty or whitespace-only bodies still fall through to GET with no extra query parameters. Unknown paths still 404/405. Array expansion remains capped at 200 values per key.
6. Handler execution with error boundary
7. ETag generation (FNV-1a hash) + 304 Not Modified
8. Cache header application

The personal ingress authenticates the owner before any request reaches the gateway, so the gateway applies no API keys, entitlements or rate limits.

### Cache Tiers

| Tier | s-maxage | Use case |
|------|----------|----------|
| fast | 300s | Live event streams, flight status |
| medium | 600s | Market quotes, stock analysis |
| slow | 1800s | ACLED events, cyber threats |
| static | 7200s | Humanitarian summaries, ETF flows |
| daily | 86400s | Critical minerals, static reference data |
| no-store | 0 | Vessel snapshots, aircraft tracking |

### Domain Handlers

`server/worldmonitor/<domain>/v1/handler.ts` exports handler objects with per-RPC functions. Each RPC function uses `cachedFetchJson()` from `server/_shared/redis.ts` for cache-miss coalescing: concurrent requests for the same key share a single upstream fetch and Redis write.

The `scorecard/v1` domain is an exception to request-time upstream fetching. Its generated `ScorecardService` country, list, and bloc RPCs read one frozen cohort from `scorecard:five-factor:v1:read-model`, then use `scorecard:five-factor:v1` only as a bounded last-good fallback. The canonical pure adapters and country scorer live under `scripts/scorecard/v1/` for the scripts-root publisher; a checked generator emits Edge-safe copies under the server domain, which owns Redis reads, bloc scoring, and public response conversion.

The `supply-chain/v1` country-vulnerability, ranking, and chokepoint-dependency RPCs also read a collector-published cohort instead of fetching upstream data at request time. `seed-supply-vulnerability.mjs` scores each country and builds the chokepoint inverse index in one pass, writes country and chokepoint shards into the inactive Redis slot, and switches the shared cohort pointer only after every shard is valid. The manifest and every shard carry an explicit redistribution-policy version; readers reject an older unmarked cohort until the matching publisher activates a current one. Every direct RPC or MCP response fails closed on provider inputs whose programmatic redistribution is restricted, The canonical cohort retains the full attribution-bound evidence for internal audit, but the restricted values do not leave through these routes. The three routes are also `no-store`.

`IntelligenceService.GetCountryCoverage` is the inverse case: it serves an agent surface that must agree, event for event, with what the browser country panel renders. Rather than reimplement the panel's rules server-side, the rules were moved to `shared/` and both sides import them — `country-headline-match.ts` (which country a headline is primarily about), `threat-keyword-classifier.ts` (lane and severity), and `country-timeline-events.ts` (36-hour incident clustering and structured-record precedence). A second copy of any of these is the defect this arrangement exists to prevent, and the ordering between them is load-bearing: cluster first, then filter by country, because a cluster is represented by its earliest member.

Its coverage half fetches Google News at request time through `news/v1`'s shared fetcher rather than standing up a second RSS transport; its structured half composes five existing first-party RPCs. Because several of those upstream handlers catch their own failures and return an empty array, this route cannot learn about an outage from a thrown error — it reads the backing seed key's own hit/miss/error status instead, and reports `failed` rather than `empty` when the cache is unreadable. Producers that genuinely cannot prove they were reached report `unknown`. `degraded` covers only `stale` and `failed`, the states that mean something changed; the per-producer `sources` block, always populated, is where the guarantee lives that an empty event list is never silently healthy.

`MarketService.GetPhysicalDivergenceIndex` is also a read-model RPC. The daily macro seed bundle normalizes SGE SHAU/SHAG benchmarks against the independently timestamped COMEX and FX snapshots, appends bounded per-metal history, and atomically publishes `market:physical-divergence:v1`, its health metadata, activation marker, and transition cooldowns. The handler revalidates the stored contract and re-ages every input clock before it serves the response; the route is `no-store` so independently aging cohorts are never joined through a stale shared cache. MCP reads the same normalized snapshot, and the commodities panel renders the same explicit `ok`, `insufficient_history`, `stale_input`, or `missing_input` states.

**Source files**: `api/`, `server/gateway.ts`, `server/router.ts`, `server/_shared/redis.ts`, `server/worldmonitor/`

---

## 5. Proto/RPC Contract System

The project uses the **sebuf** framework built on Protocol Buffers:

```
proto/ definitions
    ↓ buf generate
src/generated/client/   (TypeScript RPC client stubs)
src/generated/server/   (TypeScript server message types)
```

Service definitions use `(sebuf.http.config)` annotations to map RPCs to HTTP verbs and paths. GET fields require `(sebuf.http.query)` annotation. `repeated string` fields need `parseStringArray()` in the handler. `int64` maps to `string` in TypeScript.

CI enforces generated code freshness via `.github/workflows/proto-check.yml`: runs `make generate` and fails if output differs from committed files. Phase 1 froze `proto/` and `src/generated/`; the leads, feedback and company-monitoring definitions whose gateways were deleted are pruned in Phase 2 (`RETIRED_GENERATED_SERVICES` in `scripts/enforce-sebuf-api-contract.mjs`).

**Source files**: `proto/`, `Makefile`, `src/generated/`, `.github/workflows/proto-check.yml`

---

## 6. Data Pipeline

### Bootstrap Hydration

`/api/bootstrap` reads cached keys from Redis in a single batch call in two tiers (fast and slow). KoreaMonitor does not call it; it was the old dashboard's startup path and stays as a server endpoint. Large or opt-in datasets use a public, CDN-shielded single-key request and are consumed through `ensureHydrated(key)` only when their panel renders. Tier-hydrated data is consumed by panels via `getHydratedData(key)`.

### Seed Scripts

`scripts/seed-*.mjs` fetch upstream data, transform it, and write to Redis via `atomicPublish()` from `scripts/_seed-utils.mjs`. Atomic publish acquires a Redis lock (SET NX), validates data, writes the cache key, writes `seed-meta:<key>` with `{ fetchedAt, recordCount }`, and releases the lock.

`seed-five-factor-scorecard.mjs` runs inside the `seed-bundle-country-reference` bundle. It reads only landed source snapshots, builds the closed scorecard evidence ledger, stages a narrow hash read model, and atomically switches the canonical cohort and read model with one idempotent Lua publication. `seed-meta:scorecard:five-factor` and health coverage remain separate from deployment and production-acceptance evidence.

`seed-supply-vulnerability.mjs` runs once per durable turn in the static-reference bundle after its mirrored inputs. It publishes `supply-chain:vulnerability:cohort:v1` plus two-slot country and chokepoint shards, then writes separate activation and seed-health metadata. The cohort pointer is the read authority; compatibility manifests are not independent publication clocks.

### Collectors

`npm run collect:personal` (`scripts/personal-collect.mjs`) runs the collectors one at a time against the embedded store, once or every N minutes with `-- --watch N`. `DEFAULT_COLLECTORS` lists every bundle and the standalone collectors it runs; a collector whose API key is missing fails on its own and the pass continues. Bundles skip members that are still fresh. Standalone collectors in `STANDALONE_INTERVAL_MIN` skip a pass while their last success (kept in `.personal/collect-state.json`) is younger than their interval. `seed-pizzint.mjs` runs the collector's PizzINT producer block against the store, since the relay itself does not run in personal mode.

After a full bulk pass the watch loop runs the store purge (`scripts/personal-store-purge.mjs`, rules in `scripts/local/store-purge.mjs`) at most every six hours. It deletes only three kinds of key: orphan families of retired features (`ORPHAN_RULES`, each proved unreferenced by `tests/personal-store-purge.test.mjs`), values that start like JSON but do not parse or claim a future fetch, and registered data keys (`api/health.js` registries) or enveloped keys whose last fetch or newest item is older than three times their own freshness budget. History archives, collector state, counters and the owner's records are protected, an unclassified key is never touched, and a value rewritten since the scan is kept. `WM_STORE_PURGE=dry-run|off` and `node scripts/personal-store-purge.mjs --dry-run --list` control it.

The personal server runs the AIS and OREF live loops in-process. The collector runs batch producers through standalone seed scripts and the backup bundles.

The market backup bundle also persists 14 days of timestamped hourly Yahoo closes for the news-to-market correlation panel. This series is an on-demand bootstrap key, so it does not increase the default hydration payload.

### Health Monitoring

`api/health.js` checks every bootstrap and standalone key. For each key it reads `seed-meta:<key>` and compares `fetchedAt` against `maxStaleMin`. Cascade groups handle fallback chains (e.g., theater-posture: live, stale, backup). Returns per-key status: OK, STALE, WARN, EMPTY.

**Source files**: `api/bootstrap.js`, `api/health.js`, `scripts/_seed-utils.mjs`, `scripts/seed-*.mjs`, `scripts/personal-providers.cjs`, `shared/bootstrap-tier-keys.js`

---

## 7. Local API server

`scripts/local/local-api-server.mjs` runs the bundled `api/` handlers on a dynamic loopback port. The personal server starts it with `mode: 'docker'` and cloud fallback off, so a missing handler answers 404 instead of reaching the upstream API. It strips its own transport token before a handler sees the request and monkey-patches `globalThis.fetch` to force IPv4 (many government APIs have broken IPv6).

**Source files**: `scripts/personal-server.mjs`, `scripts/local/local-api-server.mjs`, `scripts/build-sidecar-handlers.mjs`

---

## 8. Security Model

### Trust Boundaries

```
Browser ↔ Personal ingress (loopback, Host allowlist) ↔ Local API ↔ Upstream APIs
Collectors ↔ Upstream APIs, Embedded store
```

### Content Security Policy

The personal ingress serves the built `korea.html` unchanged and adds no CSP header; it answers only loopback Host values (plus `WM_PERSONAL_ALLOWED_HOSTS`) and sends `private, no-store`.

### Authentication

The personal ingress listens only on loopback and serves the dashboard without a login. It checks Host on every request and rejects cross-origin API requests. `WM_PERSONAL_ALLOWED_HOSTS` adds exact Host values for a trusted reverse proxy. The app serves these hosts without authentication, so the proxy controls remote access. Provider API keys stay in the server environment; `npm run security:vite-env-secrets -- --strict-local` keeps them out of `VITE_*` variables.

**Source files**: `scripts/personal-server.mjs`, `index.html`, `src/services/runtime.ts`, `scripts/check-vite-env-secrets.mjs`

---

## 9. Caching Architecture

### Four-Layer Hierarchy

```
Bootstrap seed (collectors write to the store)
    ↓ miss
In-memory cache (per server process, short TTL)
    ↓ miss
Embedded store (Redis REST compatible, cachedFetchJson coalesces concurrent misses)
    ↓ miss
Upstream API fetch (result cached back to Redis + seed-meta written)
```

### Cache Key Rules

Every RPC handler with shared cache MUST include request-varying parameters in the cache key. Failure to do so causes cross-request data leakage.

### ETag / Conditional Requests

`server/gateway.ts` computes an FNV-1a hash of each response body and returns it as an `ETag`. Clients send `If-None-Match` and receive `304 Not Modified` when content is unchanged.

### Cache headers

The personal ingress answers every request `private, no-store`, so `Cache-Control` and `CDN-Cache-Control` tiers set by handlers only matter to the browser and to code shared with the upstream deployment.

### Seed Metadata

Every cache write also writes `seed-meta:<key>` with `{ fetchedAt, recordCount }`. The health endpoint reads these to determine data freshness and raise staleness alerts.

The five-factor scorecard adds an atomic two-key read pattern: `scorecard:five-factor:v1` is the auditable evidence-plus-result rollback unit, while `scorecard:five-factor:v1:read-model` serves country fields and the compact list without downloading the multi-megabyte canonical value. Both keys switch and retain TTL together; malformed hash fields fall back to the canonical last-good cohort.

**Source files**: `server/_shared/redis.ts`, `server/gateway.ts`, `api/health.js`

---

## 10. Testing

### Unit and Integration

`node:test` runner. Test files in `tests/*.test.{mjs,mts}` cover server handlers, seeders and collectors, cache keying, edge function constraints, data validation, health checks, the feed catalog, the KoreaMonitor incident pipeline and province data. Run them with `node --import tsx --test`, as CI does (`npm run test:data` is the full suite, `npm run test:related` the changed ones; on Windows run the changed files directly).

### DOM tests

`tests/dom/*.test.mts` run under vitest with happy-dom (`npm run test:dom`): the screen's camera player and view (`korea-camera`, `korea-view`), the shared live-video session and `safe-storage`, and a few server-handler suites.

### API and personal provider tests

`api/*.test.mjs` and the personal provider suites in `scripts/*.test.cjs` (`npm run test:api`) test CORS handling, bootstrap, health, feed proxies and the personal provider ingestion paths.

### End-to-End

`e2e/korea-screen.spec.ts`, `e2e/korea-tour.spec.ts` and `e2e/korea-stats.spec.ts` (Playwright, `npm run test:e2e`) drive the screen with every call mocked (`e2e/korea-screen-fixtures.ts`) at 1440x900 and on a phone: the list and filters, a picked incident with its whole camera player in view, refreshing, source failures, the basemap failing, themes and the phone layout; the second file covers the 구경 screen. A real camera and the real agencies are checked by hand with the `verify-koreamonitor` skill.

### Edge Function Guardrails

`tests/edge-functions.test.mjs` validates that all non-helper `api/*.js` files are self-contained: no `node:` built-in imports, no cross-directory `../server/` or `../src/` imports. The pre-push hook also runs an esbuild bundle check on each endpoint.

### Pre-Push Hook

Runs before every `git push`: the secret guards, the type checks, the boundary and safe-HTML lints, the derived-file check and, when `proto/` or the generated code changed, the proto freshness check.

**Source files**: `tests/`, `e2e/`, `playwright.config.ts`, `.husky/pre-push`

---

## 11. CI

Every workflow runs on each push to `main`. CI deploys nothing.

| Workflow | Checks |
|----------|--------|
| `typecheck.yml` | `tsc --noEmit` for the screen, API, DOM-test and e2e projects |
| `lint-code.yml` | Unicode safety, Biome, import boundaries, the sebuf API contract, outbound deadlines, safe local storage, the VITE secret guard, committed derived files |
| `test.yml` | `test:data` in three shards, the suites that read build output (`vite build` and `build:personal`), DOM tests, `test:api`, the KoreaMonitor Playwright spec |
| `proto-check.yml` | `make generate` leaves no difference |

The local pre-push hook (`.husky/pre-push`) runs the secret guards, the type checks, the boundary lint and the derived-file check.

---

## 12. Directory Reference

```
.
├── api/                    API entries run by the local API server
│   ├── _*.js               Shared helpers (CORS, relay, store reads)
│   └── <domain>/           Domain endpoints (aviation/, climate/, conflict/, ...)
├── docs/                   Working notes, specs and plans, documented solutions, source terms
├── e2e/                    The KoreaMonitor screen's Playwright spec and its mock fixtures
├── proto/                  Protobuf service definitions (sebuf framework)
├── public/                 Static assets: Wanted Sans, province shapes, world boundary data, brief fonts
├── scripts/                Collectors, personal server, build and check scripts
│   ├── data/               Static data the collectors and providers read
│   └── local/              Local API server, embedded store, baseline tooling
├── server/                 Server-side code (bundled into the API entries)
│   ├── _shared/            Store, LLM, caching utilities
│   ├── gateway.ts          Domain gateway factory
│   ├── router.ts           Route matching
│   └── worldmonitor/       Domain handlers (mirrors proto structure)
├── shared/                 Cross-runtime data and helpers (markets, RSS domains, owner id, Korea incidents)
├── src/                    Browser code (TypeScript)
│   ├── korea/              The KoreaMonitor screen
│   ├── bootstrap/          DOM and AbortSignal fallbacks the screen installs first
│   ├── generated/          Proto-generated client/server stubs (DO NOT EDIT)
│   └── config/, services/, shared/, types/, utils/   Modules the server, scripts or shared code import
├── tests/                  Unit/integration tests (node:test) and tests/dom (vitest)
├── korea.html              The one page
└── vendor/                 Vendored packages installed through file: dependencies
```

The personal server starts `scripts/personal-providers.cjs` in-process for AIS, OREF and on-demand provider requests. It opens no relay listener. The private adapter route is blocked at ingress and accepts only the server-generated transport token. Batch tasks run only under `personal-collect.mjs`; `personal-collector-tasks.cjs` contains the remaining one-shot producers. Hosted cloud fallback, Telegram/X account feeds, the relay widget generator and downstream WebSocket fanout are removed.
