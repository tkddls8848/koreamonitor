# 다시 겪을 수 있는 문제

항목은 증상, 원인, 할 일, 막는 곳 순서입니다.

## 화면과 영상

### 화면에 `실시간`이라는데 멈춰 있음
증상: 끊긴 방송이나 녹화본이 실시간으로 보입니다. 원인: 재생 목록이나 영상 정보만으로는 실제 재생을 알 수 없습니다. 할 일: 재생기가 재생을 확인한 뒤에만 `실시간`이라 적습니다. 막는 곳: `src/services/live-video/session.ts`, `tests/dom/live-video-hls.test.mts`.

### 시험에서는 영상이 되는데 실제 브라우저에서 안 됨
증상: hls.js가 CORS 오류를 냅니다. 원인: CORS(다른 주소의 응답을 읽도록 서버가 허락하는 규칙)는 redirect 중간 단계에도 적용되며, Node의 `fetch`에는 이 규칙이 없습니다. 할 일: 주소는 실제 Chrome에서 확인합니다. 막는 곳: `.agents/skills/verify-koreamonitor`.

### 헤드리스 Chromium에서 도로 영상이 안 나옴
증상: Playwright 번들 Chromium에서만 재생 실패. 원인: 도로 영상의 H.264 코덱이 없습니다. 할 일: 설치된 Chrome(`channel: 'chrome'`)으로 확인합니다. 막는 곳: `.agents/skills/verify-koreamonitor/check.mjs`.

### 유튜브 장소가 어느 날 꺼짐
증상: 고정해 둔 영상이 `꺼져 있음`. 원인: 방송이 새로 시작되면 영상 id가 바뀝니다. 할 일: 공식 채널에서 새 id를 확인해 `src/korea/tour-places.ts`를 고칩니다. 막는 곳: 화면의 `꺼져 있음` 처리(`tests/dom/korea-tour.test.mts`).

### 지도가 빈 화면
증상: 빌드 후 MapLibre 지도가 그려지지 않습니다. 원인: 지도 worker 파일을 Vite가 따로 묶어야 합니다. 할 일: `?worker&url`로 가져와 `setWorkerUrl`을 부릅니다. 막는 곳: `src/korea/map.ts`, `tour-map.ts`, `e2e/korea-screen.spec.ts`.

## HTTP와 캐시

### 시간 초과가 서버 오류로 분류됨
증상: 시간 초과인데 다른 실패로 보입니다. 원인: `AbortSignal.timeout`은 `AbortError`가 아니라 `TimeoutError`를 던집니다. 할 일: 두 이름을 모두 처리하고, 시험의 가짜 오류도 실제 모양으로 만듭니다. 막는 곳: `tests/korea-incident-sources.test.mts`.

### 빠진 좌표가 0,0으로 처리됨
증상: 엉뚱한 곳의 결과나 빈 결과. 원인: 빠진 숫자 값이 `0`으로 읽힙니다. 0,0은 실제 지점입니다. 할 일: 범위를 검사하고, 좌표 없는 자료는 버리거나 "위치 미상"으로 둡니다. 막는 곳: `shared/korea-incidents.ts`의 `isKoreaPoint`, `tests/korea-incidents.test.mts`.

### 기관이 200으로 오류를 답함
증상: 오류 본문이 정상 0건처럼 보입니다. 원인: HTTP 상태만 보고 성공으로 판단합니다. 할 일: 응답의 결과 코드와 모양을 검사해 아니면 실패로 처리합니다. 막는 곳: `shared/korea-incidents.ts`, `tests/korea-incidents.test.mts`.

### 실패가 "0건"으로 보임
증상: 받지 못했는데 사건이 없다고 나옵니다. 원인: 아래 단계가 오류를 삼키고 빈 배열을 돌려줍니다. 할 일: 출처 상태를 함께 돌려주고 화면 문장을 나눕니다. 막는 곳: `tests/korea-screen-model.test.mts`, `e2e/korea-screen.spec.ts`.

