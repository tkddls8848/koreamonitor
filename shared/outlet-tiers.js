/**
 * 경보 상태 판정에 쓰는 매체 등급표 (소유자가 직접 고치는 파일).
 *
 * ── 이 파일을 고치는 방법 ─────────────────────────────────────────────
 * 아래 네 개의 목록(OUTLET_TIERS)에 "피드 이름"을 문자열로 넣으면 된다.
 * 피드 이름은 뉴스 카탈로그(shared/news-catalog.json)의 `name` 값 그대로다
 * (예: 'Reuters World', 'BBC World', 'Yonhap News').
 *
 *   wire     통신사. 1등급(tier1)으로 센다.            예: Reuters, AP, 연합뉴스
 *   major    주요 방송·신문. 1등급(tier1)으로 센다.    예: BBC, NYT, 조선일보
 *   regional 지역·전문 매체. 독립 출처로는 세지만 1등급은 아니다.
 *   party    정부·국영·군·정당 등 당사자. 독립 출처로 세지 않는다.
 *
 * 규칙:
 *  1. 같은 발행사의 여러 판(BBC World / BBC Asia …)은 shared/publisher-families.js
 *     가 이미 한 계열로 묶는다. 그중 하나만 적어도 같은 계열 전체에 적용된다.
 *  2. 한 매체는 한 목록에만 둔다. 두 곳에 두면 테스트가 실패한다.
 *  3. 여기에도 없고 publisher-families.js에도 없는 이름은 '미확인(unknown)'이다.
 *     미확인 출처는 목록에는 보이지만 독립 출처 수에는 들어가지 않는다
 *     (독립성을 부풀리지 않기 위한 실패-닫힘 방향). 새 피드를 믿고 싶으면
 *     regional 이상에 직접 적어 넣는다.
 *  4. 등급을 바꾼 뒤에는 `node --import tsx --test tests/outlet-tiers.test.mjs`
 *     와 `tests/alert-state.test.mjs`를 돌려 본다.
 *
 * 공식 1차 출처(UKMTO, 연방관보, 제재 명단, IODA)는 등급표가 아니라
 * OFFICIAL_SOURCES에 있다. 그 목록은 코드가 직접 넣는 출처 번호로만 쓰이고
 * 뉴스 피드 이름과는 무관하다. 추가하려면 수집기 코드도 함께 바뀌어야 한다.
 */
import { publisherFamilyFor } from './publisher-families.js';

/** @typedef {'wire' | 'major' | 'regional' | 'party'} OutletClass */

export const OUTLET_TIERS = Object.freeze({
  // 통신사
  wire: [
    'Reuters World', 'AP News', 'Bloomberg Markets', 'Yonhap News', 'Ukrinform', 'ANSA', 'PAP', 'CNA',
    'Interfax EN', 'Kyodo', 'Agence France-Presse', 'AFP',
  ],
  // 주요 방송·신문
  major: [
    'BBC World', 'Guardian World', 'CNN World', 'New York Times World', 'Washington Post World', 'The Economist',
    'NPR News', 'PBS NewsHour', 'ABC News', 'CBS News', 'NBC News', 'Wall Street Journal', 'Politico',
    'France 24', 'DW News', 'Financial Times', 'Le Monde', 'Telegraph', 'Tagesschau', 'Der Spiegel',
    'Al Jazeera', 'Asahi Shimbun', 'Japan Times', 'Nikkei Asia', 'South China Morning Post', 'The Hindu',
    'Times of India', 'Haaretz', 'Times of Israel', 'Jerusalem Post', 'El País', 'Sky News', 'CBC News',
    'Chosun Ilbo', 'ABC News Australia', 'Guardian Australia', 'Kyiv Independent', 'Fox News',
  ],
  // 지역·전문 매체 (독립 출처로는 세지만 1등급 아님)
  regional: [
    'Meduza', 'Moscow Times', 'Channels TV', 'Libya Herald', 'Premium Times', 'Vanguard Nigeria', 'Daily Trust',
    'ThisDay', 'Africanews', 'News24', 'The National', 'Arab News', 'Middle East Eye', 'Al Arabiya',
    'Egypt Independent', 'Mada Masr', 'Naharnet Lebanon', "L'Orient Today", 'Enab Baladi English',
    'Syria Direct', 'Rudaw', 'Iran International', 'Ukrainska Pravda EN', 'Hromadske EN', 'Suspilne',
    'Dawn', 'Geo News', 'The Diplomat', 'Taipei Times', 'Focus Taiwan', 'Japan Today', 'Jakarta Post',
    'Rappler', 'Bangkok Post', 'OilPrice.com', 'UN News', 'USNI News', 'Defense News', 'Breaking Defense',
    'The War Zone', 'Military Times', 'Defense One', 'Bellingcat', 'Oryx OSINT', 'gCaptain', 'ISW',
    'Balkan Insight', 'Civil.ge', 'OC Media', 'Eurasianet', 'The Times of Central Asia', 'Kathimerini',
  ],
  // 정부·국영·당사자
  party: [
    'TASS', 'RT', 'Xinhua', 'IRNA', 'Mehr News', 'Fars News', 'Azertag', 'Armenpress', 'WAFA English',
    'White House', 'State Dept', 'Pentagon', 'UK MOD', 'Treasury', 'DOJ', 'DHS', 'MIIT (China)',
    'MOFCOM (China)', 'Trump - Truth Social',
  ],
});

