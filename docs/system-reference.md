# 구조

```text
브라우저 (korea.html, src/korea/)
   |  GET /api/korea/v1/*   (같은 주소, 같은 포트)
   v
server/http.ts  -->  api/ (무엇을 물을 수 있나)  -->  server/sources/ (어떻게 답하나)  -->  바깥 기관
   |                                                      |
   +-- dist/ 정적 파일                                    +--> server/cache.ts, store.ts (.personal/store/)

브라우저가 직접 여는 곳: 지도 타일, 유튜브 재생기, CCTV 영상 서버
```

프로세스 하나가 화면, API, 저장소를 모두 맡습니다. Node.js 24가 `server/`, `api/`, `shared/`, `scripts/`의 TypeScript를 빌드 없이 직접 실행합니다. 그래서 상대 경로 import에 `.ts`를 적고, 타입만 가져올 때는 `import type`을 쓰며, 실행 코드가 필요한 TypeScript 문법(`enum` 등)은 쓰지 않습니다.

## 화면이 물을 수 있는 것 (`api/`)

계약은 `proto/koreamonitor/korea/v1/`의 `KoreaService` 하나입니다. 모두 `GET /api/korea/v1/<이름>`입니다. `api/routes.ts`가 생성된 경로표로 처리 함수에 넘깁니다.

| 이름 | 하는 일 | 처리 함수 |
|---|---|---|
| `list-korea-incidents` | 사건 목록과 출처별 상태 | `api/incidents.ts` |
| `list-nearby-road-cameras` | 지점 근처 카메라 | `api/cameras.ts` |
| `list-road-cameras` | 모든 카메라 | `api/cameras.ts` |
| `get-road-camera-stream` | 카메라 하나의 영상 주소 | `api/cameras.ts` |
| `get-place-weather` | 날씨, 해 뜸·해 짐 | `api/weather.ts` |
| `list-region-indicators` | 통계 지표 설명 | `api/region-stats.ts` |
| `get-region-stats` | 지표 하나의 모든 지역 값 | `api/region-stats.ts` |
| `get-region-profile` | 지역 하나의 모든 지표(화면은 부르지 않음) | `api/region-stats.ts` |

## 답하는 방법 (`server/`)

| 파일 | 역할 |
|---|---|
| `main.ts` | 시작점. 환경 변수, 저장소, HTTP, 카메라 목록 갱신 |
| `http.ts` | 루프백 웹 서버 |
| `env.ts` | `.env.local`을 읽는 유일한 곳 |
| `store.ts` | 키마다 JSON 파일 하나. 만료 시간(TTL), 통째 교체, 잠금용 `setIfAbsent` |
| `cache.ts` | `cached(key, ttl, run)`: 같은 키의 동시 요청은 한 번만 실행하고 결과를 저장 |
| `sources/` | 기관마다 요청, 해석, 간격 조절 |

`shared/`에는 화면과 서버가 함께 쓰는 순수 규칙이 있습니다(`korea-incidents.ts`, `korea-provinces.ts`, `korea-regions.ts`, `korea-region-stats.ts`, `korea-region-kosis.ts`, `road-cctv.ts`).

## 저장소와 캐시 규칙

| 키 | 내용 |
|---|---|
| `road:cctv:v1` | 카메라 목록(7일) |
| `korea:stats:v1`, `korea:stats:kosis:v1` | 통계. 만료 없음 |
| `korea:last:*` | 출처별 마지막 정상 자료(35일) |
| `korea:hold:*` | 한도 초과나 승인 대기로 쉬는 시각과 이유 |
| 그 밖 | 짧게 사는 캐시 |

- 요청마다 달라지는 값(좌표, 지표, 카메라 id)은 캐시 키에 넣습니다.
- 실패도 정해 준 시간만큼만 저장합니다.
- 저장하는 모양을 바꾸면 키 이름의 버전(`v1`)을 올립니다.
- 수집 명령과 서버가 같은 폴더를 함께 씁니다.

## 출처 규칙

