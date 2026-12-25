# src/korea

The screen: `korea.html` and `src/korea/`. Root `AGENTS.md` applies. Behaviour is described in [docs/screen.md](../../docs/screen.md); keep it in step.

- Plain TypeScript with MapLibre and hls.js. Build elements with `el()` (`dom.ts`) and set text with `textContent`; agency text never becomes markup (`npm run lint:safe-html`).
- Talk to the server only through `api.ts`, the generated client. Imports from outside `src/korea/` are pinned by `tests/korea-screen-imports.test.mjs`; add a new one there on purpose.
- Say what the data is: a failed source shows its last success, "nothing now" and "not received" are different sentences, video is 실시간 only after the player confirmed playback, and camera choice is by distance and the screen says so.
- 구경 (`tour*.ts`): places are the fixed list in `tour-places.ts`, named after what the picture shows. One player at a time, opened only for the place the viewer stops on (no prefetch: UTIC limits). Nothing is laid over a YouTube player. No stream addresses in the repository; sites that forbid embedding are linked only.
- 지역 통계 (`stats*.ts`, `stats.css`): SVG map from the boundary files alone, released when the tab is left. Map, ranking and detail show one indicator and period; 0, no data and not comparable stay different; every number carries its period. Change colours are orange 증가 and blue 감소, never red/green.
- One question per tab. A new feature replaces something or waits until the owner asks.
- Korean text only. Colour never carries meaning alone. Work on the desktop layout; a picked incident keeps the whole video visible without scrolling at 1440x900.
