---
name: add-data-source
description: Add a new data source end to end — seeder, Redis seed-meta and health registration, RPC, source attribution, and docs, plus the KoreaMonitor incident pipeline when the screen shows it. Use when integrating a new API or dataset or adding a seed-*.mjs worker.
metadata:
  internal: true
---

# Add a data source

Source: [docs/CONTRIBUTING.md#adding-data-sources](../../../docs/CONTRIBUTING.md#adding-data-sources). Health contracts: [docs/health-endpoints.md](../../../docs/health-endpoints.md).

## Requirements

- Freely accessible (no paid-only API for core functionality), permissive license or public government data, updates at least daily, geo-locatable.

## Steps

1. Seeder (if the data is cached): a `scripts/seed-*.mjs` built on `runSeed(domain, resource, canonicalKey, fetchFn, opts)` from `scripts/_seed-utils.mjs`. Set `ttlSeconds` to at least 3x the cron interval. Load credentials with `loadEnvFile()` only. The seed must write `seed-meta:<key>`. Send a `User-Agent`. Register it as a collector in `scripts/personal-collect.mjs` (`DEFAULT_COLLECTORS`) next to its neighbours.
2. Health: register the key in `api/health.js` (`BOOTSTRAP_KEYS`, `STANDALONE_KEYS`, `SEED_META`, or `ON_DEMAND_KEYS`). Datasets with no screen consumer are standalone health keys.
3. Shared startup data goes through `api/bootstrap.js`; opt-in datasets stay on the on-demand path.
4. RPC: follow the `add-rpc-endpoint` skill (proto, `make generate`, handler in `server/worldmonitor/{domain}/v1/`, gateway). Non-JSON payloads (XML, binary, HTML embeds) may use a standalone Edge function listed in `api/api-route-exceptions.json`.
5. If KoreaMonitor shows it: normalize it into the incident model (`shared/korea-incidents.ts`, the source fetchers in `server/worldmonitor/infrastructure/v1/korea-incident-sources.ts`, handler `list-korea-incidents.ts` beside it) and render it in `src/korea/` (`model.ts`, `view.ts`, `map.ts`). The screen reads the local API through the generated client, `src/korea/api.ts`.
6. Anything else has no screen: the dataset stays a server dataset.
7. Read the provider's terms of use for every new outbound host and record licence, limits and required credit in [docs/source-terms.md](../../../docs/source-terms.md). Show the credit line on the screen when the terms ask a client to.

## Verify

- Producer and reader checks with fixtures (no live network in tests). Record live freshness separately when it matters.
- `npm run typecheck`, `npm run typecheck:api`, `npm run lint:boundaries`, `npm run test:related`, `npm run generate` if derived files changed.
- Browser behavior: the `verify-koreamonitor` skill.
