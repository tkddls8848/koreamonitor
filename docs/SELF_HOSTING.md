# 개인용 KoreaMonitor 실행

화면 없이 기존 API와 수집기를 계속 운영하거나 보존본을 읽으려면 [독립 데이터 서비스](../scripts/data-service/README.md)를 참고하세요.

이 저장소(`tkddls8848/koreamonitor`)는 소유자 한 사람이 자기 컴퓨터에서 쓰는 개인용 KoreaMonitor입니다. 화면 하나와, 화면 없이 남아 있는 세계 데이터 API(RPC, 수집기, 건강 검사)가 함께 있습니다.
구성은 네 가지입니다.

| 구성 요소 | 명령 | 역할 |
|---|---|---|
| 개인 서버 | `npm run start:personal` | 루프백에서 KoreaMonitor 화면과 로컬 API를 제공합니다 |
| 내장 저장소 | 개인 서버 안에서 실행 | 수집 데이터와 갱신 시각을 메모리에 두고 `.personal/store.ndjson`에 기록합니다 |
| 수집기 | `npm run collect:personal` | 외부 데이터 소스에서 데이터를 받아 내장 저장소에 씁니다 |

Docker, nginx, Redis, Vercel, Railway, 계정 서비스는 필요 없습니다.
외부 데이터 제공자에 대한 네트워크 요청과 각 제공자의 API 키만 필요합니다.

## 준비

1. Node.js 24(`.nvmrc`)를 설치하고 `npm ci`를 실행합니다.
2. `.env.example`을 참고해 `.env.local`을 만듭니다. 이 파일은 커밋하지 않습니다.

외부 서비스에는 `personal-data-client/1.0`이라는 중립 이름만 보냅니다. SEC EDGAR, HDX HAPI, Wikimedia처럼 연락처를 요구하는 곳에 연락처를 보내려면 `.env.local`의 `DATA_CONTACT_EMAIL`에 적습니다(선택). 비워 두면 보내지 않으며 SEC는 요청을 거절할 수 있습니다.

필수 설정:

```sh
WM_PERSONAL_STORE=embedded
UPSTASH_REDIS_REST_URL=http://127.0.0.1:8079
UPSTASH_REDIS_REST_TOKEN=<16자 이상의 임의 토큰>
OPENROUTER_API_KEY=<AI 요약, 브리프, 시나리오, 여행 위험 평가, 채팅 분석가>
```

선택 설정:

