# KoreaMonitor

지금 한국에서 일어나는 사고와 재난을 지도와 목록에 모아 보여 주고, 사건을 누르면 가까운 도로 CCTV로 현장을 확인하는 개인용 화면입니다. 저장소는 [tkddls8848/koreamonitor](https://github.com/tkddls8848/koreamonitor)입니다.

이 프로젝트는 [koala73/worldmonitor](https://github.com/koala73/worldmonitor)(World Monitor, AGPL-3.0-only)에서 갈라져 나왔습니다. 소유자 한 사람이 한 대의 컴퓨터에서 쓰는 개인용이며, 계정, 결제, 분석, 호스팅 배포가 없습니다. 옛 World Monitor 화면은 완전히 걷어냈고, 그 화면이 마지막으로 있던 커밋은 **`c982ec57e`** 입니다(`git show c982ec57e:src/App.ts` 처럼 읽거나 그 커밋에서 되살릴 수 있습니다).

## 화면

화면은 `korea.html` 하나이고 `사고·재난`과 `구경` 두 탭이 있습니다. `korea.html`과 `src/korea/`이며 `/`와 `/dashboard`가 그것을 엽니다. 설계는 [docs/superpowers/specs/2026-12-24-korea-monitor-design.md](docs/superpowers/specs/2026-12-24-korea-monitor-design.md)에 있습니다.

- 교통사고, 고장, 통제, 공사, 기상, 지진, 대기, 재난을 한 목록과 한 지도에 같은 조건으로 보여 줍니다. 한쪽에서 고르면 다른 쪽도 고릅니다.
- 사건을 고르면 지도가 그곳으로 가고, 5km 안의 가까운 도로 CCTV를 거리와 함께 최대 5대 보여 줍니다. 가장 가까운 카메라가 자동으로 재생됩니다. 거리로만 고른 카메라이며 사고 현장을 직접 비춘다는 뜻이 아닙니다.
- 출처가 하나 실패해도 나머지는 보입니다. 실패한 출처는 마지막 성공 시각과 함께 표시하고, 받지 못한 것과 0건을 구분합니다.
- `구경` 탭(`#tour`)은 직접 보고 고른 동네와 관광지를 지도에 표시하고, 고른 곳을 큰 영상(도로 CCTV, 유튜브 라이브)으로 보여 주며, 날씨와 해 뜨고 지는 시각(Open-Meteo)을 함께 적습니다. 설계는 [구경 모드 설계](docs/superpowers/specs/2026-12-25-tour-mode-design.md)에 있습니다.
- 한국어만 지원합니다. 휴대전화에서는 지도가 위, 목록이 아래입니다. 야간 테마가 있습니다.

데이터는 같은 저장소의 서버가 줍니다. 국토부 ITS, 경찰청 UTIC, 기상청, 에어코리아에서 화면이 요청할 때 받아 공유 캐시에 둡니다. 키는 서버에만 있고 화면에는 나오지 않습니다.

## 구성

| 구성 | 위치 | 역할 |
|---|---|---|
| 화면 | `korea.html`, `src/korea/` | MapLibre 지도, 사건 목록과 내용, CCTV 재생 |
| 개인 서버 | `scripts/personal-server.mjs` | 루프백에서 빌드한 화면(`dist/`)과 로컬 API를 제공 |
| API | `api/`, `server/`, `proto/`, `src/generated/` | 생성된 RPC 핸들러와 클라이언트. 한국 사건, 도로 CCTV, 그리고 아래 "세계 데이터 서버" |
| 내장 저장소 | `scripts/local/embedded-store.mjs` | Redis REST 호환 저장소(`.personal/store.ndjson`) |
| 수집기 | `scripts/personal-collect.mjs`, `scripts/seed-*.mjs` | 외부 데이터를 받아 저장소에 씀 |

세계 데이터 서버(옛 World Monitor가 쓰던 RPC, 수집기, 건강 검사)는 아직 그대로 있지만 지금은 이를 보여 주는 화면이 없습니다. 지울지는 소유자가 정합니다.

## 실행

Node.js 24(`.nvmrc`)가 필요합니다. 자세한 설명은 [docs/SELF_HOSTING.md](docs/SELF_HOSTING.md)에 있습니다.

```bash
npm ci
npm run build:personal      # VITE 비밀 키 검사, API 핸들러 빌드, 화면 빌드(dist/)
npm run start:personal      # 화면 + API + 내장 저장소: http://127.0.0.1:3000/
npm run collect:personal    # 수집기 1회 실행. 반복하려면 `-- --watch 15`
```

키는 `.env.local`에 둡니다(커밋하지 않습니다). `.env.example`에 로컬 실행 설정과 자주 쓰는 선택 키가 있습니다. KoreaMonitor에 필요한 키는 국토부 ITS(`ITS_API_KEY`), 경찰청 UTIC(`UTIC_API_KEY`), 기상청과 에어코리아가 함께 쓰는 공공데이터포털 키(`DATA_GO_KR_SERVICE_KEY`)이고, 긴급재난문자는 `SAFETYDATA_API_KEY`를 받은 뒤에 켭니다. UTIC은 키에 등록한 IP에서만 동작하며 자주 부르면 IP를 막습니다.

## 개발

```bash
npm run dev                 # Vite 개발 서버 http://127.0.0.1:5173/ (/api는 개인 서버 3000으로 프록시)
npm run typecheck           # 화면 TypeScript
npm run typecheck:api       # API TypeScript
npm run lint                # Biome와 안전 HTML 검사
npm run lint:boundaries     # import 경계 규칙
npm run test:data           # node:test 단위 시험 (tests/)
npm run test:dom            # DOM 시험 (tests/dom/, vitest + happy-dom)
npm run test:api            # api/ 핸들러와 개인 제공자 시험
npm run test:e2e            # KoreaMonitor 화면 Playwright 시험(모든 호출을 흉내 냄)
```

[docs/CONTRIBUTING.md](docs/CONTRIBUTING.md)와 [docs/system-reference.md](docs/system-reference.md)를 보세요.

## 기술

| 분류 | 기술 |
|---|---|
| 화면 | TypeScript, Vite, MapLibre GL, hls.js |
| 서버 | Node.js 24 개인 서버가 `api/` 핸들러를 로컬에서 실행 |
| 저장소 | 내장 Redis 호환 저장소, 이력은 `node:sqlite` |
| API 계약 | Protocol Buffers와 sebuf HTTP 주석 |

## 데이터 출처

수집기와 서버는 공개 피드와 API에서 데이터를 받습니다. 출처별 이용 조건과 요구하는 표기는 [docs/source-terms.md](docs/source-terms.md)에 있습니다. 지도 배경은 OpenFreeMap과 OpenStreetMap 자료이며 화면에 출처가 표시됩니다.

## Flight Data

Flight data provided graciously by [Wingbits](https://wingbits.com?utm_source=worldmonitor&utm_medium=referral&utm_campaign=worldmonitor), the most advanced ADS-B flight data solution.

## License

**AGPL-3.0-only** for the source code. Commercial use is permitted under the AGPL when you comply with its copyleft and source-availability terms.

| Use Case | Allowed? |
|----------|----------|
| Personal / research / educational | Yes, under AGPL-3.0-only |
| Self-hosted instance | Yes, under AGPL-3.0-only |
| Fork and modify | Yes, share source under AGPL-3.0-only when required |
| Commercial use / SaaS | Yes, under AGPL-3.0-only when you comply with AGPL obligations |
| Private-source proprietary use or official branding rights | Separate commercial or trademark permission needed |

See [LICENSE](LICENSE) for the full code license. Commercial licensing is available as an alternative option for teams that need non-AGPL terms.

Copyright (C) 2026 Elie Habib. All rights reserved.

The World Monitor name and wordmark identify the official site at [www.worldmonitor.app](https://www.worldmonitor.app). This project is not that site, and the upstream MCP server, public API, desktop app and SDKs belong to the official service.

## Author

**Elie Habib** ([GitHub](https://github.com/koala73)) wrote World Monitor, from which this code derives and whose licence still applies. KoreaMonitor is maintained by its owner for personal use.
