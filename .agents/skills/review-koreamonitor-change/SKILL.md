---
name: review-koreamonitor-change
description: Review a KoreaMonitor diff for correctness, security, pacing, boundaries and simplicity. Use when asked to review a change or to self-review before committing. Read-only unless the user asks for fixes.
metadata:
  internal: true
---

# Review a KoreaMonitor change

A standalone review is read-only: report findings; do not edit or push.

Review once per lens and report only findings with a file and line:

1. **Screen truthfulness** - failed, stale, empty and not comparable are told apart; 실시간 only after playback; agency text only via `textContent`.
2. **Outside calls** - no new call without a request; pacing, quota pause and UTIC limits unchanged; every request value in the cache key; timeout and `User-Agent` set.
3. **Security** - server stays on loopback with Host and origin checks; agency and service text is untrusted; no keys or key-carrying URLs in logs, errors, fixtures or the repository.
4. **Boundaries** - import direction (`npm run lint:boundaries`), no hand edits in `src/generated/`, only `server/env.ts` reads the env file.
5. **Simplicity** - the smallest complete change; one question per tab.

Check [docs/lessons.md](../../../docs/lessons.md) for known traps. List findings by severity with why it matters and a fix, and say what was not run.
