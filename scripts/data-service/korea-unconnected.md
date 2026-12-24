## 조사했지만 연결하지 않은 한국 원천

이 절은 손으로 쓴다(`scripts/data-service/korea-unconnected.md`). 2026-12-24에 조사한 내용이며 그 뒤의 변화는 반영하지 않았다. 신청 페이지는 목록을 만들 때 다시 열어 확인하지 않았다. 여기 있는 원천의 이용 조건은 [source-terms.md](source-terms.md)에 따로 적힌 것 외에는 확인하지 않았다.

| 원천 | 상태 | 신청·안내 페이지 |
|---|---|---|
| 행정안전부 긴급재난문자 (DSSP-IF-00247) | 전용 키 `SAFETYDATA_API_KEY` 필요. 코드에는 자리만 있고 파서가 없다. 좌표 없이 수신 지역명만 준다 | <https://www.safetydata.go.kr>, 안내 <https://www.data.go.kr/data/15134001/openapi.do> |
| 한강홍수통제소 수위·홍수 (api.hrfco.go.kr) | 전용 키와 접속 IP·DNS 등록 필요 | <https://www.hrfco.go.kr> |
| 홍수특보 발령정보 | 파일 데이터(1회성). 실시간 아님 | <https://www.data.go.kr/data/15170118/fileData.do> |
| 기상청 지진해일 (`1360000/EqkInfoService/getTsunamiMsg`) | 문서만 확인. `DATA_GO_KR_SERVICE_KEY`로 쓰는 지진정보 서비스의 다른 연산이다 | <https://www.data.go.kr> 에서 "기상청 지진정보" 검색 |
| 기상청 특보구역코드 | 파일 데이터. 특보 구역명을 지도에 올릴 때 필요하다. 구역 경계 좌표가 있는지는 모른다 | <https://www.data.go.kr/data/15043573/fileData.do> |
| 산림청 산불 (`1400000/forestStusService`) | 키는 동작하지만 끝난 산불의 통계다. 진행 중인 산불을 알려 주지 않는다 | <https://www.data.go.kr> 에서 "산림청 산불" 검색 |
| 소방청 화재피해현황 (`1661000/FireDamageStatus`) | 조사가 끝난 화재만 담긴다 | <https://www.data.go.kr> 에서 "소방청 화재피해현황" 검색 |
| 해양경찰청 조난사고 (`1532000/Distress_Accident_2021`) | 2021년 자료로 고정 | <https://www.data.go.kr> 에서 "해양경찰청 조난사고" 검색 |
| 소방 출동·구급 실시간 | 공개 API를 찾지 못했다 | 없음 |
