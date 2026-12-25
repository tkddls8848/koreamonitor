# src/korea

Applies to the KoreaMonitor screen: `korea.html` and `src/korea/`. Root `AGENTS.md` still applies. Design: [docs/superpowers/specs/2026-12-24-korea-monitor-design.md](../../docs/superpowers/specs/2026-12-24-korea-monitor-design.md).

- The screen is plain TypeScript with MapLibre and hls.js. Build elements with `el()` (`dom.ts`) and set text with `textContent`; agency text must never become markup, so there is no `innerHTML` (`npm run lint:safe-html`).
- It talks to the server only through the generated client (`api.ts`). It never imports `server/`, `api/` or `scripts/` (`npm run lint:boundaries`).
- Everything it imports from outside `src/korea/` is pinned by `tests/korea-screen-imports.test.mjs`: the DOM fallbacks, the live-video session and `safe-storage`. A new shared import must be added there on purpose.
- Say what the data is: a failed source is shown with its last success, "nothing now" and "not received" are different sentences, and a video is called 실시간 only after the player confirmed playback. Camera choice is by distance, and the screen says so.
- 구경 (`tour*.ts`): places are the fixed list in `tour-places.ts`, named after what the picture shows, and chosen on the map (`tour-map.ts`: marks, counted marks, switches). One player at a time on the page, opened only for the place the viewer stops on (no prefetch: UTIC limits). Nothing is laid over a YouTube player. Stream addresses are never written in the repository; sites whose terms forbid embedding are linked only.
- Text is Korean only. Colour carries kind and severity but never alone (icon, shape, text). Buttons on a phone are at least 44 px.
- A picked incident keeps the whole video visible without scrolling at 1440x900 and 390x844; the times, direction, sources and originals come below it.
- Check a UI change with `npm run test:e2e`, `npm run test:dom` and the `verify-koreamonitor` skill (real Chrome, a private build and port).
