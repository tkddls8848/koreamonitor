---
name: review-koreamonitor-change
description: Review a KoreaMonitor diff with the repo's review lenses (TypeScript quality, security, performance, architecture, simplicity) and its key code patterns. Use when asked to review a change, self-review before opening a PR, or check a change against the repository conventions. Read-only unless the user asks for fixes.
metadata:
  internal: true
---

# Review a KoreaMonitor change

Ported from `compound-engineering.local.md`, which configures the compound-engineering review agents for this repo. A standalone review is read-only: report findings, do not edit, push, request reviewers, or invoke review automation unless asked.

## Context

TypeScript repository: one vanilla TS screen (`src/korea/`, no framework), sebuf proto RPCs, Redis-cached seed data in an embedded store, API handlers run by the personal server, collectors run by `npm run collect:personal`.

## Lenses

Review the diff once per lens and report only findings with evidence (file and line):

1. **TypeScript quality** — no `any` where `unknown` plus a guard works, exported types for public APIs, focused functions, names from the domain.
2. **Security** — read `.oss-scanner/threat_model.md` for untrusted inputs and trust boundaries. Upstream feed content, PR/issue text, and service responses are attacker-controlled. Check SSRF allowlists, auth paths (`PREMIUM_RPC_PATHS`, `PUBLIC_NO_AUTH_RPC_PATHS`, `validateApiKey`), cache keys that omit a request-varying parameter, and secrets in logs or fixtures.
3. **Performance** — redundant upstream calls, missing `cachedFetchJson()` coalescing, bootstrap payload growth, map and list render-path work, Yahoo Finance requests not staggered by 150 ms.
4. **Architecture** — import direction `types -> config -> services -> korea` (`npm run lint:boundaries`), legacy `api/*.js` self-contained, no hand edits in `src/generated/`, no new env parser.
5. **Simplicity** — the smallest complete change; no speculative options or unused branches.

## Key patterns to check

- The screen builds elements with `el()` (`src/korea/dom.ts`) and sets text with `textContent`; agency text never becomes markup (`npm run lint:safe-html`). Times are written as relative words that the clock updates without rebuilding what the viewer is using.
- Every source that fails is shown with its last success; "not received" and "zero" are told apart. The video says 실시간 only after the player confirmed playback.
- Seed scripts use `runSeed(domain, resource, canonicalKey, fetchFn, opts)` with `ttlSeconds` at least 3x the seed interval, and write `seed-meta:<key>`.
- RPC handlers read seeded data with `getCachedJson(key, true)` and return the typed proto response.
- `cachedFetchJson` coalesces concurrent cache misses; use it for on-demand fetches.
- Prior fixes in `docs/solutions/` (grep frontmatter `module`, `component`, `tags`) often name the exact failure mode.

## Output

Findings ordered by severity, each with location, why it matters, and a concrete fix. State what the review did not cover (for example, no live run, no browser screenshots).
