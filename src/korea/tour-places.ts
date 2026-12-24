/**
 * The places of the 구경 screen, picked by looking at what each camera actually shows (checked 2026-12-25 at night).
 * Names and "what you see" follow the picture, not the camera's own name. Road cameras are opened by their id in the
 * stored camera list; no stream address is written here. Design: docs/superpowers/specs/2026-12-25-tour-mode-design.md.
 */

export type PlaceGroup = '동네' | '관광지';

export type PlaceVideo =
  | { readonly kind: 'camera'; readonly cameraId: string }
  | { readonly kind: 'youtube'; readonly videoId: string };

export interface TourPlace {
  readonly id: string;
  readonly name: string;
  readonly region: string;
  readonly group: PlaceGroup;
  readonly sees: string;
  readonly lat: number;
  readonly lon: number;
  /** True when we placed the point ourselves; a road camera's position comes from the agency. */
  readonly estimated: boolean;
  readonly provider: string;
  readonly video: PlaceVideo;
  /** The provider's own page. */
  readonly officialUrl: string;
}

export const PLACE_GROUPS: readonly PlaceGroup[] = ['동네', '관광지'];

type Entry = readonly [id: string, name: string, region: string, lat: number, lon: number, sees: string];

const UTIC_PAGE = 'https://www.utic.go.kr/';

function camera(group: PlaceGroup, [id, name, region, lat, lon, sees]: Entry, cameraId: string, provider: string): TourPlace {
  return { id, name, region, group, sees, lat, lon, estimated: false, provider, video: { kind: 'camera', cameraId }, officialUrl: UTIC_PAGE };
}

function youtube(group: PlaceGroup, [id, name, region, lat, lon, sees]: Entry, videoId: string, provider: string): TourPlace {
  return { id, name, region, group, sees, lat, lon, estimated: true, provider, video: { kind: 'youtube', videoId }, officialUrl: `https://www.youtube.com/watch?v=${videoId}` };
}

const NOWON = '노원구청 HEALING NOWON LIVE (유튜브)';
const GIGA = 'GiGAeyes Live TV, KT텔레캅 (유튜브)';
const road = (agency: string) => `${agency} 도로 CCTV`;

