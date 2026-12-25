# src/korea

Applies to the KoreaMonitor screen: `korea.html` and `src/korea/`. Root `AGENTS.md` still applies. Design: [docs/superpowers/specs/2026-12-24-korea-monitor-design.md](../../docs/superpowers/specs/2026-12-24-korea-monitor-design.md).

- The screen is plain TypeScript with MapLibre and hls.js. Build elements with `el()` (`dom.ts`) and set text with `textContent`; agency text must never become markup, so there is no `innerHTML` (`npm run lint:safe-html`).
- It talks to the server only through the generated client (`api.ts`). It never imports `server/`, `api/` or `scripts/` (`npm run lint:boundaries`).
- Everything it imports from outside `src/korea/` is pinned by `tests/korea-screen-imports.test.mjs`: the DOM fallbacks, the live-video session, `safe-storage` and `shared/korea-regions.ts`. A new shared import must be added there on purpose.
- Say what the data is: a failed source is shown with its last success, "nothing now" and "not received" are different sentences, and a video is called 실시간 only after the player confirmed playback. Camera choice is by distance, and the screen says so.
- 구경 (`tour*.ts`): places are the fixed list in `tour-places.ts`, named after what the picture shows, and chosen on the map (`tour-map.ts`: marks, counted marks, switches). One player at a time on the page, opened only for the place the viewer stops on (no prefetch: UTIC limits). Nothing is laid over a YouTube player. Stream addresses are never written in the repository; sites whose terms forbid embedding are linked only.
- 지역 통계 (`stats*.ts`, `stats.css`): the map is SVG from the boundary files alone (no tiles, no WebGL) and is released when the tab is left. The map, ranking and detail show one indicator and period; 0, no data and not comparable stay three different things, and every number carries its period. Change colours diverge (orange 증가, blue 감소), never red/green. Design: [region stats](../../docs/superpowers/specs/2026-12-25-region-stats-design.md).
- One question per tab: 사고·재난 = 지금 무슨 일이 있나, 구경 = 지금 거기는 어떤 모습인가, 지역 통계 = 이 지역은 어떻게 변하고 있나. A new feature replaces something or waits until the owner asks.
- Text is Korean only. Colour carries kind and severity but never alone (icon, shape, text). Buttons on a phone are at least 44 px.
- A picked incident keeps the whole video visible without scrolling at 1440x900 and 390x844; the times, direction, sources and originals come below it.
- Check a UI change with `npm run test:e2e`, `npm run test:dom` and the `verify-koreamonitor` skill (real Chrome, a private build and port).
