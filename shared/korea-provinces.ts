/**
 * Korean 시도 (province) codes and the names agencies use for them. Pure and import-free.
 *
 * The code is the ISO 3166-2:KR suffix, so the boundary file (public/data/korea-provinces.geojson, built from
 * Natural Earth) joins on it. 전남광주통합특별시 (merged in 2026) is one province: it takes the 전남 code `46` and
 * absorbs 광주 (`29`), so `29` never appears and the old names 광주, 광주광역시, 전남 and 전라남도 all land on `46`.
 *
 * `resolveAreas` is for the area lists in KMA warnings and AirKorea alerts. A name it cannot place is returned
 * as unmapped instead of being guessed: the caller keeps it as "location unknown".
 */

export interface KoreaProvince {
  readonly code: string;
  /** The official name in 2026. */
  readonly name: string;
  /** The short form agencies use (서울, 충북). */
  readonly short: string;
}

export const KOREA_PROVINCES: readonly KoreaProvince[] = [
  { code: '11', name: '서울특별시', short: '서울' },
  { code: '26', name: '부산광역시', short: '부산' },
  { code: '27', name: '대구광역시', short: '대구' },
  { code: '28', name: '인천광역시', short: '인천' },
  { code: '30', name: '대전광역시', short: '대전' },
  { code: '31', name: '울산광역시', short: '울산' },
  { code: '50', name: '세종특별자치시', short: '세종' },
  { code: '41', name: '경기도', short: '경기' },
  { code: '42', name: '강원특별자치도', short: '강원' },
  { code: '43', name: '충청북도', short: '충북' },
  { code: '44', name: '충청남도', short: '충남' },
  { code: '45', name: '전북특별자치도', short: '전북' },
  { code: '46', name: '전남광주통합특별시', short: '전남광주' },
  { code: '47', name: '경상북도', short: '경북' },
  { code: '48', name: '경상남도', short: '경남' },
  { code: '49', name: '제주특별자치도', short: '제주' },
];

/** Every spelling that points at a province, old and new. */
const EXTRA_ALIASES: Readonly<Record<string, readonly string[]>> = {
  '11': ['서울시'],
  '50': ['세종시'],
  '41': [],
  '42': ['강원도'],
  '45': ['전라북도'],
  // 광주 and 전남 were two provinces until 2026; both names now mean the merged one.
  '46': ['광주', '광주광역시', '전남', '전라남도', '전남광주특별시', '전남광주통합시'],
  '49': ['제주도', '제주특별자치도'],
};

const ALIAS_TO_CODE: ReadonlyMap<string, string> = new Map(
  KOREA_PROVINCES.flatMap((province) =>
    [province.name, province.short, ...(EXTRA_ALIASES[province.code] ?? [])].map((alias): [string, string] => [alias, province.code])),
);

/** Longest first, so 제주특별자치도 is tried before 제주. */
const ALIASES_LONGEST_FIRST = [...ALIAS_TO_CODE.keys()].sort((a, b) => b.length - a.length);

/** Islands the agencies name instead of a province; each belongs wholly to one. */
const NAMED_PLACES: Readonly<Record<string, string>> = {
  '울릉도.독도': '47',
  '울릉도·독도': '47',
  '울릉도,독도': '47',
  '울릉도': '47',
  '독도': '47',
  '서해5도': '28',
};

/**
 * What may follow a province name in a KMA land zone: 강원북부산지, 경기남부, 경북남동산지, 제주도산지.
 * A name that mentions the sea is never matched: an 앞바다 or 먼바다 zone is not a province.
 */
const LAND_ZONE_TAIL = /^(?:북동|북서|남동|남서|북|남|동|서|중)?(?:부|영동|영서|내륙|산지|평야|평지|해안)(?:[가-힣]{0,4})$/;
const SEA_WORD = /바다|해상|해역|만$/;

const squash = (name: string): string => name.replace(/\s+/g, '');

/** The province code a name stands for, or null when it is not a province name or land zone of one. */
export function provinceCodeOf(rawName: string): string | null {
  const name = squash(rawName);
  if (!name) return null;
  const direct = ALIAS_TO_CODE.get(name) ?? NAMED_PLACES[name];
  if (direct) return direct;
  if (SEA_WORD.test(name)) return null;
  for (const alias of ALIASES_LONGEST_FIRST) {
    if (name.startsWith(alias) && LAND_ZONE_TAIL.test(name.slice(alias.length))) return ALIAS_TO_CODE.get(alias) ?? null;
  }
  return null;
}

export function provinceName(code: string): string {
  return KOREA_PROVINCES.find((province) => province.code === code)?.name ?? '';
}

/** Splits at commas outside brackets: `제주도앞바다(제주도동부앞바다, 제주도서부앞바다), 서해5도`. */
export function splitAreaList(text: string): string[] {
  const parts: string[] = [];
  let depth = 0;
  let current = '';
  for (const char of text) {
    if (char === '(' || char === '（') depth += 1;
    if (char === ')' || char === '）') depth = Math.max(0, depth - 1);
    if ((char === ',' || char === '，') && depth === 0) {
      parts.push(current);
      current = '';
    } else {
      current += char;
    }
  }
  parts.push(current);
  return parts.map((part) => part.trim()).filter(Boolean);
}

export interface ResolvedAreas {
  /** Province codes, sorted and without repeats. */
  readonly provinces: string[];
  /** Entries no province could be found for, as the agency wrote them. */
  readonly unmapped: string[];
}

/**
 * Places a list of agency area names. `경기도(포천, 연천)` is a province with its places listed: the province
 * counts and the places are not looked at. A group that is not a province (`제주도앞바다(제주도동부앞바다)`) is
 * tried place by place and, if none is a province, is reported unmapped under the group name.
 */
export function resolveAreas(entries: readonly string[]): ResolvedAreas {
  const provinces = new Set<string>();
  const unmapped: string[] = [];
  for (const entry of entries) {
    const open = entry.search(/[(（]/);
    const head = (open === -1 ? entry : entry.slice(0, open)).trim();
    const code = provinceCodeOf(head);
    if (code) {
      provinces.add(code);
      continue;
    }
    const inner = open === -1 ? [] : splitAreaList(entry.slice(open + 1).replace(/[)）]\s*$/, ''));
    const innerCodes = inner.map(provinceCodeOf).filter((value): value is string => value !== null);
    if (innerCodes.length > 0) {
      for (const innerCode of innerCodes) provinces.add(innerCode);
      if (innerCodes.length < inner.length) unmapped.push(head || entry);
    } else {
      unmapped.push(head || entry);
    }
  }
  return { provinces: [...provinces].sort(), unmapped };
}
