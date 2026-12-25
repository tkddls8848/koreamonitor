# 고치는 방법

## 변경 하나 끝내기

1. `git status --short --branch`로 상태를 보고 남의 작업을 지키며 시작합니다.
2. 화면, 서버, 저장소, 바깥 기관까지 필요한 경로를 따라갑니다. 먼저 사용자가 보게 될 결과 하나를 정합니다.
3. 고치고 [바뀐 경로에 맞게 확인](#확인)합니다.
4. `main`에 커밋합니다.
5. `git fetch origin` 후 `origin/main`과 맞추고 `origin`에 push합니다.
6. push한 커밋의 CI를 봅니다. 실패하면 첫 오류를 읽고 다음 커밋으로 고친 뒤 새 head를 확인합니다.

pull request와 배포용 브랜치는 만들지 않습니다. `origin`(`tkddls8848/koreamonitor`)에만 올립니다. "로컬에서 확인", "push함", "CI 통과", "실행 중인 서버에서 봄"은 서로 다른 말입니다.

## RPC 추가

RPC는 화면이 서버에 묻는 방법 하나입니다. 계약은 `proto/koreamonitor/korea/v1/`에 있습니다.

1. 요청과 응답 메시지를 추가하고 `KoreaService`에 선언합니다.

```proto
message GetThingRequest {
  string id = 1 [(sebuf.http.query) = { name: "id" }];
}
message GetThingResponse {
  bool available = 1;
}

// KoreaService 안
rpc GetThing(GetThingRequest) returns (GetThingResponse) {
  option (sebuf.http.config) = { path: "/get-thing", method: HTTP_METHOD_GET };
}
```

2. 코드를 생성합니다.
3. `api/`에 얇은 처리 함수를 두고 실제 일은 `server/`에 둡니다.
4. 화면은 `src/korea/api.ts`를 통해 생성된 클라이언트로 부릅니다.
5. 처리 함수 시험을 `tests/`에 추가합니다.

빠진 숫자 쿼리 값은 `0`으로 들어옵니다. 값의 범위는 서버에서 검사합니다.

## 출처 추가

- 공공 자료이거나 이용이 허락된 자료만 씁니다. 먼저 이용 조건과 호출 한도를 읽고 [source-terms.md](source-terms.md)에 적습니다. 화면에 표기를 요구하면 화면에 넣습니다.
- `server/sources/`에 가져오는 코드를 두고 `cached()`로 감싸 간격을 정합니다. 화면이 요청할 때만 받습니다.
- 실패, 키 없음, 0건을 구분해서 돌려줍니다. 마지막 정상 자료를 어떻게 쓸지 정합니다.
- 키는 `server/env.ts`를 거쳐 읽고 `.env.example`에 이름만 추가합니다. 키와 URL을 로그에 남기지 않습니다.
- 사건 자료라면 `shared/korea-incidents.ts`의 모양으로 바꿉니다.
- 시험은 가짜 응답으로만 합니다.

## 코드 생성

`src/generated/`는 손으로 고치지 않고 proto에서 만듭니다. Go, `buf`, sebuf 플러그인(`Makefile`의 `SEBUF_VERSION`)이 필요합니다.

```bash
make install-buf install-plugins
make generate
```

`make`가 없으면 플러그인 경로를 PATH에 두고 `proto/`에서 `buf generate`를 실행합니다. 생성된 차이가 proto 변경과 맞는지 확인합니다. CI의 `proto-check.yml`이 다시 만들어 비교합니다.

## 확인

| 고친 곳 | 확인 |
|---|---|
| `src/`, `korea.html` | `npm run test:e2e`, `npm run test:dom`, `npm run typecheck`, `npm run lint:boundaries`, 필요하면 실제 브라우저 |
| `api/`, `server/`, `shared/` | 해당 시험, `npm run test:data`, `npm run typecheck:api` |
| `proto/` | `make generate` 후 차이 확인, 타입 검사 |
| `scripts/` | 해당 시험, `npm run test:data` |
| 문서 | 링크와 명령이 실제와 맞는지, `git diff --check` |
| 모두 | `npm run lint` |

가장 작은 확인부터 하고 무거운 검사는 차례로 실행합니다. 실패는 그대로 보고합니다.

## 개발 서버

`npm run dev`는 Vite 개발 서버(`http://127.0.0.1:5173/`)를 띄우고 `/api`를 개인 서버로 넘깁니다. 확인용 서버를 따로 띄울 때는 [verify-koreamonitor](../.agents/skills/verify-koreamonitor/SKILL.md)를 따릅니다. 실제 ITS와 UTIC 키를 가진 시험용 서버는 띄우지 않습니다.