- `EARTHDATA_TOKEN`: 산업 활동(NO₂) 수집에 사용합니다. [NASA Earthdata Login](https://urs.earthdata.nasa.gov)에서 가입하고 **Generate Token**을 선택합니다. **Applications > Authorized Apps**에서 **NASA GESDISC DATA ARCHIVE**를 승인합니다. 토큰이 없으면 NO₂ 수집을 건너뜁니다.
- 데이터 소스별 키(예: `FRED_API_KEY`, `ACLED_*`, `NASA_FIRMS_API_KEY`): 키가 없는 수집기는 실패로 표시되고 나머지는 계속 진행합니다. 화면은 그 출처를 받지 못했다고 표시합니다.
- `WM_PERSONAL_HOST`(기본 `127.0.0.1`)는 `127.0.0.1`, `localhost`, `::1`만 허용합니다. `WM_PERSONAL_PORT`의 기본값은 `3000`입니다.
- `WM_INTEL_HISTORY_DB`: 이력 SQLite 파일 위치. 기본값은 `.personal/intel-history.sqlite`입니다.
- `WM_PERSONAL_DIST_DIR`: 서버가 화면을 읽는 폴더(저장소 기준). 기본값은 `dist`입니다. 다른 폴더에 빌드해 확인할 때 씁니다(`vite build --outDir <폴더>`).
- 화면은 KoreaMonitor(`korea.html`) 하나이며 `/`와 `/dashboard`가 그것을 엽니다. 빌드가 만드는 페이지도 이것 하나이고, `korea.html` 외의 `.html` 요청은 404입니다.

## OpenRouter 무료 모델

- 개인 설정은 명시적인 `:free` 모델을 사용합니다. 유료 모델, 웹 검색, 플러그인은 요청 전송 전에 차단합니다. 무료 서비스만 쓰려면 다른 외부 LLM 키는 설정하지 않습니다.
- 서버와 수집기는 `.personal/openrouter-quota.sqlite`에서 최근 1분당 20회, 최근 24시간당 950회 한도를 공유합니다. 뉴스 사건 추출은 5분마다 실행하며, 1회에 최대 12건의 모델 요청을 합니다. UTC 기준 2시간마다 50건씩 추가되며, 최근 24시간 동안 뉴스 사건 추출에 최대 600건을 사용합니다.

## 실행

```sh
npm run build:personal      # VITE 비밀 키 검사, API 핸들러 빌드, 화면 빌드
npm run start:personal      # 화면 + API + 내장 저장소 (http://127.0.0.1:3000/)
npm run collect:personal    # 수집기 1회 실행. 반복하려면: -- --watch 15
```

- 화면은 로그인 없이 열립니다. 기본적으로 서버는 수신 포트가 붙은 `127.0.0.1`, `localhost`, `[::1]` Host 헤더만 받습니다. API는 다른 출처의 브라우저 요청을 거부합니다.
- `collect:personal`은 모든 묶음과 개별 수집기를 돌립니다. 아직 신선한 수집기는 건너뛰고, 마지막 성공 시각은 `.personal/collect-state.json`에 남깁니다.
- Climate normals (1991?2020) checkpoint completed regions in `.personal/climate-zone-normals.json`. A restart resumes missing regions. A confirmed Open-Meteo daily quota error pauses normals collection for 24 hours. Partial checkpoints are separate from the published API dataset.
- 지역 통계는 기본 수집기가 아닙니다. 처음 한 번 `npm run collect:personal -- region-stats`로 저장소를 채웁니다. `.personal/region-stats/raw/`에 받아 둔 달은 다시 받지 않고, `node scripts/seed-region-stats.mjs --offline`은 그 파일만 씁니다. 그 뒤에는 화면이 통계를 읽을 때 서버가 새 달을 뒤에서 받습니다(실패하면 6시간 뒤 다시). 인구·세대·출생·사망·교통사고·범죄에는 키가 필요 없습니다.
- 지역 통계의 순이동, 합계출산율, 고용률, 아파트값 변동, 미분양, 미거주 주택, 의사 수는 KOSIS 공유서비스(https://kosis.kr/openapi/) 키를 `.env.local`의 `KOSIS_API_KEY`에 넣어야 받습니다. 처음 채우기는 같은 명령이며 요청은 12번 안팎입니다. 받은 행은 `.personal/region-stats/raw/kosis_*.json`에 두고(키는 남기지 않습니다), 새 시점이 나올 때가 되면 화면이 읽을 때 서버가 뒤에서 받습니다. 키가 없거나 거절되면 이 지표들만 영향을 받고 화면에 그렇게 적힙니다.
- `collect:personal`에 수집기 이름을 넘기면 신선도와 관계없이 그것만 실행합니다(`-- earthquakes bundle-climate`).
- Cross-Strait Activity는 `JAPAN_MOD_PROXY_URL` 또는 `PROXY_URL`이 없으면 건너뜁니다. Military Bases는 로컬 데이터 파일이나 Redis의 활성 버전이 없고 R2 계정 ID 또는 토큰도 없으면 건너뜁니다. PizzINT는 제공자가 정상 응답했지만 실시간 신호가 없으면 마지막 관측값을 유지하고 `SKIP`을 기록합니다.
- 서버를 다시 시작하면 내장 저장소가 만료되지 않은 키를 복원합니다.
- `--watch` 수집기는 전체 수집을 마친 뒤 6시간에 한 번 저장소 정리를 실행하고 한 줄로 결과를 남깁니다(`store purge: …`). 지운 기능의 잔여 키, 깨진 값, 자기 신선도 기준의 3배를 넘긴 등록 데이터만 지우며, 이력 보관 키와 수집기 상태는 건드리지 않습니다. `WM_STORE_PURGE=dry-run`은 보고만, `=off`는 끕니다. 수동 실행: `node scripts/personal-store-purge.mjs --dry-run --list`.
- 외부에서 접속하려면 접근을 제한하는 HTTPS 역방향 프록시를 사용합니다. 프록시가 원래 Host 헤더를 전달하도록 설정하고, `WM_PERSONAL_ALLOWED_HOSTS`에 해당 값을 쉼표로 구분한 정확한 `host[:port]` 목록으로 추가합니다(예: `monitor.example.net,monitor.example.net:8443`). 서버는 루프백에서만 수신하며, 허용한 호스트의 대시보드와 API는 애플리케이션 인증 없이 열립니다.

## 저장소

- 내장 저장소는 수집기와 API가 실제로 쓰는 명령만 구현합니다. Lua는 실행하지 않고, 수집 잠금용으로 고정된 스크립트만 같은 동작으로 대신 처리합니다. 그 밖의 `EVAL`은 거부합니다.
- 이력 SQLite의 기존 기록은 타임라인에서 계속 읽을 수 있습니다. 새 임베딩은 요청하지 않으며, 의미 검색은 호환되는 캐시 벡터가 있을 때 동작합니다. 다이제스트 중복 제거는 임베딩을 쓸 수 없을 때 Jaccard 유사도를 사용합니다.
- 내장 저장소 대신 별도 프로세스를 쓰려면 `npm run start:local-store`로 루프백 REST 어댑터를 띄울 수 있습니다. 개인 서버는 루프백 주소의 `UPSTASH_REDIS_REST_URL`만 받습니다.

## 공급망 시나리오를 파일에서 계산

```sh
npm run scenario:local -- --snapshot seeds.json --scenario hormuz-tanker-blockade --country KR --severity 50 --output result.json
```

`seeds.json`은 `seed-meta:supply_chain:chokepoint-exposure`와
`supply-chain:exposure:{ISO2}:{HS2}:v1` 키를 디코딩된 JSON 값에 매핑한 객체입니다.
SQLite에 저장된 노출 데이터를 쓸 때는 `--database personal.sqlite`를 지정합니다.
결과는 상대 노출도이며 실제 손실 금액이나 사건 발생 확률이 아닙니다.
이 명령은 화면과 관계없이 서버 쪽 계산만 합니다.

## 공개 배포를 다시 고려할 때

이 구성은 계정, 결제, 분석, 오류 보고가 없는 개인용입니다.
다른 사람에게 공개하려면 개인정보 처리방침을 먼저 작성해야 합니다.
필요한 공개 항목은 [docs/internal/public-launch-disclosures.md](internal/public-launch-disclosures.md)에 정리되어 있습니다.

AIS and OREF run inside the personal server. Set `AISSTREAM_API_KEY` for vessel traffic; OREF uses Tzeva Adom without an account key. No `WS_RELAY_URL`, relay secret, Telegram session or X credentials are needed. Scheduled sector, satellite, tech-event, corridor-risk, USNI and PizzINT producers run through `collect:personal`, not server restart loops. The local API does not fall back to any hosted service.
