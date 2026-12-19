/**
 * 경보 상태 엔진 — 순수 함수. LLM도 네트워크도 부르지 않는다.
 * 설계: docs/superpowers/specs/2026-12-19-alert-verification-pivot.md §4.
 *
 * 입력은 경보의 출처(sources), 물리 근거(physical), 현재 시각(now)뿐이다.
 * LLM이 하는 일은 출처의 입장(stance) 후보를 채우는 데까지다. 그 값을 믿고
 * 센다는 점만 여기서 정하고, 상태는 아래 규칙표가 정한다.
 *
 * 규칙 우선순위(처음 맞는 규칙이 이긴다):
 *   R-CONTRA  → R-CONFIRM-OFFICIAL → R-CONFIRM-2FAM → R-LIKELY-TIER1
 *   → R-LIKELY-PHYS → R-SINGLE → R-PARTY, 그리고 마지막에 R-EXPIRE.
 *
 * 실패-닫힘 방향(독립성을 부풀리지 않는다):
 *  - 같은 발행 계열은 한 번만 센다. 재송고(syndication)로 묶인 계열도 한 번이다.
 *  - 국영·당사자(party) 출처는 독립 출처가 아니다.
 *  - 등급표에도 계열표에도 없는 이름(unknown)은 독립 출처 수에 들어가지 않는다.
 *    그것만으로는 '단독'이 된다.
 *  - 입장(stance)이 명시적으로 'supports'가 아닌 출처는 뒷받침으로 세지 않는다.
 *  - 물리 근거는 '유력'까지만 올린다. '확인'은 독립 보도 2곳 또는 공식 1차만 만든다.
 *  - GDELT는 같은 언론 보도를 가공한 것이라 출처로 넣지 않는다(호출자 책임).
 *
 * 보도 시각 기준: 발행 시각(publishedAt)만 쓴다. 사건 시각은 표시 전용이다.
 */
import { publisherFamilyForItem, publisherNameForFamily } from './publisher-families.js';
import { detectSyndication } from './syndication.js';
import { isTier1, officialSourceFor, outletClassForFamily } from './outlet-tiers.js';

export const ALERT_WINDOW_MS = 72 * 60 * 60 * 1000;
export const ALERT_STATUSES = Object.freeze(['confirmed', 'likely', 'single', 'party-only', 'contradicted', 'expired']);
export const ALERT_RULES = Object.freeze({
  contra: 'R-CONTRA',
  confirmOfficial: 'R-CONFIRM-OFFICIAL',
  confirm2Fam: 'R-CONFIRM-2FAM',
  likelyTier1: 'R-LIKELY-TIER1',
  likelyPhys: 'R-LIKELY-PHYS',
  single: 'R-SINGLE',
  party: 'R-PARTY',
  expire: 'R-EXPIRE',
  // 규칙표에 없는 보호 장치: 쓸 수 있는 출처가 하나도 없을 때.
  noEvidence: 'R-NOEVIDENCE',
});

const STANCES = new Set(['supports', 'contradicts', 'neutral']);

/**
 * @typedef {object} AlertSourceInput
 * @property {string} [sourceId] OFFICIAL_SOURCES의 번호. 있으면 공식 출처다.
 * @property {string} [label] 피드 이름(뉴스 출처).
 * @property {string} [originPublisher]
 * @property {boolean} [originPublisherTrusted]
 * @property {string} [title]
 * @property {string} [snippet]
 * @property {string} [url]
 * @property {number} publishedAt 발행 시각(ms).
 * @property {'supports' | 'contradicts' | 'neutral'} [stance] 명시하지 않으면 neutral.
 * @property {boolean} [aiExtracted]
 */

/**
 * @typedef {object} PhysicalEvidenceInput
 * @property {string} axis
 * @property {'match' | 'none' | 'nodata'} result
 */

/**
 * @typedef {object} EvaluatedSource
 * @property {string} family 계열 번호(재송고 병합 뒤). 공식 출처는 'official:<번호>'.
 * @property {string} label
 * @property {string} title
 * @property {string} url
 * @property {number} publishedAt
 * @property {'official' | 'wire' | 'major' | 'regional' | 'party' | 'unknown'} class
 * @property {'supports' | 'contradicts' | 'neutral'} stance
 * @property {boolean} aiExtracted
 * @property {boolean} inWindow
 * @property {boolean} independent 뒷받침하는 독립 출처 수에 들어갔는가.
 * @property {boolean} authoritative 공식 출처가 이 종류의 주장을 직접 다룰 권한이 있는가.
 */

