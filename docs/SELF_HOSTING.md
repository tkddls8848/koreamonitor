# 실행

한 대의 컴퓨터에서 한 사람이 씁니다. 서버는 프로세스 하나, 포트 하나입니다.

## 준비

1. Node.js 24를 설치합니다(`.nvmrc`).
2. `npm ci`를 실행합니다.
3. `.env.example`을 `.env.local`로 복사하고 키를 넣습니다. `.env.local`은 커밋하지 않습니다.

## 빌드, 시작, 멈춤

```bash
npm run build:personal   # 비밀 키 검사 후 화면을 dist/에 빌드
npm run start:personal   # http://127.0.0.1:3000/
```

멈추려면 그 터미널에서 Ctrl+C를 누릅니다. 수정한 뒤에는 아래처럼 합니다.

| 고친 것 | 할 일 |
|---|---|
| `korea.html`, `src/` | `npm run build:personal` 후 브라우저 새로고침 |
| `server/`, `api/`, `shared/`, `.env.local` | 서버를 다시 시작(`shared/`는 화면도 다시 빌드) |

## 설정과 키

| 이름 | 용도 | 발급처 | 없으면 |
|---|---|---|---|
| `WM_PERSONAL_HOST` | 듣는 주소. 루프백만(기본 `127.0.0.1`) | 해당 없음 | 기본값 |
| `WM_PERSONAL_PORT` | 포트(기본 3000) | 해당 없음 | 기본값 |
| `WM_PERSONAL_ALLOWED_HOSTS` | 추가로 허용할 Host 이름 | 해당 없음 | 루프백 이름만 허용 |
| `ITS_API_KEY` | 돌발상황, 고속도로·국도 CCTV | openapi.its.go.kr | 그 출처와 ITS 카메라가 빠짐 |
| `UTIC_API_KEY` | 돌발정보, 도심·하천 CCTV. 등록한 IP에서만 동작 | utic.go.kr | 그 출처와 UTIC 카메라가 빠짐 |
| `DATA_GO_KR_SERVICE_KEY` | 기상청 지진·특보, 에어코리아 | data.go.kr(서비스마다 활용 신청) | 세 출처가 빠짐 |
| `KOSIS_API_KEY` | KOSIS 지표. 유효 기간 2년 | kosis.kr/openapi | KOSIS 지표만 새로 못 받음 |
| `SAFETYDATA_API_KEY` | 긴급재난문자 자리 | safetydata.go.kr | 영향 없음(있어도 아직 받지 않음) |

행정안전부 통계, 교통사고·범죄 파일, Open-Meteo는 키가 필요 없습니다. 키는 서버에서만 읽습니다. `VITE_`로 시작하는 이름에 키를 넣으면 빌드 검사가 막습니다.

## 호출 수와 한도

화면을 열지 않으면 기관에 요청하지 않습니다. 카메라 목록만 서버가 켜져 있는 동안 하루 한 번 새로 받습니다.

| 대상 | 호출 수 | 한도 |
|---|---|---|
| ITS 돌발상황 | 화면이 열려 있을 때 5분에 한 번, 31일 내내면 최대 8,928회 | 키마다 월 한도. 수치는 로그인한 ITS 사이트의 키 화면에서 확인 |
| ITS 카메라 | 목록 하루 2회, ITS 카메라를 열 때마다 1회 | 같은 월 한도 |
| UTIC | 돌발정보는 화면이 열려 있을 때 분당 1회 이하, 목록 하루 1회, 카메라를 열 때 2회 | 한 주소에 초당 5회 이상이거나 10초에 서버 오류 3회면 IP 차단. 카메라 속성 대량 수집 금지 |
| 공공데이터포털 | 지진 하루 최대 1,440회, 특보 288회, 대기 144회(1월 1~2일은 전년도도 물어 2배) | 확인하지 못함 |
| KOSIS | 처음 채울 때 약 12회, 이후 새 시점이 나올 때만 | 분당 200회, 요청당 40,000셀, 0.7초 간격 |
| jumin.mois.go.kr | 달마다 몇 회. 한 번 실행에 최대 60회, 5초 간격 | 확인하지 못함. 첫 거절에서 멈춤 |
| Open-Meteo | 보여 주는 장소마다 10분에 한 번 | 비상업용, 하루 10,000회 미만 |

