---
name: verify-koreamonitor
description: Verify KoreaMonitor screen behavior in a real browser, on a private build and port. Use for the incident list, the map, the camera video, the 구경 and 지역 통계 tabs, themes, or any change under korea.html and src/korea/.
metadata:
  internal: true
---

# Verify KoreaMonitor

One screen, `korea.html` with `src/korea/`, served by the local server at `/` and `/dashboard`. This skill proves its browser behavior. For server code use the [code and check table](../../../AGENTS.md#code-and-checks).

## Rules

- **Never touch the owner's server** (port 3000). Do not stop or restart it, or overwrite its `dist/`. Work in your own worktree, on another port.
- **No real ITS or UTIC key** in a server you start: ITS has a monthly limit and UTIC blocks addresses. A fresh worktree has no `.env.local`; also set both to empty in the command, which wins over the file. Do not print `.env.local` or any key.
- Stop only what you started.

## 1. The mocked specs first

`npm run test:e2e` runs `e2e/korea-screen.spec.ts`, `e2e/korea-tour.spec.ts` and `e2e/korea-stats.spec.ts` with every call mocked. It covers lists, filters, layout, themes and source failures. It cannot prove that a real video plays.

## 2. A private server in a real browser

```bash
# Node.js 24 (.nvmrc), in your own worktree
npm run build:personal
ITS_API_KEY= UTIC_API_KEY= WM_PERSONAL_PORT=3300 npm run start:personal &
```

Its store is the worktree's own `.personal/store/`. Look at the 사고·재난 tab in both themes at 1440x900. Without keys it shows missing-key states and calls no agency; that is expected. Take screenshots and look at them. Do not open the 지역 통계 or 구경 tab here: they make real calls (행정안전부, Open-Meteo) without any key. Their behaviour is covered by the mocked specs.

## 3. Real data and real video

Only when the owner asks, against a server the owner runs:

```bash
BASE=http://127.0.0.1:3000/ OUT=.claude/verify-evidence/<name>/ TAG=run1 DARK=1 \
node .agents/skills/verify-koreamonitor/check.mjs
```

It uses the installed Chrome, which can play the H.264 road video. It picks an incident with nearby cameras, waits for playback and checks: the video is playing and whole inside the window, the picked row is visible, no sideways scroll, no page errors, no failed requests. Open the screenshots it saves. One or two runs only.

Say in the report what was not run live.
