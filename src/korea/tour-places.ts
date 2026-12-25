/**
 * The places of the 구경 screen, picked by looking at what each camera actually shows (checked 2026-12-25 at night and again by day).
 * Names and "what you see" follow the picture, not the camera's own name. Road cameras are opened by their id in the
 * stored camera list; no stream address is written here. The list runs region by region, which is the order of
 * previous/next. Design: docs/superpowers/specs/2026-12-25-tour-mode-design.md.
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
  /** True when the point is our guess; a road camera's position comes from the agency, a landmark's from the map. */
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

/** The point is a named landmark that the picture shows; otherwise a YouTube place is marked by our own guess. */
const AT_LANDMARK = true;

function youtube(group: PlaceGroup, [id, name, region, lat, lon, sees]: Entry, videoId: string, provider: string, atLandmark = false): TourPlace {
  return { id, name, region, group, sees, lat, lon, estimated: !atLandmark, provider, video: { kind: 'youtube', videoId }, officialUrl: `https://www.youtube.com/watch?v=${videoId}` };
}

const NOWON = '노원구청 HEALING NOWON LIVE (유튜브)';
const GIGA = 'GiGAeyes Live TV, KT텔레캅 (유튜브)';
const ILSAN = '일산호수공원 ilsanlakepark (유튜브)';
const road = (agency: string) => `${agency} 도로 CCTV`;

