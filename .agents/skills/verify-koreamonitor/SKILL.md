---
name: verify-koreamonitor
description: Verify KoreaMonitor screen behavior in a real browser, on a private build and port. Use for the incident list, the map, the detail with the camera video, themes, phone and desktop sizes, or any change under korea.html and src/korea/.
metadata:
  internal: true
---

# Verify KoreaMonitor

KoreaMonitor is one screen: `korea.html` with `src/korea/`, served by the personal server at `/` and `/dashboard`. This skill proves its browser behavior. Use the [code and check map](../../../AGENTS.md#find-the-code-and-its-checks) for server, collector or documentation changes.

## Rules

- **Never touch the owner's server.** It may be running on port 3000 (store on 8079) and serves `dist/`. Do not stop it, restart it or overwrite `dist/`. Build to another folder and start your own server on other ports with its own store file.
- **Keys stay in `.env.local`.** Do not print that file or any key.
- **UTIC bans IPs that hammer it.** A private server fetches the road camera list once (the store file keeps it for 24 hours), so reuse the same store file between runs and keep the number of live runs small.
- Stop only what you started.

## 1. The mocked spec first

`npm run test:e2e` runs `e2e/korea-screen.spec.ts`, `e2e/korea-tour.spec.ts` (the 구경 screen) and `e2e/korea-stats.spec.ts` (지역 통계) (Playwright, every call mocked) at 1440x900 and on a phone. It proves the list, filters, detail layout, themes, refreshing, source failures and the phone layout. It cannot prove a real camera plays.

## 2. A real browser against real data

```bash
# Node.js 24 (.nvmrc)
npx vite build --outDir .claude/tmp/dist-verify
WM_PERSONAL_PORT=3300 WM_PERSONAL_STORE=embedded \
UPSTASH_REDIS_REST_URL=http://127.0.0.1:8379 \
WM_PERSONAL_STORE_FILE=.claude/tmp/store-verify.ndjson \
WM_PERSONAL_DIST_DIR=.claude/tmp/dist-verify \
node scripts/personal-server.mjs &
```

Wait for the first start to fetch the camera list, then run the check. It uses the installed Chrome through Playwright, which can play the H.264 road video that the bundled Chromium cannot:

```bash
BASE=http://127.0.0.1:3300/ OUT=.claude/verify-evidence/<name>/ TAG=run1 DARK=1 \
node .agents/skills/verify-koreamonitor/check.mjs
```

For each of 1440x900 and a 390x844 phone it opens the screen, picks the first incident that has nearby cameras, waits for the video to play and measures where things are. A pass means all of these hold:

- the video is playing (`currentTime` moves, a non-zero picture size) and the whole video frame is inside the window without scrolling;
- the picked list row is whole inside the list (desktop);
- no sideways scroll, `page errors 0`, `failed requests 0` (map tile requests are ignored, anything that answers 4xx or fails is not).

Look at the screenshots it saves (`<TAG>-<size>-1-default.png`, `-2-selected.png`, `-3-dark.png`) before you call it done; the numbers do not show a cut-off label.

Stop your server with its process id when you are done, and say in the report what was not run live.