ITS 월 한도가 8,928보다 작으면 ITS 돌발상황 갱신 간격을 늘려야 합니다. 간격(분) = 44,640 / 한도입니다. 간격은 서버 코드의 상수입니다. 한도를 다 썼다는 답이 오면 서버는 6시간 동안 ITS에 묻지 않으며, 다시 시작해도 유지합니다.

## 수집 명령

```bash
npm run collect:personal -- road-cctv               # 카메라 목록을 지금 받기
npm run collect:personal -- region-stats            # 통계를 지금 채우기
npm run collect:personal -- region-stats --offline  # 받아 둔 원본만으로 다시 계산
```

서버가 필요할 때 스스로 받으므로 평소에는 실행하지 않아도 됩니다.

## 저장 폴더와 백업

| 폴더 | 내용 | 백업 |
|---|---|---|
| `.personal/store/` | 키마다 JSON 파일 하나. 카메라 목록, 통계, 마지막 정상 자료, 짧은 캐시 | 복사하면 됩니다 |
| `.personal/region-stats/raw/` | 받은 통계 원본. 있는 달은 다시 받지 않음 | 복사합니다. 공개 저장소에 올리지 않습니다 |
| `.env.local` | 키 | 따로 안전하게 보관합니다 |

둘 다 git에 올라가지 않습니다. 저장 폴더를 지우면 카메라 목록과 통계를 다시 받습니다.

## 해마다 손볼 파일

| 파일 | 손볼 것 |
|---|---|
| `shared/korea-region-stats.ts` | 연 자료의 기준 연도 `ANNUAL_YEAR`(지금 `2025`)와 지표 설명의 연도. 새 연도 파일은 "the file is now ..., not 2025" 오류로 거절됩니다 |
| `shared/korea-regions.ts`, `public/data/korea-*` | 행정구역이 바뀔 때 |
| `shared/korea-region-stats.ts`의 `REGION_BREAKS`, `shared/korea-region-kosis.ts` | 새 구역의 비교 규칙과 지역 이름 맞춤 |
| `src/korea/tour-places.ts` | 유튜브 영상이 새로 시작되어 id가 바뀐 곳 |

## 증상별 문제 해결

| 증상 | 확인할 것 |
|---|---|
| 화면이 안 열림 | 서버가 켜져 있는지, 포트가 맞는지. 포트가 사용 중이면 `WM_PERSONAL_PORT` |
| 403 | 접속한 주소의 Host 이름. 필요하면 `WM_PERSONAL_ALLOWED_HOSTS` |
| 고친 화면이 안 보임 | `npm run build:personal` |
| `서버 응답 없음` | 서버 터미널의 오류 |
| `출처 N곳 키 설정 전` | `.env.local`의 키 이름. 넣은 뒤 다시 시작 |
| UTIC만 계속 실패 | 공용 IP가 바뀌었는지, UTIC에 등록한 IP인지 |
| `이번 달 호출 한도` | ITS 사이트의 한도. 6시간 뒤 다시 묻습니다 |
| 카메라 목록이 없음 | 키를 확인하고 `collect:personal -- road-cctv` |
| 영상이 안 나옴 | `다시 시도`, 다른 카메라. HTTPS 영상이 없는 기관도 있습니다 |
| 유튜브 장소가 꺼져 있음 | 방송이 새로 시작됐는지 공식 채널 확인 |
| 지도 배경이 안 나옴 | OpenFreeMap 접속. 표시와 목록은 동작합니다 |
| 통계가 옛 달 | 6시간 뒤 재시도 중일 수 있습니다. `collect:personal -- region-stats`의 출력 확인 |
| 연 통계 파일 거절 | 위 `해마다 손볼 파일` |