const finiteTime = (value) => Number.isFinite(value) && value > 0;

/**
 * 출처 목록을 정규화한다. 시각이 없거나 now보다 미래인 출처는 버린다(실패-닫힘).
 *
 * @param {AlertSourceInput[]} inputs
 * @param {string} kind
 * @param {number} now
 * @param {number} firstSeenAt
 * @returns {EvaluatedSource[]}
 */
function normalizeSources(inputs, kind, now, firstSeenAt) {
  const usable = (Array.isArray(inputs) ? inputs : []).filter((source) => source
    && typeof source === 'object' && finiteTime(source.publishedAt) && source.publishedAt <= now);
  const news = usable.filter((source) => !officialSourceFor(source.sourceId, kind).known && !source.sourceId);
  // 재송고 탐지는 한 사건 안의 뉴스 출처끼리만 비교한다.
  const { familyOf } = detectSyndication(news.map((source) => ({
    source: source.label, originPublisher: source.originPublisher, originPublisherTrusted: source.originPublisherTrusted,
    title: source.title, snippet: source.snippet,
  })), publisherFamilyForItem);
  const newsFamily = new Map();
  news.forEach((source, index) => {
    const item = {
      source: source.label, originPublisher: source.originPublisher, originPublisherTrusted: source.originPublisherTrusted,
      title: source.title, snippet: source.snippet,
    };
    newsFamily.set(source, familyOf(item) || publisherFamilyForItem(item) || `label:${index}`);
  });
  const windowEnd = firstSeenAt + ALERT_WINDOW_MS;
  return usable.map((source) => {
    const official = officialSourceFor(source.sourceId, kind);
    // 뉴스 출처는 입장을 명시해야 뒷받침으로 센다. 공식 출처가 올린 사건은 그 자체로 주장이므로
    // 입장이 없으면 supports로 본다(반박은 항상 명시해야 한다).
    const stance = STANCES.has(source.stance) ? source.stance : (source.sourceId ? 'supports' : 'neutral');
    const inWindow = source.publishedAt >= firstSeenAt && source.publishedAt <= windowEnd;
    if (source.sourceId) {
      // 등록되지 않은 sourceId는 공식으로 인정하지 않고 미확인으로 둔다.
      return {
        family: `official:${source.sourceId}`, label: official.labelKo || String(source.label ?? source.sourceId),
        title: String(source.title ?? ''), url: String(source.url ?? ''), publishedAt: source.publishedAt,
        class: official.known ? 'official' : 'unknown', stance, aiExtracted: false, inWindow,
        independent: false, authoritative: official.authoritative,
      };
    }
    const family = newsFamily.get(source);
    return {
      family, label: String(source.label ?? ''), title: String(source.title ?? ''), url: String(source.url ?? ''),
      publishedAt: source.publishedAt, class: outletClassForFamily(family), stance, aiExtracted: source.aiExtracted === true,
      inWindow, independent: false, authoritative: false,
    };
  });
}

const familyName = (family, fallback) => (family.startsWith('official:') ? fallback : publisherNameForFamily(family) || fallback);
const joinNames = (names) => [...new Set(names)].slice(0, 3).join(', ');

/**
 * 경보 하나의 상태를 정한다.
 *
 * @param {{
 *   kind: string,
 *   sources: AlertSourceInput[],
 *   physical?: PhysicalEvidenceInput[],
 *   now: number,
 *   firstSeenAt?: number,
 * }} input firstSeenAt을 주지 않으면 출처 중 가장 이른 발행 시각이다.
 */
