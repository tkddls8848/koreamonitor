/**
 * 경보용 지명 사전: 기사 제목·요약에 나온 도시·지역 이름을 좌표로 바꾼다. 네트워크도 유료 지오코더도 쓰지 않는다.
 *
 * 자료: scripts/data/outbreak-places.json — GeoNames(geonames.org)의 인구 10만 이상 도시와 1단계 행정구역(CC BY 4.0).
 * 출처 표기 의무가 있어 화면 바닥글에 표기한다. 라이선스 기록: docs/source-terms.md.
 *
 * 정밀도(스펙 3.2): 행정구역 이름이면 'region', 도시 이름이면 'city'. 이 자료에는 종류 열이 없어 이름으로 가린다.
 * 행정구역 접미어(Oblast·Province 등)가 있거나, 같은 나라에 '<이름> Oblast'처럼 접미어 형제가 있거나,
 * 이름에 ' and '가 들어 있으면 region으로 본다. 나머지는 city다. 이름이 행정구역과 도시에 모두 쓰이는
 * 곳(Irkutsk)은 city로 남는다. 좌표는 행정 중심지 기준이다.
 *
 * 실패-닫힘: 한 기사가 서로 다른 좌표의 지명을 둘 이상 말하면 어느 쪽 이야기인지 모르므로 null(국가 중심점 유지)이다.
 * 이름 안의 이름("West Virginia"의 "Virginia")은 세지 않는다. 대소문자를 구분하고 단어 경계에서만 맞춘다.
 * 수도 이름이 정부의 대리어로 쓰인 경우("Moscow says", "Kyiv warned")는 장소가 아니라 말하는 쪽이므로 세지 않는다.
 * 한국어 본문은 아래 KO_NAMES의 한국어 표기로만 맞춘다(분쟁 지역 도시를 우리가 손으로 적은 작은 표).
 */
import places from '../data/outbreak-places.json' with { type: 'json' };