/**
 * 등급표를 계열 번호 기준으로 펼친 표. 계열 번호는 publisher-families.js의
 * publisherFamilyFor가 정한다(알려진 계열은 'reuters', 'bbc' 같은 번호, 모르는
 * 이름은 'label:<소문자 이름>').
 *
 * @type {Map<string, OutletClass>}
 */
const CLASS_BY_FAMILY = new Map();
/** 같은 계열이 두 등급에 적힌 경우. 테스트가 이 목록이 비어 있음을 확인한다. */
export const OUTLET_TIER_CONFLICTS = [];
for (const outletClass of /** @type {OutletClass[]} */ (['wire', 'major', 'regional', 'party'])) {
  for (const label of OUTLET_TIERS[outletClass]) {
    const family = publisherFamilyFor(label);
    if (!family) continue;
    const existing = CLASS_BY_FAMILY.get(family);
    if (existing && existing !== outletClass) OUTLET_TIER_CONFLICTS.push({ label, family, classes: [existing, outletClass] });
    else CLASS_BY_FAMILY.set(family, outletClass);
  }
}

/**
 * 계열 번호의 등급. 표에 없으면 'unknown'이다.
 * 'unknown'은 독립 출처 수에 들어가지 않는다(alert-state.js).
 *
 * @param {unknown} family
 * @returns {OutletClass | 'unknown'}
 */
export function outletClassForFamily(family) {
  return (typeof family === 'string' && CLASS_BY_FAMILY.get(family)) || 'unknown';
}

/** 1등급 여부(통신사·주요 매체). */
export function isTier1(outletClass) {
  return outletClass === 'wire' || outletClass === 'major';
}

/**
 * 공식 1차 출처. 해당 종류(kind)의 주장을 직접 발표할 권한이 있는 출처만 적는다.
 * 정부·군이 자기 행위를 발표하는 것은 공식 1차가 아니라 당사자(party)다.
 *
 * - kinds: 이 출처가 직접 뒷받침할 수 있는 경보 종류.
 * - IODA는 통신 장애를 직접 측정하는 관측 기관이다. 측정값이므로 장애 종류에서만
 *   공식 1차로 인정하고, 약한 신호(severity low)는 수집기에서 거른다.
 *
 * @type {Readonly<Record<string, { labelKo: string, kinds: readonly string[] }>>}
 */
export const OFFICIAL_SOURCES = Object.freeze({
  'ukmto': { labelKo: 'UKMTO', kinds: ['maritime'] },
  'ioda': { labelKo: 'IODA', kinds: ['outage'] },
  'federal-register': { labelKo: '미국 연방관보', kinds: ['policy'] },
  'ofac-sdn': { labelKo: '미국 OFAC SDN 명단', kinds: ['policy'] },
  'eu-official': { labelKo: 'EU 공식 공보·제재 명단', kinds: ['policy'] },
  'uk-official': { labelKo: '영국 정부 공시·제재 명단', kinds: ['policy'] },
  'un-official': { labelKo: 'UN 제재 명단', kinds: ['policy'] },
  'gov-official': { labelKo: '정부 공시', kinds: ['policy'] },
});

/**
 * @param {unknown} sourceId
 * @param {string} kind
 * @returns {{ known: boolean, authoritative: boolean, labelKo: string }}
 */
export function officialSourceFor(sourceId, kind) {
  const entry = typeof sourceId === 'string' && Object.hasOwn(OFFICIAL_SOURCES, sourceId) ? OFFICIAL_SOURCES[sourceId] : null;
  return { known: Boolean(entry), authoritative: Boolean(entry?.kinds.includes(kind)), labelKo: entry?.labelKo ?? '' };
}
