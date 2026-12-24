# 독립 데이터 서비스

기존 API와 수집기, 저장소는 한 묶음으로 보존한다. KoreaMonitor의 화면, 통계 DB, 공표 일정과 독립적으로 운영한다. 국내 앱의 시작·종료·초기화가 이 서비스의 수집을 시작하거나 중단하지 않는다.

## 실행 경계

Node 24와 저장소 루트의 의존성이 필요하다. 기존 개인 서버와 수집기가 실행 중이면 그대로 둔다. 같은 저장 파일을 여는 서버와 수집 루프는 각각 하나만 실행한다.

- 새 설치에서 npm ci 후 `npm run build:data-service`로 API만 빌드한다. Vite와 dist/korea.html이 필요 없다.
- 화면이 필요 없는 환경은 `npm run start:data-service`로 실행한다. 기존 start:personal을 대체하는 실행 방식이다. 같은 로컬 포트·저장소·제공자·워커를 사용한다. 외부 Host 허용 목록을 적용하지 않는다. 대시보드와 정적 파일은 404다.
- 다른 터미널에서 `npm run collect:data-service -- --watch 15`로 기존 스케줄러를 실행한다. 이미 collect:personal --watch 프로세스가 있으면 추가 실행하지 않는다. 15는 일반 묶음 대기 시간이며 고빈도 묶음은 자체 주기를 따른다.
- 다른 프로젝트에서는 백엔드에서 루프백 API의 필요한 경로만 호출한다. 예를 들어 GET /api/health와 GET /api/world-overview/v1/get-alerts를 사용할 수 있다. 기존 API에는 쓰기 작업도 있다. 외부 노출과 브라우저 교차 출처 접근을 허용하지 않는다.
- 설정과 원천별 키는 [개인 서버 안내](../../docs/SELF_HOSTING.md)를 따른다. 새 서비스 포트와 저장 경로는 별도로 지정한다. 비밀값을 카탈로그나 내보내기 파일에 복사하지 않는다.

## 무엇이 있는지

[API·데이터 목록](../../docs/api-catalog.md)에 데이터셋, 로컬 API 경로, 수집기와 간격, 제공처 호스트, 키 이름, 이용 조건이 주제별로 있다. 코드에서 만드는 파일이라 손으로 고치지 않는다. API, 수집기, [출처 조건 문서](../../docs/source-terms.md)를 바꾼 뒤 `npm run generate`를 실행해 함께 커밋한다. `npm run generate:check`와 CI가 어긋남을 잡는다. 조사만 하고 연결하지 않은 한국 원천 절만 `korea-unconnected.md`에서 손으로 고친다.

## 백업

Node 24에서 실행한다.

```sh
npm run backup:data-service
```

`.personal/data-service/backups/<UTC 시각>/`에 저장 파일, 이력·한도 SQLite, 수집 상태, catalog.json, read.mjs, 관련 문서를 복사하고 manifest.json(크기와 sha256)을 쓴다. 이어서 해시를 다시 확인하고, store.ndjson의 모든 줄을 해석하고, 새 폴더의 read.mjs로 데이터셋 몇 개를 읽는다. 성공하면 폴더 경로, 크기, 줄 수, 읽을 수 있는 데이터셋 수를 출력한다. 실패하면 새 폴더를 남기지 않는다.

서버와 수집기는 끄지 않는다. 서버는 저장 파일을 임시 파일에 쓴 뒤 바꿔치기한다. 복사가 끊기거나 마지막 줄이 잘리면 다시 복사한다. Windows에서는 복사하는 동안 서버의 저장이 한 번 실패해 서버 로그에 남을 수 있고 다음 저장 주기(15초)에 다시 저장한다. 저장 파일 위치를 바꾼 설치는 `WM_PERSONAL_STORE_FILE`을 따른다. 오래된 백업은 지우지 않으므로 용량은 직접 관리한다.

## 카탈로그와 오프라인 사용

`npm run --silent catalog:data-service`는 표준 출력으로 JSON을 낸다. Node에서 buildCatalog()를 가져와도 된다. rpc는 생성된 계약과 핸들러가 참조하는 호스트·키 이름, routeTemplates는 개별 핸들러 후보 경로, collectors는 기본 수집기와 진입 파일 및 실행 단위(jobs), datasets는 논리 이름과 저장 키 및 API 경로(apiPaths)·수집 작업(writers), providers는 [출처 조건 문서](../../docs/source-terms.md)의 검토 표에 있는 호스트, decidedHosts와 unconfirmedHosts는 그 문서의 다른 두 목록, onDemandSources는 화면 요청 때 조회하는 한국 원천이다. 연결은 코드를 실행하지 않고 읽은 것이라 비어 있으면 알 수 없다는 뜻이다. 카탈로그를 만들려면 개발 의존성(typescript)이 필요하다. 목록은 현재 실시간 가용성이나 재배포 권한을 보장하지 않는다. 구형 public/openapi.json은 과거 명세로만 보존한다.

보존본을 읽을 때는 catalog.json, store.ndjson, read.mjs 세 파일만 있으면 된다. 읽을 이름은 catalog.json의 datasets[].name이다. 백업 폴더에서 Node 24로 다음 명령을 실행한다.

```sh
node read.mjs catalog.json store.ndjson earthquakes alerts
```

결과는 한 줄에 하나의 JSON이다. name, key, type, value, expiresAt을 포함한다. value는 원래 저장 형식으로 유지한다. 문자열 JSON 및 gz64 자료는 동봉한 _seed-payload-codec.mjs의 parseStoredSeedJson으로 해석할 수 있다. 만료된 값도 그 당시 기록으로 읽되 최신값으로 취급하지 않는다. 등록된 고정 키만 선택할 수 있다. 누락 시 종료 코드는 0이 아니므로 전체 성공을 확인한 뒤 결과를 사용한다.

원본 저장 파일은 개인 상태를 포함할 수 있다. 보존본은 Git에서 제외한 .personal/data-service/backups 아래에만 두고 외부에 공유하지 않는다. 외부 제공 전 원천별 조건과 개인 정보를 검토한다. 운영 저장소에는 기존 만료·정리 정책이 계속 적용된다. 시점 백업은 향후 모든 응답의 영구 이력을 의미하지 않는다.