export function evaluateAlertState({ kind, sources, physical = [], now, firstSeenAt }) {
  const times = (Array.isArray(sources) ? sources : []).map((source) => source?.publishedAt).filter((t) => finiteTime(t) && t <= now);
  const first = finiteTime(firstSeenAt) ? Math.min(firstSeenAt, ...times) : (times.length ? Math.min(...times) : now);
  const evaluated = normalizeSources(sources, kind, now, first);
  const inWindow = evaluated.filter((source) => source.inWindow);

  // 뒷받침: 명시적으로 supports이고, 당사자·미확인이 아닌 출처의 서로 다른 계열.
  const countable = (source) => source.class !== 'party' && source.class !== 'unknown';
  const supportOf = (source) => source.stance === 'supports' && countable(source)
    && (source.class !== 'official' || source.authoritative);
  const supportFamilies = new Map();
  for (const source of inWindow) if (supportOf(source) && !supportFamilies.has(source.family)) supportFamilies.set(source.family, source);
  for (const source of evaluated) source.independent = supportFamilies.get(source.family) === source;

  const supportList = [...supportFamilies.values()];
  const tier1Families = supportList.filter((source) => isTier1(source.class));
  const officialSupport = supportList.find((source) => source.class === 'official');

  // 반박: 독립 계열 기준. 약한 반박(1등급·공식 아님)은 상태를 바꾸지 않고 '논쟁' 표시만 남긴다.
  const contraFamilies = new Map();
  for (const source of inWindow) {
    if (source.stance === 'contradicts' && countable(source) && !contraFamilies.has(source.family)) contraFamilies.set(source.family, source);
  }
  const contraList = [...contraFamilies.values()];
  const strongContra = contraList.filter((source) => isTier1(source.class) || (source.class === 'official' && source.authoritative));

  const partySources = inWindow.filter((source) => source.class === 'party' && source.stance === 'supports');
  const unknownSources = inWindow.filter((source) => source.class === 'unknown' && source.stance === 'supports');
  const physicalMatches = (Array.isArray(physical) ? physical : []).filter((entry) => entry?.result === 'match').length;

  const independentFamilies = supportList.length;
  const counts = {
    independentFamilies, tier1Families: tier1Families.length, contradictingFamilies: contraList.length,
    partySources: partySources.length, unknownSources: unknownSources.length, physicalMatches,
  };
  const outcome = (status, ruleId, reasonKo, extra = {}) => ({ status, ruleId, reasonKo, disputed: false, counts, firstSeenAt: first, sources: evaluated, ...extra });
  const windowLabel = '72시간 안';

  let result;
  if (strongContra.length >= 1 && independentFamilies < 2) {
    const names = joinNames(strongContra.map((source) => familyName(source.family, source.label)));
    result = outcome('contradicted', ALERT_RULES.contra, `반대 보도 ${contraList.length}곳 (${names})`);
  } else if (officialSupport) {
    result = outcome('confirmed', ALERT_RULES.confirmOfficial, `공식 1차: ${officialSupport.label}`);
  } else if (independentFamilies >= 2) {
    const tier = tier1Families.length > 0 ? ' · 1등급 포함' : '';
    result = outcome('confirmed', ALERT_RULES.confirm2Fam, `독립 ${independentFamilies}곳${tier} · ${windowLabel}`);
  } else if (independentFamilies === 1 && tier1Families.length === 1) {
    result = outcome('likely', ALERT_RULES.likelyTier1, '1등급 1곳 (재확인 대기)');
  } else if (independentFamilies === 1 && physicalMatches >= 1) {
    result = outcome('likely', ALERT_RULES.likelyPhys, `보도 1곳 + 물리 근거 ${physicalMatches}건`);
  } else if (independentFamilies === 1) {
    result = outcome('single', ALERT_RULES.single, '단독 보도 · 근거 보강 대기');
  } else if (unknownSources.length > 0) {
    // 계열을 알 수 없는 출처는 몇 곳이든 단독으로만 센다.
    result = outcome('single', ALERT_RULES.single, '출처 계열을 확인할 수 없어 단독으로 처리 · 근거 보강 대기');
  } else if (partySources.length > 0) {
    result = outcome('party-only', ALERT_RULES.party, '국영·당사자 발표뿐 · 독립 보도 없음');
  } else {
    result = outcome('expired', ALERT_RULES.noEvidence, '쓸 수 있는 출처가 없음');
  }

  // 만료: 창이 지났고 아직 단독·당사자 주장이면 보강 없이 끝난 것이다.
  if ((result.status === 'single' || result.status === 'party-only') && now - first > ALERT_WINDOW_MS) {
    result = outcome('expired', ALERT_RULES.expire, '72시간 안에 보강 없음');
  }
  // 논쟁: 반박이 있는데 상태가 반박됨으로 내려가지 않은 경우(지지 독립 계열 2곳 이상 등).
  result.disputed = contraList.length > 0 && result.status !== 'contradicted';
  return result;
}