export const PLACES: readonly TourPlace[] = [
  youtube('동네', ['danghyeon', '노원 당현천', '서울 노원구', 37.652, 127.068, '아파트 단지 사이로 난 하천 산책길'], '7aWtOfl3eoM', NOWON),
  youtube('동네', ['ui-stones', '노원 우이천 돌다리', '서울 노원구', 37.64, 127.04, '아파트 앞 하천의 돌다리와 산책로'], '7iAc4OkRt9k', NOWON),
  youtube('동네', ['ui', '노원 우이천', '서울 노원구', 37.645, 127.03, '위에서 내려다본 주택가 하천과 산책로, 옆 도로'], '2LF0KcvHB94', NOWON),
  camera('동네', ['jukdo-gate', '포항 죽도시장 골목 어귀', '경북 포항', 36.037252, 129.369521, '불 켜진 가게와 시장으로 들어가는 길'], 'utic-L370118', road('포항교통정보센터')),
  camera('동네', ['jukdo', '포항 죽도시장 앞', '경북 포항', 36.037035, 129.369524, '시장 앞 횡단보도와 상점'], 'utic-L370119', road('포항교통정보센터')),
  youtube('동네', ['buramsan', '노원 불암산 아래', '서울 노원구', 37.66, 127.082, '불암산과 그 아래 공원 산책길'], 'pr03p8mI7n4', NOWON),
  youtube('동네', ['rolling', '노원 동네 쉼터', '서울 노원구', 37.654, 127.057, '동네 작은 쉼터 (화질이 낮고 화면이 바뀝니다)'], '-7LdvUqVw50', NOWON),
  camera('동네', ['seocheon', '전주 서천교', '전북 전주', 35.812222, 127.141389, '하천과 다리, 뒤로 주택가 (저해상도)'], 'utic-E630052', '영산강홍수통제소 하천 CCTV'),
  camera('동네', ['maseok', '남양주 마석 읍내', '경기 남양주', 37.655323, 127.280726, '높은 곳에서 본 읍내 건물과 큰길'], 'utic-L180206', road('남양주교통정보센터')),

  youtube('관광지', ['gyeongbok', '경복궁과 북악산', '서울 종로구', 37.577, 126.977, '위에서 본 경복궁 터와 북악산, 도심'], 'IcTMxC_k57A', GIGA),
  youtube('관광지', ['seokchon', '석촌호수', '서울 송파구', 37.51, 127.103, '호수와 산책로, 둘레의 건물'], 'AKcsJqkcRP0', GIGA),
  youtube('관광지', ['lotteworld', '롯데월드 매직아일랜드', '서울 송파구', 37.509, 127.099, '석촌호수 위의 놀이공원'], 'GRwcf4_ZDYo', GIGA),
  youtube('관광지', ['jamsil-bridge', '한강 잠실대교', '서울 송파구', 37.522, 127.092, '한강과 다리, 강변 도시'], 'OCfFNf1oUFo', GIGA),
  youtube('관광지', ['hangang', '한강 마포와 여의도', '서울 마포구', 37.53, 126.93, '한강과 강변북로'], 'vk5BHoDxXf0', 'RIVERWORKER (유튜브)'),
  camera('관광지', ['yeouido63', '여의도에서 본 한강', '서울 영등포구', 37.51961, 126.94014, '한강과 다리, 강변의 도시 전경'], 'utic-L010003', road('서울교통정보센터')),
  youtube('관광지', ['ddp', '동대문 DDP', '서울 중구', 37.567, 127.009, 'DDP 건물과 동대문 거리'], 's6RuuZaFNkU', 'DDP Live Seoul (유튜브)'),
  youtube('관광지', ['gwangan-bridge', '광안리해변과 광안대교', '부산 수영구', 35.155, 129.12, '둥근 해변과 광안대교 (밤에는 흑백)'], 'UYUDqPD8uCM', GIGA),
  camera('관광지', ['gwangan-street', '광안리 해변 앞 거리', '부산 수영구', 35.155101, 129.118043, '해변 앞 교차로의 상점 간판과 네온'], 'utic-L230050', road('부산교통정보센터')),
  youtube('관광지', ['songjeong', '부산 송정해수욕장', '부산 해운대구', 35.179, 129.2, '해변 전체와 파도'], 'NBZdNZYF1gI', '올라호텔 (유튜브)'),
  camera('관광지', ['gunam', '해운대 구남로', '부산 해운대구', 35.159734, 129.162135, '보행광장과 양옆 상가'], 'utic-L230341', road('부산교통정보센터')),
  camera('관광지', ['hwangnam', '경주 황남동과 대릉원', '경북 경주', 35.832838, 129.207347, '한옥 지붕이 이어진 마을과 대릉원'], 'utic-E350108', road('경주교통정보센터')),
  camera('관광지', ['songdo', '포항 송도해변', '경북 포항', 36.040371, 129.377631, '모래밭과 산책로, 바다'], 'utic-L370056', road('포항교통정보센터')),
  camera('관광지', ['pohang-terminal', '포항 여객선터미널 앞 해변', '경북 포항', 36.0527, 129.3775, '해변 산책로와 모래밭, 바다, 도시'], 'utic-L370134', road('포항교통정보센터')),
  youtube('관광지', ['homigot', '포항 호미곶광장', '경북 포항', 36.077, 129.569, '등대와 광장'], 'r06QHbh05qM', GIGA),
  youtube('관광지', ['seoul-station', '서울역광장', '서울 중구', 37.555, 126.971, '역 광장과 버스환승센터'], 'C3hW1VrwmNc', GIGA),
  youtube('관광지', ['expo', '대전 엑스포과학공원', '대전 유성구', 36.376, 127.388, '넓은 광장'], 'CQO1Ka7HqCg', GIGA),
  youtube('관광지', ['gangmun', '강릉 강문해변', '강원 강릉', 37.795, 128.919, '모래밭과 바다 (밤바다는 어둡습니다)'], 'YdIEGiAV9hU', GIGA),
  camera('관광지', ['eulwang', '을왕해수욕장 마을', '인천 중구', 37.444763, 126.37618, '바닷가 마을 상가거리, 왼쪽에 바다'], 'utic-L020183', road('인천교통정보센터')),
  camera('관광지', ['mapo-bridge', '마포대교와 한강', '서울 영등포구', 37.5287, 126.92986, '한강을 건너는 마포대교'], 'utic-L010088', road('서울교통정보센터')),
];

export interface OfficialSite {
  readonly name: string;
  readonly url: string;
  /** Places the site shows, one line. */
  readonly places: string;
  /** The site asks that its copyright policy be linked with it. */
  readonly policyUrl?: string;
}

/** Official pages whose pictures are not played here (terms or frame blocking). Page addresses only, never a stream. */
export const OFFICIAL_SITES: readonly OfficialSite[] = [
  {
    name: 'KBS 재난 CCTV',
    url: 'https://d.kbs.co.kr/special/cctv',
    places: '서울광장, 반포한강공원, 여의도, 남산, 부산 수영만, 온천천, 대전 갑천, 청주 무심천, 인천 연안부두, 울릉 저동항, 완도항, 군산 비응항',
  },
  {
    name: '울릉군 실시간 웹방송',
    url: 'https://www.ulleung.go.kr/live/index.do',
    places: '태하등대, 도동소공원, 행남전망대, 남양해안가, 사동해안가, 남서전망대',
  },
  {
    name: '국립공원공단 실시간영상',
    url: 'https://www.knps.or.kr/portal/main/contents.do?menuNo=8000168',
    places: '북한산 백운대, 태안 학암포, 주왕산, 변산반도, 내장산',
    policyUrl: 'https://www.knps.or.kr/portal/main/contents.do?menuNo=8000186',
  },
];
