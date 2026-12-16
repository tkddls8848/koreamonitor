import type { LensDomain } from '../../shared/world-lenses';

export const WORLD_LENS_DOMAINS = {
  security: '안보',
  economy: '경제·시장',
  'trade-energy': '무역·에너지',
  society: '사회',
} satisfies Record<LensDomain, string>;

export const WORLD_LENS_LABELS: Record<string, { name: string; direction: string; unit: string; method: string }> = {
  'fx-pressure': { name: '통화 가치', direction: '높을수록 통화 강세 (달러 대비 30일 변화)', unit: '%', method: '최근 30일간 현지 통화 1단위의 달러 가치 변화율입니다. 양수는 강세, 음수는 약세입니다. 변화 지도는 선택한 기간(7일·30일) 동안 통화 가치가 실제로 움직인 비율(%)입니다. 같은 통화를 사용하는 국가는 같은 값을 표시하며, 미국 달러 사용국은 0%입니다.' },
  stocks: { name: '증시', direction: '높을수록 현지 주가지수 수익률이 높음', unit: '%', method: '현지 통화 기준 대표 주가지수의 최근 30일 종가 수익률입니다. 휴장일에는 직전 거래일을 사용합니다. 변화 지도는 선택한 기간(7일·30일) 동안의 지수 수익률(%)입니다.' },
  'news-tension': { name: '뉴스 긴장도', direction: '높을수록 직전 주보다 분쟁 보도 비중이 크게 늘어남', unit: '%p', method: 'GDELT의 최근 7일과 직전 7일을 비교합니다. 두 기간 모두 수집 구간이 완전하고 해당 국가 기사 관측값이 각각 300건 이상일 때 분쟁 보도 비중 차이를 표시합니다. 변화와 급변 순위에도 두 시점에 같은 기준을 적용합니다.' },
  industrial: { name: '산업 활동(NO₂)', direction: '높을수록 전년 같은 기간보다 관측된 NO₂가 많음', unit: '%', method: 'NASA 위성이 관측한 최근 56일 평균 NO₂를 전년 같은 기간과 비교합니다. 날씨나 교통 등 산업 외 요인도 관측값에 영향을 줍니다.' },
  advisories: { name: '여행 경보', direction: '높을수록 여행 자제 권고가 강함', unit: '단계', method: '미국과 호주의 국가 단위 여행 권고 중 높은 단계를 표시합니다. 지역별 경보는 집계에서 제외합니다.' },
  earthquakes: { name: '지진', direction: '높을수록 기록된 육상 지진이 많음', unit: '건', method: '최근 7일간 USGS가 기록한 규모 4.5 이상 지진 중 국가 육지 경계 안에 있는 진앙을 집계합니다. 해상 진앙은 제외합니다.' },
  outbreaks: { name: '감염병', direction: '높을수록 최근 WHO 발병 보고가 많음', unit: '건', method: '최근 30일 동안 해당 국가로 분류된 WHO 발병 보고 건수입니다. 보고가 없는 국가는 자료 없음으로 표시합니다.' },
  'designation-stock': { name: '제재 지정', direction: '높을수록 해당 국가와 연관된 제재 지정이 많음', unit: '건', method: '미국 OFAC·EU·영국·UN 안보리·캐나다의 현행 목록에서 해당 국가와 연관된 지정 건수를 집계합니다. 한 대상이 두 목록에 있으면 두 번 셉니다. OFAC는 공개된 주소·국적·선적 국가를 기준으로 합니다. EU·영국·UN은 국가별 제재 체제면 그 국가를, 주제별 체제면 지정 대상의 국적·주소 국가를 기준으로 합니다. 캐나다 목록은 근거 규정만 공개하므로 한 국가를 겨냥한 규정만 셉니다(우크라이나·몰도바·주제별 규정 제외). 7·30일 변화는 같은 목록들로 집계한 값끼리만 비교합니다.' },
  pressure: { name: '정책 압박', direction: '높을수록 관측된 압박이 큼', unit: '점', method: '최근 30일간 확인된 수신 제재·관세 영향선의 강도를 합산합니다. 행위자는 미국(연방관보·OFAC)·캐나다·EU·영국·UN 안보리와 일본·중국·러시아의 신규 제재 지정, EU 이사회 제재 규정, EU·영국·일본의 반덤핑·상계관세 조치입니다.' },
  conflict: { name: '분쟁', direction: '높을수록 기록된 사망자가 많음', unit: '명', method: 'UCDP 자료의 최신 사건일까지 12개월 동안 발생국별 사망자 최선 추정치를 합산합니다. 완전한 집계에서 사망 기록이 없으면 0명입니다.' },
  growth: { name: '경제 성장', direction: '높을수록 성장률이 높음', unit: '%', method: 'IMF WEO 최신판의 직전 연도 실질 GDP 성장률입니다.' },
  cycle: { name: '경기 국면', direction: '높을수록 장기 추세보다 강함', unit: '지수', method: 'OECD 경기선행지수 최신 월별 수준입니다. 원시값 100은 장기 추세를 뜻합니다.' },
  inflation: { name: '소비자물가', direction: '높을수록 물가 상승률이 높음', unit: '%', method: '최근 150일 이내의 IMF 국가별 소비자물가지수를 1년 전 같은 달과 비교합니다.' },
  debt: { name: '정부 부채', direction: '높을수록 GDP 대비 부채가 많음', unit: '% GDP', method: 'IMF WEO 최신판의 직전 연도 일반정부 총부채를 GDP로 나눈 비율입니다.' },
  trade: { name: '무역 개방도', direction: '높을수록 GDP 대비 교역이 많음', unit: '% GDP', method: '최근 완료된 3개 연도 중 세계은행에 보고된 최신 상품·서비스 수출입 합계를 GDP로 나눈 비율입니다.' },
  'fuel-imports': { name: '연료 수입', direction: '높을수록 상품 수입에서 연료 비중이 큼', unit: '%', method: '최근 완료된 3개 연도 중 세계은행에 보고된 최신 상품 수입액 대비 연료 비중입니다.' },
  displacement: { name: '해외 난민', direction: '높을수록 해외 난민 수가 많음', unit: '명', method: 'UNHCR 연말 해외 난민을 출신국별로 집계합니다. 국내 실향민과 난민 신청자는 집계 범위 밖입니다.' },
  gpr: { name: '지정학 위험', direction: '높을수록 지정학 위험 보도가 많음', unit: '지수', method: 'Caldara·Iacoviello의 월별 국가별 지정학 위험 보도 지수입니다.' },
};

export const LENS_SCENARIO_LABELS: Record<string, string> = {
  'hormuz-tanker-blockade': '호르무즈 해협 봉쇄',
  'taiwan-strait-full-closure': '대만 해협 전면 봉쇄',
  'suez-bab-simultaneous': '수에즈·바브엘만데브 동시 차질',
  'panama-drought-50pct': '파나마 운하 가뭄 감축',
  'russia-baltic-grain-suspension': '흑해·발트 곡물 중단',
  'us-tariff-escalation-electronics': '미국 전자제품 관세 인상',
};