export const PLACES: readonly TourPlace[] = [
  // 서울
  youtube('동네', ['danghyeon', '노원 당현천', '서울 노원구', 37.649, 127.0656, '아파트 단지 사이로 난 하천 산책길'], '7aWtOfl3eoM', NOWON),
  youtube('동네', ['ui-stones', '노원 우이천 돌다리', '서울 노원구', 37.6388, 127.0341, '아파트 앞 하천의 돌다리와 산책로'], '7iAc4OkRt9k', NOWON),
  youtube('동네', ['ui', '노원 우이천', '서울 노원구', 37.6445, 127.0255, '위에서 내려다본 주택가 하천과 산책로, 옆 도로'], '2LF0KcvHB94', NOWON),
  youtube('동네', ['buramsan', '노원 불암산 아래', '서울 노원구', 37.662, 127.083, '불암산과 그 아래 공원 산책길'], 'pr03p8mI7n4', NOWON),
  youtube('동네', ['rolling', '노원 동네 풍경', '서울 노원구', 37.6544, 127.0564, '노원 곳곳의 산과 동네를 돌아가며 보여 줍니다 (화질이 낮습니다)'], '-7LdvUqVw50', NOWON),
  youtube('관광지', ['gyeongbok', '경복궁과 북악산', '서울 종로구', 37.5798, 126.9767, '위에서 본 경복궁 터와 북악산, 도심'], 'IcTMxC_k57A', GIGA, AT_LANDMARK),
  youtube('관광지', ['seoul-station', '서울역광장', '서울 중구', 37.5559, 126.972, '역 광장과 버스환승센터'], 'C3hW1VrwmNc', GIGA, AT_LANDMARK),
  youtube('관광지', ['ddp', '동대문 DDP', '서울 중구', 37.5671, 127.0099, 'DDP 건물과 동대문 거리'], 's6RuuZaFNkU', 'DDP Live Seoul (유튜브)', AT_LANDMARK),
  youtube('관광지', ['seokchon', '석촌호수', '서울 송파구', 37.5101, 127.1041, '호수와 산책로, 둘레의 건물'], 'AKcsJqkcRP0', GIGA, AT_LANDMARK),
  youtube('관광지', ['lotteworld', '롯데월드 매직아일랜드', '서울 송파구', 37.5089, 127.1007, '석촌호수 위의 놀이공원'], 'GRwcf4_ZDYo', GIGA, AT_LANDMARK),
  youtube('관광지', ['jamsil-bridge', '한강 잠실대교', '서울 송파구', 37.5238, 127.0921, '한강과 다리, 강변 도시'], 'OCfFNf1oUFo', GIGA, AT_LANDMARK),
  youtube('관광지', ['hangang', '한강 마포와 여의도', '서울 마포구', 37.533, 126.932, '한강과 강변북로'], 'vk5BHoDxXf0', 'RIVERWORKER (유튜브)'),
  camera('관광지', ['yeouido63', '여의도에서 본 한강', '서울 영등포구', 37.51961, 126.94014, '한강과 다리, 강변의 도시 전경'], 'utic-L010003', road('서울교통정보센터')),
  camera('관광지', ['mapo-bridge', '마포대교와 한강', '서울 영등포구', 37.5287, 126.92986, '한강을 건너는 마포대교'], 'utic-L010088', road('서울교통정보센터')),

  // 인천
  camera('관광지', ['eulwang', '을왕해수욕장 마을', '인천 중구', 37.444763, 126.37618, '바닷가 마을 상가거리, 왼쪽에 바다'], 'utic-L020183', road('인천교통정보센터')),

  // 경기
  camera('동네', ['maseok', '남양주 마석 읍내', '경기 남양주', 37.655323, 127.280726, '높은 곳에서 본 읍내 건물과 큰길'], 'utic-L180206', road('남양주교통정보센터')),
  youtube('동네', ['ilsan-town', '일산 호수공원 둘레 동네', '경기 고양', 37.662, 126.759, '높은 곳에서 본 아파트 단지와 공원'], 'O3u7DZe_0NQ', ILSAN),
  youtube('관광지', ['ilsan-lake', '일산호수공원', '경기 고양', 37.6575, 126.7642, '호수와 산책로, 둘레의 아파트'], 'AgoYQkBnn_c', ILSAN, AT_LANDMARK),

  // 강원
  youtube('동네', ['sokcho', '속초 바닷가 동네', '강원 속초', 38.205, 128.593, '청초호 어귀의 배와 다리, 지붕들 너머 바다'], 'fehpiqUmdl0', '속초바다 (유튜브)'),
  youtube('관광지', ['goseong', '고성 해변과 산', '강원 고성', 38.3526, 128.4518, '해변과 산에서 본 모습을 돌아가며 보여 줍니다'], 'VSiH88nJHGk', '강원고성군 (유튜브)'),
  youtube('관광지', ['gangmun', '강릉 강문해변', '강원 강릉', 37.7958, 128.9183, '모래밭과 바다, 소나무'], 'YdIEGiAV9hU', GIGA, AT_LANDMARK),
  youtube('관광지', ['alpensia', '평창 알펜시아 스키장', '강원 평창', 37.6573, 128.6728, '슬로프와 리프트를 네 화면으로 보여 줍니다'], 'mNElgJ0XYTU', '알펜시아리조트 (유튜브)', AT_LANDMARK),

  // 충북
  youtube('동네', ['seongan', '청주 성안길 광장', '충북 청주', 36.6357, 127.4893, '원도심 상점가의 철당간 광장 (안내 그림이 화면 일부를 가립니다)'], 'TCEXORV1MpU', '청주 성안길 (유튜브)'),

  // 충남
  youtube('관광지', ['independence', '천안 독립기념관 숲길', '충남 천안', 36.783, 127.2249, '단풍나무 숲길 산책로'], 'ONOp0kiG35g', '독립기념관 라이브 (유튜브)', AT_LANDMARK),

  // 대전
  youtube('관광지', ['expo', '대전 엑스포과학공원', '대전 유성구', 36.3763, 127.3875, '넓은 광장'], 'CQO1Ka7HqCg', GIGA),

  // 전북
  camera('동네', ['seocheon', '전주 서천교', '전북 전주', 35.812222, 127.141389, '하천과 다리, 뒤로 주택가 (저해상도)'], 'utic-E630052', '영산강홍수통제소 하천 CCTV'),
  youtube('관광지', ['buan', '부안 노을 해변', '전북 부안', 35.6383, 126.4642, '갯벌과 모래밭, 서해'], 'XpaiUwKYc8w', '부안 붉은노을 라이브 (유튜브)'),

  // 전남
  youtube('동네', ['jeungdo', '신안 증도 시골집', '전남 신안', 35.0139, 126.1496, '마당과 지붕이 보이는 섬마을 풍경'], '0kcFSjjBHJM', '신안군 증도 시골집 라이브 방송 (유튜브)'),

  // 대구
  camera('동네', ['suseong', '대구 수성못 둘레 동네', '대구 수성구', 35.8254, 128.6098, '낮은 지붕과 아파트, 뒤로 산'], 'utic-E100097', road('대구교통정보센터')),
  camera('관광지', ['jungang', '대구 중앙대로 상가거리', '대구 중구', 35.8671, 128.5934, '도심 상점 앞 거리와 오가는 사람'], 'utic-E100156', road('대구교통정보센터')),

  // 경북
  camera('동네', ['jukdo', '포항 죽도시장 앞', '경북 포항', 36.037035, 129.369524, '시장 앞 상점 간판과 횡단보도'], 'utic-L370119', road('포항교통정보센터')),
  camera('관광지', ['hwangnam', '경주 황남동과 대릉원', '경북 경주', 35.832838, 129.207347, '한옥 지붕이 이어진 마을과 대릉원'], 'utic-E350108', road('경주교통정보센터')),
  camera('관광지', ['songdo', '포항 송도해변', '경북 포항', 36.040371, 129.377631, '모래밭과 산책로, 바다'], 'utic-L370056', road('포항교통정보센터')),
  camera('관광지', ['pohang-terminal', '포항 여객선터미널 앞 해변', '경북 포항', 36.0527, 129.3775, '해변 산책로와 모래밭, 바다, 도시'], 'utic-L370134', road('포항교통정보센터')),
  youtube('관광지', ['homigot', '포항 호미곶광장', '경북 포항', 36.076, 129.566, '등대와 광장'], 'r06QHbh05qM', GIGA, AT_LANDMARK),
  youtube('관광지', ['mungyeong', '문경새재 제1관문', '경북 문경', 36.763, 128.076, '성문과 성벽, 뒤로 산'], 'VPdX_WZpPRA', '문경시 (유튜브)', AT_LANDMARK),

  // 울산
  youtube('동네', ['ulsan-town', '울산 시가지와 하천', '울산 남구', 35.53, 129.345, '정원 조성 공사 터와 하천 너머 울산 시가지'], 'Kc8j7qS1lCk', '2028 울산국제정원박람회 (유튜브)'),
  youtube('관광지', ['ganjeolgot', '간절곶 앞바다', '울산 울주', 35.359, 129.361, '간절곶 등대에서 본 바다와 수평선'], 'HX8EacYLYCg', '울산지방해양수산청 (유튜브)', AT_LANDMARK),

  // 부산
  youtube('동네', ['daeyeon', '부산 대연동 대학가', '부산 남구', 35.134, 129.103, '부경대 교정과 둘레의 동네'], 'O7NsfGN3JfA', '국립부경대학교 (유튜브)', AT_LANDMARK),
  youtube('관광지', ['gwangan-bridge', '광안리해변과 광안대교', '부산 수영구', 35.1509, 129.1168, '둥근 해변과 광안대교 (밤에는 흑백)'], 'UYUDqPD8uCM', GIGA),
  youtube('관광지', ['haeundae', '해운대해수욕장', '부산 해운대구', 35.1593, 129.1586, '백사장과 동백섬, 바닷가 고층 건물'], 'veNquzwc_TY', 'Busan Haeundae Live (유튜브)', AT_LANDMARK),
  camera('관광지', ['gunam', '해운대 구남로', '부산 해운대구', 35.159734, 129.162135, '보행광장과 양옆 상가'], 'utic-L230341', road('부산교통정보센터')),
  youtube('관광지', ['songjeong', '부산 송정해수욕장', '부산 해운대구', 35.1786, 129.1997, '해변 전체와 파도'], 'NBZdNZYF1gI', '올라호텔 (유튜브)', AT_LANDMARK),

  // 경남
  youtube('관광지', ['solbawi', '의령 솥바위', '경남 의령', 35.322, 128.283, '남강 가운데 솟은 바위와 모래톱'], 'uFOl0iOIMX0', '의령군 문화관광과 (유튜브)'),
  youtube('관광지', ['hwangmaesan', '산청 황매산', '경남 산청', 35.493, 127.975, '산비탈의 능선과 데크 길 (화면이 돌아갑니다)'], 'RoQGIYTBvzA', '산청여행 (유튜브)'),

  // 제주
  youtube('동네', ['namwon', '서귀포 남원 감귤밭', '제주 서귀포', 33.29, 126.71, '감귤밭과 그 너머 마을, 하늘'], '8z8EJJ0E7KY', '24LIVE 연자매감귤농장 (유튜브)'),
  youtube('관광지', ['gujwa', '제주 구좌 바닷가', '제주 제주시', 33.548, 126.838, '검은 돌과 모래밭, 푸른 바다'], 'DUht6jRXos0', '인카페온더비치 (유튜브)'),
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
