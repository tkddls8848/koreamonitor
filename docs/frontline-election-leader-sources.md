# 전선·선거·지도자 자료원 조사

조사일: 2026-12-19. 소유자가 추가 요청한 세 기능(A 전선·점령 지도, B 선거 일정·국가 지도자, C 예측시장)의 무료 자료원을 조사했다. 사용 조건은 각 제공처의 자체 페이지를 직접 가져와 확인했고, 샘플은 소스당 1~3회 요청으로 제한했다. 키·토큰은 쓰지 않았고 TLS 검증도 끄지 않았다. VerdictGlobe와 그 데이터는 쓰지 않았다. 이 문서는 개인·비상업·로컬 전용 사용을 전제로 한 판정이며, 법률 자문이 아니다.

판정 기준: **사용 가능**(약관이 개인 비상업 사용을 허용하고 키가 필요 없음), **사용 불가**(약관이 금지하거나 사전 동의·토큰이 필요한데 우리가 없음), **불명확**(약관이 우리 경우를 명시하지 않음).

## A. 전선·점령 지도

| 자료원 | 범위 | 형식·엔드포인트 | 갱신 주기 | 최신 샘플 | 약관 판정 | 키 |
|---|---|---|---|---|---|---|
| VIINA 2.0 (github.com/zhukovyuri/VIINA) | 우크라이나만. 거주지 단위 일별 통제 상태 + 사건 | `Data/control_latest_2026.zip`(Git LFS, 36.4MB, 연도별 CSV) + `Data/gn_UA_tess.geojson`(거주지 테셀레이션 다각형 31.7MB). 받는 주소는 `https://media.githubusercontent.com/media/zhukovyuri/VIINA/main/Data/<파일>`(raw 주소는 LFS 포인터 133바이트만 돌려줌) | 매일 | 저장소 마지막 커밋 2026-12-18T13:14Z, 통제 zip 수정시각 2026-12-19 11:45Z(헤더 기준. zip 본문은 36MB라 내려받지 않음) | **사용 가능** (ODbL, 아래 인용) | 없음 |
| DeepStateMap (`https://deepstatemap.live/api/history/last`) | 우크라이나만. 실제 전선 다각형 FeatureCollection(525개 피처) | GeoJSON. `/api/history/last`, `/api/history/public` | 사실상 매일(표지 날짜 `17.12 o 21:35`, 즉 조회 시점 2일 전) | 2026-12-17 21:35(현지 표기) | **불명확** (아래 인용) | 없음(현재 열려 있음) |
| ISW/CTP ArcGIS "Assessed Control of Terrain in Ukraine" (item `9f04944a2fe84edab9da31750c2b15eb`) | 우크라이나만. 평가 통제 + 러시아군 진격 | ArcGIS 웹맵(피처 서비스는 이 웹맵 안) | 매일(item 수정 2026-12-18 20:56Z) | 2026-12-18 | **사용 불가** (아래 인용) | 없음(공개 항목) |
| UCDP GED 후보 사건(월간 CSV) | 전 세계 분쟁 **사건**(전선 아님). 점 데이터 + 사망자 추정 | `https://ucdp.uu.se/downloads/candidateged/GEDEvent_v26_0_10.csv`(1.96MB, 49열, 좌표 포함) | 월간. 파일 수정 2026-11-21 | 마지막 행 사건일 **2026-10-31**(약 7주 지연) | **사용 가능** (CC BY 4.0, 인용 조건) | CSV 내려받기는 없음. **API는 토큰 필요**(우리는 없음) |
| 수단·미얀마·가자·사헬 통제 지도 | 해당 지역 | 이미지 지도(Sudans Post 등) 또는 2차 가공본(Globe Intelligence는 VIINA ODbL 가공본) | 불규칙 | - | **사용 불가**(라이선스된 기계판독 통제 데이터를 찾지 못함) | - |

인용한 약관 문구:

- VIINA: "We make VIINA data available under the Open Database License (ODbL)… You are free: To share… To create… To adapt" ([README](https://github.com/zhukovyuri/VIINA#open-data-commons-open-database-license)). 의무는 출처 표시, 파생 데이터베이스 공개 시 동일조건(share-alike)이다. 우리는 로컬 전용이라 재배포가 없으므로 출처 표시만 하면 된다. README는 "Students, journalists, policymakers, and everyday researchers can use it freely"라고 쓴다.
- DeepStateMap: "The API is provided for free to entities engaged in: Volunteer and charitable activities… Activities for the defense of Ukraine… Entities operating on a commercial basis may use the API only with prior approval… Unauthorized distribution, publication, proxying, or other methods of transferring the API to third parties are prohibited." ([License Agreement §2](https://deepstatemap.live/license-en.html)). 개인 취미 사용자는 무료 목록에 열거되어 있지 않고 금지 목록에도 없다. 그래서 불명확이다. 로컬에서만 쓰고 재배포·프록시를 하지 않으면 위반 소지는 작지만, 명시적 허락은 아니다. 약관은 "unilaterally amend… at any time"이라고 해서 바뀔 수 있다. robots.txt는 404(규칙 없음).
- ISW: "This geodata is the exclusive intellectual property of the Institute for the Study of War (ISW). You may not use this geodata without the written consent of ISW." ([ArcGIS item](https://www.arcgis.com/home/item.html?id=9f04944a2fe84edab9da31750c2b15eb), REST 메타데이터 `licenseInfo`에서 확인). 서면 동의가 없으므로 쓰지 않는다. ISW 웹사이트 robots.txt는 `/wp-json/` 접근도 막는다.
- UCDP: "All datasets are free of charge and licensed under CC BY 4.0 — you are free to use and redistribute them provided you cite the relevant publications" ([downloads](https://ucdp.uu.se/downloads/)). API는 토큰 없이 호출하면 `401 API token required`가 돌아온다([apidocs](https://ucdp.uu.se/apidocs/)).

A의 한계: VIINA의 통제 정보는 **거주지 점의 상태**이고 지도에 칠하려면 테셀레이션 다각형(Voronoi 형태)을 쓰므로 전선이 계단·지그재그로 보인다. 선으로 정밀하게 그은 전선은 DeepState 또는 ISW만 제공한다. VIINA는 언론 기사에서 기계학습으로 분류한 값이라 정확도에 한계가 있다.

## B. 선거 일정·국가 지도자

| 자료원 | 범위 | 형식·엔드포인트 | 갱신 주기 | 최신 샘플 | 약관 판정 | 키 |
|---|---|---|---|---|---|---|
| Wikidata SPARQL (`https://query.wikidata.org/sparql`) | 국가원수(P35)·정부수반(P6) + 임기 시작일, 예정 선거(P585 날짜) | JSON(SPARQL 결과). 우리 질의 2건 모두 200 | 편집자 갱신(수일 내 반영되는 편). 선거 일정은 누락·부정확 가능 | 원수 조회: 한국 이재명 2025-06-04 취임, 일본 나루히토, 미국 트럼프 2025-01-20. 선거 조회: 2026-12-23 인도 찬디가르 시 선거 외 20건(2027-02-28까지) | **사용 가능** (CC0, 아래 인용) | 없음. 단 설명적 User-Agent 필수 |
| IPU Parline API (`https://api.data.ipu.org/v1/countries`, `/v1/parliaments`) | 193개국 의회 구성·제도. 의회별 선거 관련 필드가 있으나 **일정 필드는 확인하지 못함** | JSON:API 형식. 200 확인 | 의회별 갱신 | 응답의 `date_accessed` 2026-12-19. 선거일 최신성은 **미확인** | **사용 가능, 단 조건 있음** (CC BY-NC-SA 4.0) | 없음 |
| IFES ElectionGuide | 전 세계 선거 일정·결과. 가장 체계적 | 사이트에서 로그인 후 XLSX, API는 JSON + 토큰 | 상시 | 토큰이 없어 **조회하지 않음** | **사용 불가**(토큰이 사람 승인) 및 우려 조항 있음 (아래 인용) | **필요**: Data Access Request Form 제출 후 담당자 승인 |
| CIA World Leaders | 국가별 국가원수·각료 명단 | HTML 페이지만. 안정적 JSON 없음 | 불규칙 | 미조회 | **불명확**(기계판독 제공 없음, 스크래핑이 필요하고 약관을 확정하지 못함) | 없음 |
| IDEA·NDI 달력 | 투표율 DB, 선거 달력 | 웹 페이지(200). 공개 API 확인하지 못함 | - | 미조회 | **불명확**(기계판독 엔드포인트를 확인하지 못함) | - |

인용한 약관 문구:

- Wikidata: "Wikidata requires a CC0 license, which is equivalent to public domain" ([Wikidata:Licensing](https://www.wikidata.org/wiki/Wikidata:Licensing)). Wikimedia는 "require a HTTP User-Agent header for all requests"이고 기본 UA(`python-requests/x` 등)는 차단될 수 있다([UA policy](https://foundation.wikimedia.org/wiki/Policy:Wikimedia_Foundation_User-Agent_Policy)). 질의 제한(타임아웃 60초 등)이 있어 무거운 `P279*` 질의는 실패했고(첫 시도 응답이 JSON이 아님), 클래스를 명시한 질의로는 성공했다.
- IPU: "All content on the IPU websites… may be displayed, reproduced, translated or adapted for research or personal use but not for sale or for use in conjunction with commercial purposes… You may also use our Application Programming Interface (API)… Any IPU datasets must also be made available to the public free of charge." 출처 표기 형식은 "Inter-Parliamentary Union: dataset_name, month_year"이다([Terms of use](https://www.ipu.org/terms-use), API 응답의 `licence` 필드도 CC BY-NC-SA 4.0). 개인·비상업이라 허용된다. robots.txt는 `/export-historical/`만 막는다.
- ElectionGuide: "ElectionGuide data may be used freely for personal and non-commercial purposes such as research and teaching, provided appropriate attribution is made to IFES ElectionGuide… Use of ElectionGuide for select commercial purposes including (but not limited to) surveillance, targeted political influence campaigns, and predictive markets is strictly prohibited." ([Use policy](https://www.electionguide.org/p/use/)). API는 "To register for an account or to request an API token, please fill out the Data Access Request Form. A member of the ElectionGuide team will be in touch" ([Access](https://www.electionguide.org/p/access/)). 우리는 토큰이 없고 승인이 사람 손을 거치므로 지금은 쓸 수 없다. 또한 예측시장 용도를 금지하므로, 예측시장 패널과 같은 화면에서 이 자료를 쓰면 마찰이 생길 수 있다(상업 용도 조항이지만 신청서에 용도를 쓰게 되어 있을 것이다).

B의 한계: Wikidata의 선거일은 연도만 아는 경우 `YYYY-01-01`로 들어가는 자리표시 날짜가 많다(예: 2027-01-01에 키르기스·타지키스탄·앙골라 등 10여 건). 지도자 항목도 임기 종료 한정자가 빠진 경우가 있어 "현직" 판정에는 종료일 없음 조건과 교차 확인이 필요하다.

## C. 예측시장(이미 있음)

저장소에 이미 있다. 수집기 `scripts/seed-prediction-markets.mjs`(`scripts/personal-collect.mjs`의 `DEFAULT_COLLECTORS`에 `prediction-markets`로 등록), 보조 모듈 `scripts/_prediction-{classify,country-index,scoring,upstream}.mjs`, 패널 `src/components/PredictionPanel.ts`("예측" 패널). 경보와 시장을 잇는 `scripts/seed-market-alert-ledger.mjs`·`_market-alert-ledger.mjs`도 있다. 소유자가 별도 프로젝트(stock-chatbot)에서 Polymarket을 따로 수집하지만 **우리 것을 유지하고 통합 작업은 하지 않는 것**을 권고한다. 이유: 이미 동작하고, 두 프로젝트 사이 결합은 장애 지점만 늘린다.

## 권고

### A: 먼저 연결할 자료원 = VIINA

- 유일하게 키 없이, 약관이 명시적으로 허용하고, 매일 갱신되는 기계판독 통제 데이터다(ODbL, 출처 표시 필요).
- 구현 윤곽(이번 범위 아님): 통제 CSV(연 1개)와 `gn_UA_tess.geojson`을 하루 1회 수집기가 내려받아 `control` 상태별로 다각형을 칠한다. LFS 파일이라 `media.githubusercontent.com` 주소를 써야 한다. 수집기는 `seed-meta` 키를 쓰고 신선도를 건강 점검에 노출한다.
- DeepState는 선이 정밀하지만 약관이 불명확하다. 소유자가 DeepState에 직접 문의해 허락을 받으면 2순위로 붙일 수 있다.
- 우크라이나 외 분쟁은 UCDP 후보 사건 월간 CSV(CC BY 4.0, 키 없음)로 **사건 점**을 보여주는 것까지만 가능하다. 약 7주 지연이다.

### B: 먼저 연결할 자료원 = Wikidata SPARQL

- CC0이고 키가 없다. 국가원수·정부수반·취임일은 믿을 만하다. 선거 일정은 부분적이다.
- 선거 일정의 보강 후보는 IPU Parline(비상업 CC BY-NC-SA, 키 없음)이지만 선거일 필드가 있는지 확인하지 못했으니 연결 전에 먼저 한 번 더 확인한다.
- ElectionGuide는 가장 좋은 선거 달력이지만 토큰 승인이 필요하다. 소유자가 신청서를 내서 승인을 받을 수 있는지는 소유자 몫이다(키 보류 목록에 추가할 만하다).

### 무료로는 사실상 불가능한 것

1. **우크라이나 이외의 전선·통제 지도**(수단, 미얀마, 가자, 사헬)를 키 없이 합법적으로 기계판독하는 방법은 찾지 못했다. 통제 경계를 올리는 곳은 이미지나 상업·동의 필요 자료다. 사건 점(UCDP)까지만 가능하다.
2. **ISW/CTP의 평가 통제선**은 서면 동의 없이 쓸 수 없다.
3. **선거 일정의 완전하고 정확한 달력**은 무료 기계판독으로는 없다. Wikidata는 누락과 자리표시 날짜가 있고, 가장 좋은 ElectionGuide는 사람 승인 토큰이 필요하다.
4. **UCDP API 실시간 조회**는 토큰이 필요하다. CSV 월간 내려받기로 대체한다.
5. **CIA World Leaders의 안정적 기계판독**은 없다(HTML만).
6. IPU Parline의 **선거 일정 필드 존재 여부**와 IDEA·NDI의 기계판독 여부는 이번 조사로 확인하지 못했다. 미확인이며 없다는 뜻이 아니다.
