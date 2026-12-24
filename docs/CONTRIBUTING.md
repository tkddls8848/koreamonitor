# Contributing to this fork

This is KoreaMonitor, a single-owner personal fork of [World Monitor](https://github.com/koala73/worldmonitor) (repository `tkddls8848/koreamonitor`). It runs as one screen, a local API, an embedded data store and the data collectors on the owner's machine. The old World Monitor browser app is gone; the last commit that has it is `c982ec57e`. There are no outside contributors, pull requests or hosted deployments; this guide records how changes are made and verified here.

## Development setup

Use Node.js 24 from `.nvmrc`, then `npm ci`. Copy `.env.example` to `.env.local` and fill in the keys you need. The personal server uses the embedded store settings; AI features need `OPENROUTER_API_KEY`. Without a data source's key its collector fails and its panel shows no data.

`npm run dev` serves the screen at `http://127.0.0.1:5173/` (override with `DEV_PORT` in `.env.local`) and proxies `/api` to the personal server on port 3000, so `npm run start:personal` must be running for real data. It does not prove the personal server's ingress (loopback binding, Host checks, `dist/` serving); `npm run build:personal` and `npm run start:personal` do. To look at a build without replacing `dist/` under a running server, build with `vite build --outDir <folder>` and start your own server with `WM_PERSONAL_DIST_DIR=<folder>`, other ports and another store file.

On Windows, `test:related` cannot spawn its test runs; run the changed files directly with `node --import tsx --test <file>`.

## Complete one change

1. Define the user's action and expected result before editing. Include a failure or recovery case when it matters.
2. Trace only the path needed for that result: interface, service, storage, workers and external dependencies. Read callers and existing tests.
3. Reproduce the current behavior. Make the smallest complete root-cause change. Add a test when existing coverage cannot prove the changed outcome.
4. Verify the same action and result. Classify failures as product defects, baseline failures, missing prerequisites or execution restrictions.
5. Commit to `main` and push. State what was exercised and what remains unverified.

A deterministic browser test may stub HTTP responses while exercising the real application; say which responses are controlled. An empty response does not prove a provider or cache works. For browser work, use the [verification skill](../.agents/skills/verify-koreamonitor/SKILL.md).

## Delivery

1. Run the required checks for the affected code (see [the code and check map](../AGENTS.md#find-the-code-and-its-checks)).
2. Commit to `main` with a message that states the outcome.
3. Fetch `origin/main` and reconcile before pushing. Push to `origin` (`tkddls8848/koreamonitor`). Never push to `upstream`, and never bypass the pre-push hook with `--no-verify`.
4. Watch CI on the pushed commit and repair relevant failures with a follow-up commit.

## Coding standards

- TypeScript for new code; avoid `any`.
- Follow the existing style: `const` by default, small focused functions.
- The screen is `src/korea/`; the few shared browser modules under `src/` (`config/`, `services/`, `types/`, `utils/`) are there because the server, scripts or the screen import them. Sebuf handlers go in `server/worldmonitor/{domain}/v1/`, API entries in `api/`, proto definitions in `proto/worldmonitor/{domain}/v1/`.

## Working with Sebuf (RPC framework)

1. Add or change the method in the `.proto` service definition. Every RPC needs `option (sebuf.http.config)`; time fields are `int64` Unix milliseconds with `INT64_ENCODING_NUMBER`.
2. Run `make generate` to regenerate `src/generated/` (install the tools once with `make install-buf install-plugins`, which needs Go).
3. Implement the handler in the domain's `handler.ts`; the gateway in `api/[domain]/v1/[rpc].ts` routes to it.
4. Call the generated client from `src/korea/api.ts` when the screen needs it.

`make lint` lints the protos and `make breaking` compares them with `main`.

## Adding data sources and feeds

Load the [add-data-source](../.agents/skills/add-data-source/SKILL.md) or [add-rss-feed](../.agents/skills/add-rss-feed/SKILL.md) skill.