- **간격**: 화면 요청이 있을 때만 받습니다. 간격은 [screen.md](screen.md)의 표에 있습니다. UTIC은 분당 1회를 넘지 않습니다.
- **마지막 정상 자료**: 출처가 실패하거나 느리면 정해진 시간 안의 이전 응답을 `stale` 상태로 씁니다. 출처 상태는 `ok`, `empty`, `stale`, `failed`, `key_missing`입니다.
- **ITS 정지**: 월 한도 초과(HTTP 401, `resultCode` 4001)면 6시간, 키 승인 대기(4005)면 1시간 동안 묻지 않습니다. 이유와 시각을 파일에 저장해 다시 시작해도 유지합니다. 카메라 목록은 이전 ITS 카메라를 그대로 둡니다.
- **부분 결과**: 한 쪽이 실패하면 그 쪽의 이전 자료를 유지합니다. 검증에 실패한 통계는 저장하지 않습니다.
- **비밀**: 주소에 키가 실리는 기관이 있으므로 요청 URL과 응답 본문을 로그에 남기지 않습니다. 영상 주소에 키나 계정이 들어 있으면 거절합니다.
- 서버가 바깥에 보내는 요청에는 `User-Agent`와 시간 제한을 둡니다.

## 보안 경계

- 루프백 주소에서만 듣습니다.
- `Host` 헤더가 루프백 이름이나 `WM_PERSONAL_ALLOWED_HOSTS`가 아니면 403입니다.
- `/api`는 다른 사이트에서 온 요청(`Sec-Fetch-Site` 교차 사이트, 다른 `Origin`)을 403으로 막습니다.
- 정적 파일은 `dist/` 안만 줍니다. 경로 벗어나기와 점으로 시작하는 이름은 거절하고, `GET`과 `HEAD`만 받습니다.
- 응답에 `Cache-Control: private, no-store`와 `nosniff`를 붙입니다.
- 계정과 로그인은 없습니다. 그래서 서버를 루프백 밖에 열지 않습니다.
- 기관과 게시글의 글은 믿지 않는 입력입니다. 화면은 마크업으로 넣지 않습니다.
- 화면은 `server/`, `api/`, `scripts/`를 import하지 않고, 서버는 `src/`에서 `src/generated/`만 씁니다. `shared/`는 아무것에도 기대지 않습니다(`scripts/lint-boundaries.mjs`).

## 시험

| 위치 | 명령 | 내용 |
|---|---|---|
| `tests/*.test.mjs`, `*.test.mts` | `npm test` | `shared/`, `api/`, `server/`, `scripts/`의 node 시험 |
| `tests/dom/` | `npm run test:dom` | `src/korea/`의 DOM 시험 |
| `e2e/korea-*.spec.ts` | `npm run test:e2e` | 화면 전체. 모든 호출이 가짜 |

시험은 ITS, UTIC, 기상청, 에어코리아, KOSIS, 행정안전부, Open-Meteo를 실제로 부르지 않습니다.

## CI

`main`에 push하면 GitHub Actions가 실행합니다.

| 파일 | 하는 일 |
|---|---|
| `.github/workflows/test.yml` | node 시험(`unit`), 빌드(`build`), DOM 시험(`dom-tests`), 화면 시험(`e2e`) |
| `.github/workflows/typecheck.yml` | 타입 검사 |
| `.github/workflows/lint-code.yml` | `npm run lint`: 코드 규칙, import 경계, 안전한 HTML, 바깥 요청의 시간 제한, 숨은 문자, `VITE_` 이름의 키 |
| `.github/workflows/proto-check.yml` | `make generate` 결과가 커밋된 코드와 같은지 |

## 폴더

| 폴더 | 내용 |
|---|---|
| `korea.html`, `src/korea/` | 화면 |
| `src/generated/` | 생성 코드. 손으로 고치지 않음 |
| `src/` 그 밖 | 화면이 가져다 쓰는 몇 가지 브라우저 모듈 |
| `shared/` | 화면과 서버의 공통 규칙 |
| `proto/` | API 계약 |
| `api/`, `server/` | 위 설명 |
| `scripts/` | 사람이나 CI가 실행하는 명령과 검사 |
| `tests/`, `e2e/` | 시험 |
| `public/` | 경계 파일, 글꼴 |