### 실패 한 번에 좋은 자료가 사라짐
증상: 부분 응답 뒤 목록이나 통계가 줄어듭니다. 원인: 덜 받은 결과를 이전 자료 위에 씁니다. 할 일: 실패한 쪽은 이전 자료를 유지하고 검증을 통과한 것만 저장합니다. 막는 곳: `tests/road-camera-list.test.mts`, `tests/korea-region-stats.test.mts`.

### 합계가 원자료와 다름
증상: 시도 값과 시군구 합이 어긋납니다. 원인: 자르기, 거르기, 더하기 과정이 총계를 바꿉니다. 할 일: 저장 전에 합계를 대조합니다. 막는 곳: `shared/korea-region-stats.ts`, `tests/korea-region-stats.test.mts`.

### 고친 저장 모양이 옛 파일 때문에 깨짐
증상: 새 코드가 옛 값을 읽다 오류를 냅니다. 원인: 저장 파일은 재시작 뒤에도 남습니다. 할 일: 모양을 바꾸면 키의 `v1`을 올립니다. 막는 곳: `server/store.ts`를 쓰는 키 이름.

## 바깥 API

### UTIC이 IP를 막음
증상: UTIC이 계속 실패합니다. 원인: 짧은 시간의 반복 호출이나 서버 오류 반복. 할 일: 요청을 줄 세우고 자동 재시도를 하지 않습니다. 확인용 서버에 실제 키를 넣지 않습니다. 막는 곳: `server/sources/`의 카메라 파일, `tests/road-camera-stream.test.mts`.

### ITS가 401을 답함
증상: HTTP 401인데 키는 맞습니다. 원인: 월 한도 초과(`resultCode` 4001)나 승인 대기(4005)도 잘못된 키와 같은 401로 옵니다. 할 일: 본문의 `resultCode`로 구분하고, 정지 시각을 파일에 남겨 재시작해도 다시 묻지 않게 합니다. 시험과 확인에서 실제로 부르지 않습니다. 막는 곳: `tests/korea-incident-sources.test.mts`.

## 시험과 CI

### 시험이 실제 키를 씀
증상: 시험이 기관을 실제로 부릅니다. 원인: `.env.local`을 막아도 셸에 이미 있는 환경 변수는 남습니다. 할 일: 가짜 `fetch`를 주입하고 키를 시험에서 직접 정합니다. 막는 곳: `tests/`의 주입 방식.

### 어느 날부터 시험이 실패함
증상: 코드를 안 고쳤는데 CI가 빨간색. 원인: 고정한 날짜의 자료를 현재 시각과 비교합니다. 할 일: 시험에서 현재 시각도 고정합니다. 막는 곳: `tests/korea-incidents.test.mts`의 `now` 주입.

### 검사가 대상을 잃고도 통과함
증상: 파일을 옮긴 뒤에도 초록색입니다. 원인: 목록이나 `grep`이 더는 아무것도 찾지 못합니다. 할 일: 대상이 0개면 실패하게 하고, 검색 범위가 모든 파일 종류를 덮는지 봅니다. 막는 곳: `tests/korea-screen-imports.test.mjs`.

### 시험 파일이 끝나지 않음
증상: 어느 시험인지 모른 채 시간 초과. 원인: 시간 제한 없는 자식 프로세스 동기 실행은 `node:test`의 제한도 막습니다. 할 일: `spawnSync`에 `timeout`을 줍니다. 막는 곳: 없음. 시험을 쓸 때 확인합니다.

## Windows

### worktree를 지웠더니 `node_modules`가 사라짐
증상: 본체의 패키지가 없어집니다. 원인: junction(폴더 바로가기)을 따라 삭제됩니다. 할 일: worktree마다 `npm ci`를 하고 연결하지 않습니다.

### 모든 줄이 바뀐 것으로 보임
증상: 작은 수정이 파일 전체 차이가 됩니다. 원인: CRLF 줄바꿈. 할 일: LF로 저장합니다. 막는 곳: `.gitattributes`.

### Windows에서 통과한 것이 CI에서 실패함
증상: 경로 대소문자, 경로 구분자, 프로세스 실행 차이. 원인: CI는 Linux입니다. 할 일: 단정문이 Linux에서 무엇을 보는지 읽고, push 후 CI를 확인합니다. 막는 곳: `.github/workflows/test.yml`.
