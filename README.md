# KoreaMonitor

지금 한국에서 일어나는 사고와 재난을 지도와 목록에 모아 보여 주고, 사건을 누르면 가까운 도로 CCTV를 재생하는 개인용 화면입니다. 저장소는 [tkddls8848/koreamonitor](https://github.com/tkddls8848/koreamonitor)입니다.

한 사람이 자기 컴퓨터에서 씁니다. 계정, 결제, 분석, 호스팅 배포가 없습니다.

## 화면

| 탭 | 답하는 질문 |
|---|---|
| 사고·재난 | 지금 무슨 일이 있나 |
| 구경 | 지금 거기는 어떤 모습인가 |
| 지역 통계 | 이 지역은 어떻게 변하고 있나 |

## 실행

Node.js 24가 필요합니다.

```bash
npm ci
npm run build:personal
npm run start:personal   # http://127.0.0.1:3000/
```

키는 `.env.example`을 보고 `.env.local`에 넣습니다. 키가 없는 출처는 빠진 채로 동작합니다.

## 문서

[문서 안내](docs/README.md)에서 시작합니다. 실행과 키는 [docs/SELF_HOSTING.md](docs/SELF_HOSTING.md), 고치는 방법은 [docs/CONTRIBUTING.md](docs/CONTRIBUTING.md)에 있습니다.

## 데이터 출처

국토교통부 ITS, 경찰청 UTIC, 기상청, 에어코리아, 행정안전부, 한국도로교통공단, 경찰청, KOSIS, Open-Meteo, OpenFreeMap과 OpenStreetMap, 통계청 SGIS 경계, 유튜브를 씁니다. 이용 조건과 표기는 [docs/source-terms.md](docs/source-terms.md)에 있습니다.

## License

**AGPL-3.0-only** for the source code. Commercial use is permitted under the AGPL when you comply with its copyleft and source-availability terms.

| Use Case | Allowed? |
|----------|----------|
| Personal / research / educational | Yes, under AGPL-3.0-only |
| Self-hosted instance | Yes, under AGPL-3.0-only |
| Fork and modify | Yes, share source under AGPL-3.0-only when required |
| Commercial use / SaaS | Yes, under AGPL-3.0-only when you comply with AGPL obligations |

See [LICENSE](LICENSE) for the full code license.

이 저장소는 [koala73/worldmonitor](https://github.com/koala73/worldmonitor)를 2026년 11월부터 수정해 온 수정본이며 AGPL-3.0-only를 따릅니다. Copyright (C) 2026 Elie Habib. [LICENSE](LICENSE)를 보세요.