const REGION_SUFFIX = /\s+(?:Oblast|Krai|Kray|Province|Region|Governorate|State|Prefecture|Department|District|County|Territory|Republic|Autonomous Okrug|Okrug|Area)$/;
// 도시 이름 바로 뒤에 말하는 동사가 오면 그 도시의 정부를 뜻한다("Moscow says"). 장소가 아니다.
const SPEAKER = /^(?:['’]s)?\s+(?:says|said|claims|claimed|warns|warned|denies|denied|accuses|accused|announces|announced|insists|insisted|vows|vowed|urges|urged|confirms|confirmed|rejects|rejected|responds|responded|threatens|threatened|calls|called|reports|reported|expels|expelled|summons|summoned)\b/;
const stripMarks = (value) => value.normalize('NFKD').replace(/\p{Diacritic}/gu, '');

/** ISO2 → 한국어 표기로 맞출 수 있는 도시. 키는 사전의 영어 이름과 같아야 한다(테스트가 확인한다). */
export const KO_NAMES = Object.freeze({
  UA: { Kyiv: '키이우', Kharkiv: '하르키우', Odesa: '오데사', Dnipro: '드니프로', Zaporizhzhia: '자포리자', Lviv: '리비우', Kherson: '헤르손', Mykolaiv: '미콜라이우', Sumy: '수미', Donetsk: '도네츠크', Luhansk: '루한스크', Mariupol: '마리우폴', Poltava: '폴타바', Chernihiv: '체르니히우' },
  RU: { Moscow: '모스크바', Belgorod: '벨고로드', Kursk: '쿠르스크', Bryansk: '브랸스크', 'Saint Petersburg': '상트페테르부르크', Voronezh: '보로네시', Novorossiysk: '노보로시스크' },
  IL: { 'Tel Aviv': '텔아비브', Jerusalem: '예루살렘', Haifa: '하이파', Beersheba: '베르셰바' },
  PS: { Gaza: '가자', Rafah: '라파', 'Khan Yunis': '칸유니스', Nablus: '나블루스' },
  LB: { Beirut: '베이루트', Tyre: '티레', Sidon: '시돈' },
  SY: { Damascus: '다마스쿠스', Aleppo: '알레포', Idlib: '이들리브', Homs: '홈스' },
  IQ: { Baghdad: '바그다드', Mosul: '모술' },
  IR: { Tehran: '테헤란', Isfahan: '이스파한', Tabriz: '타브리즈', 'Bandar Abbas': '반다르아바스' },
  YE: { Sanaa: '사나', Aden: '아덴' },
  SD: { Khartoum: '하르툼', Omdurman: '옴두르만', 'El Fasher': '엘파셰르' },
  MM: { Yangon: '양곤', Mandalay: '만달레이' },
  KP: { Pyongyang: '평양' },
  TW: { Taipei: '타이베이' },
  KR: { Seoul: '서울', Busan: '부산' },
  CN: { Beijing: '베이징', Shanghai: '상하이' },
});

const compiled = new Map();
const boundary = (name) => new RegExp(`(?<![\\p{L}\\p{N}])${name.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}(?![\\p{L}\\p{N}])`, 'gu');

/** 나라 하나의 이름 목록을 한 번만 준비한다. 사전의 긴 이름이 앞에 온다. */
function entriesFor(iso2) {
  let entries = compiled.get(iso2);
  if (entries) return entries;
  const rows = Array.isArray(places[iso2]) ? places[iso2] : [];
  const names = new Set(rows.map(([name]) => name));
  const regions = new Set();
  for (const [name] of rows) {
    if (REGION_SUFFIX.test(name) || / and /.test(name)) regions.add(name);
    const stripped = name.replace(REGION_SUFFIX, '');
    if (stripped !== name && names.has(stripped)) regions.add(stripped);
  }
  entries = rows.map(([name, lat, lon]) => {
    const plain = stripMarks(name);
    return { name, plain, lat, lon, precision: regions.has(name) ? 'region' : 'city', re: boundary(plain), ko: KO_NAMES[iso2]?.[name] ?? '' };
  });
  compiled.set(iso2, entries);
  return entries;
}

/**
 * 본문에서 이 나라의 지명 하나를 찾는다.
 * @param {string} iso2 나라 코드(이 나라 사전에서만 찾는다)
 * @param {string} text 영어·한국어 본문
 * @returns {{ name: string, nameEn: string, lat: number, lon: number, precision: 'city' | 'region' } | null}
 */
export function findPlace(iso2, text) {
  if (!/^[A-Z]{2}$/.test(iso2 ?? '') || typeof text !== 'string' || !text) return null;
  const plainText = stripMarks(text);
  const spans = [];
  let found = null;
  for (const entry of entriesFor(iso2)) {
    const hits = [];
    if (plainText.includes(entry.plain)) {
      entry.re.lastIndex = 0;
      for (const { index } of plainText.matchAll(entry.re)) {
        if (!SPEAKER.test(plainText.slice(index + entry.plain.length, index + entry.plain.length + 24))) hits.push([index, index + entry.plain.length]);
      }
    }
    if (entry.ko) {
      let from = text.indexOf(entry.ko);
      while (from >= 0) {
        hits.push([-from - 1, -from - 1 - entry.ko.length]); // 한국어 일치는 겹침 검사에서 제외하려 음수 구간으로 둔다.
        from = text.indexOf(entry.ko, from + entry.ko.length);
      }
    }
    for (const [start, end] of hits) {
      if (start >= 0 && spans.some(([s, e]) => start >= s && end <= e)) continue;
      if (start >= 0) spans.push([start, end]);
      if (!found) found = entry;
      else if (found.lat !== entry.lat || found.lon !== entry.lon) return null;
    }
  }
  return found && { name: found.ko || found.name, nameEn: found.name, lat: found.lat, lon: found.lon, precision: found.precision };
}
