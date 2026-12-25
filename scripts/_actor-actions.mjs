// Actions by states other than the US that name a foreign target, from sources
// the personal collector may read without a key:
//
//   JP/CN/RU  OpenSanctions per-dataset target tables (CC BY-NC 4.0, non-commercial use):
//             Japan MOF asset-freeze list, Japan METI Russia export-prohibition list,
//             China countermeasure / export-control / unreliable-entity lists,
//             Russia's entry bans on US citizens (mid.ru)
//   GB        UK Trade Remedies Authority announcements (GOV.UK search API)
//   JP        Japan MOF customs notices: anti-dumping and countervailing decisions (RSS)
//   EU        Council restrictive-measures acts (Publications Office SPARQL)
//
// A target is only ever a country the source text names. A source that names no
// country produces no link. Original-language titles stay as the evidence.

import { CHROME_UA } from './_seed-utils.mjs';
import { readResponseLimited } from './_sema-sanctions.mjs';
import { findCountries, leadingCountry } from './_country-names-i18n.mjs';

export const DAY = 86_400_000;
export const OPEN_SANCTIONS_BASE = 'https://data.opensanctions.org/datasets/latest';
export const UK_TRA_API = 'https://www.gov.uk/api/search.json?filter_organisations=trade-remedies-authority&count=100'
  + '&order=-public_timestamp&fields=title&fields=description&fields=public_timestamp&fields=link&fields=format';
export const JP_MOF_RSS = 'https://www.mof.go.jp/news.rss';
export const UK_TRA_SOURCE = 'UK Trade Remedies Authority (GOV.UK)';
export const JP_MOF_SOURCE = '財務省 関税・外為 お知らせ (Japan MOF)';
export const EU_ACTS_SOURCE = 'EU Official Journal (EUR-Lex)';

const iso2 = (value) => (typeof value === 'string' && /^[A-Z]{2}$/.test(value) && value !== 'XX' ? value : null);
const clean = (value) => String(value ?? '').replace(/\s+/g, ' ').trim();
const decode = (value) => clean(String(value ?? '')
  .replace(/<!\[CDATA\[|\]\]>/g, '').replace(/&lt;/g, '<').replace(/&gt;/g, '>').replace(/&quot;/g, '"').replace(/&apos;/g, "'")
  .replace(/&#(\d+);/g, (_, n) => String.fromCodePoint(Number(n))).replace(/&amp;/g, '&'));

/** RFC 4180 table parser (the OpenSanctions export quotes every field and embeds newlines). */
export function parseCsv(text) {
  const rows = [];
  let row = [];
  let cell = '';
  let quoted = false;
  const source = String(text);
  for (let i = 0; i < source.length; i++) {
    const char = source[i];
    if (quoted) {
      if (char !== '"') cell += char;
      else if (source[i + 1] === '"') { cell += '"'; i++; } else quoted = false;
    } else if (char === '"') quoted = true;
    else if (char === ',') { row.push(cell); cell = ''; } else if (char === '\n') { row.push(cell); rows.push(row); row = []; cell = ''; } else if (char !== '\r') cell += char;
  }
  if (cell || row.length) { row.push(cell); rows.push(row); }
  const [header, ...body] = rows;
  return body.filter((values) => values.length === header.length)
    .map((values) => Object.fromEntries(header.map((name, index) => [name, values[index]])));
}

// ── OpenSanctions target tables ──────────────────────────────────────────────

// Regime states named in the Japanese programme text of the MOF and METI lists.
const JP_REGIME_STATES = [
  ['ロシア', 'RU'], ['ベラルーシ', 'BY'], ['北朝鮮', 'KP'], ['朝鮮民主主義人民共和国', 'KP'], ['イラン', 'IR'], ['ミャンマー', 'MM'],
  ['シリア', 'SY'], ['リビア', 'LY'], ['イラク', 'IQ'], ['アフガニスタン', 'AF'], ['スーダン', 'SD'], ['ソマリア', 'SO'],
  ['イエメン', 'YE'], ['コンゴ民主共和国', 'CD'], ['中央アフリカ', 'CF'], ['ハイチ', 'HT'], ['クリミア', 'UA'], ['ウクライナ', 'UA'],
];
// The Chinese table tags each entry with one dated segment per list ("UEL - 2025-10-09;List of Export Controls - 2026-02-24").
// A segment carrying Chinese text is a suspension or amendment note, not a listing.
const CN_LISTS = {
  UEL: 'Unreliable Entity List', AFSL: 'Anti-Foreign Sanctions Law countermeasure', 'List of Export Controls': 'Export control list',
  'List of Targets of Countermeasures': 'Countermeasure target list', 'Export Control Watch List': 'Export control watch list',
};
const CJK = /[㐀-鿿]/;
export function chineseListings(sanction) {
  return clean(sanction).split(';').flatMap((segment) => {
    const match = /^(.+?) - (\d{4}-\d{2}-\d{2})$/.exec(clean(segment));
    const at = match ? Date.parse(`${match[2]}T00:00:00Z`) : NaN;
    return match && !CJK.test(segment) && Number.isFinite(at) ? [{ name: CN_LISTS[match[1]] ?? match[1].slice(0, 60), at }] : [];
  });
}
// A single first-seen day holding a quarter of a list is the initial load or a re-import, not new designations.
const BULK_DAY_SHARE = 0.25;
const BULK_DAY_MIN = 100;

/** States a Japanese programme text is aimed at. "…以外の国" (countries other than…) names none. */
export function japaneseRegimeStates(text) {
  const value = clean(text);
  if (!value || value.includes('以外の国')) return [];
  const found = JP_REGIME_STATES.filter(([name]) => value.includes(name)).map(([, code]) => code);
  const states = [...new Set(found)];
  return states.length > 1 ? states.filter((code) => code !== 'UA') : states;
}

function entryDate(value) {
  const at = Date.parse(`${clean(value).slice(0, 19)}Z`);
  return Number.isFinite(at) ? at : 0;
}

/**
 * Parse one OpenSanctions `targets.simple.csv`. `first_seen` is the day the
 * source list first showed the entry; a day that holds a quarter of the list is
 * discarded as a bulk load. Chinese lists carry their own dated programme tag.
 */
export function parseOpenSanctions(csv, dataset) {
  const rows = parseCsv(csv);
  const perDay = new Map();
  for (const row of rows) {
    const day = Math.floor(entryDate(row.first_seen) / DAY);
    perDay.set(day, (perDay.get(day) ?? 0) + 1);
  }
  const bulk = (at) => (perDay.get(Math.floor(at / DAY)) ?? 0) > Math.max(BULK_DAY_MIN, rows.length * BULK_DAY_SHARE);
  const entries = [];
  let publishedAt = 0;
  for (const row of rows) {
    const id = clean(row.id);
    publishedAt = Math.max(publishedAt, entryDate(row.last_seen));
    if (!id) continue;
    const sanction = clean(row.sanctions);
    const seen = entryDate(row.first_seen);
    const listedAt = seen && !bulk(seen) ? seen : 0;
    const countries = [...new Set(clean(row.countries).split(/[;,]/).map((code) => iso2(code.trim().toUpperCase())).filter(Boolean))];
    let state = null;
    let excluded = null;
    let regime = dataset.regime ?? 'listing';
    if (dataset.name === 'jp_mof_sanctions' || dataset.name === 'jp_meti_ru') {
      const states = japaneseRegimeStates(sanction);
      if (states.length === 1) state = states[0];
      else if (states.length > 1) countries.splice(0, countries.length, ...states);
      else if (sanction.includes('ウクライナ')) excluded = 'UA';
      regime = clean(sanction.split(' - ')[0]).slice(0, 60) || regime;
    } else if (dataset.name === 'cn_sanctions') {
      // China dates every listing itself; first-seen only says when OpenSanctions typed it in.
      const listings = chineseListings(sanction);
      for (const listing of listings) {
        entries.push({ id: `${id}:${listing.name}`, listedAt: listing.at, regime: listing.name, state, excluded, countries, url: '' });
      }
      if (!listings.length) entries.push({ id, listedAt: 0, regime, state, excluded, countries, url: '' });
      continue;
    }
    entries.push({ id, listedAt, regime, state, excluded, countries, url: '' });
  }
  return { publishedAt, entries };
}

export const OPEN_SANCTIONS_LISTS = Object.freeze({
  JP: { actor: 'JP', dataset: 'jp_mof_sanctions', regime: 'Japan asset freeze', source: '財務省 外為法 制裁対象者 (Japan MOF, via OpenSanctions)' },
  JE: { actor: 'JP', dataset: 'jp_meti_ru', regime: 'Japan export prohibition', source: '経済産業省 ロシア関連 輸出禁止対象 (Japan METI, via OpenSanctions)' },
  CN: { actor: 'CN', dataset: 'cn_sanctions', regime: 'China countermeasures', source: 'China countermeasure and export-control lists (OpenSanctions research)' },
  RU: { actor: 'RU', dataset: 'ru_mfa_sanctions', regime: 'Entry ban on US citizens', source: 'Russian MFA entry bans (mid.ru, via OpenSanctions)' },
});

export const openSanctionsUrl = (key) => `${OPEN_SANCTIONS_BASE}/${OPEN_SANCTIONS_LISTS[key].dataset}/targets.simple.csv`;
export const openSanctionsPage = (key) => `https://www.opensanctions.org/datasets/${OPEN_SANCTIONS_LISTS[key].dataset}/`;
export const parseOpenSanctionsList = (key, csv) => ({
  list: key, ...parseOpenSanctions(csv, { name: OPEN_SANCTIONS_LISTS[key].dataset, regime: OPEN_SANCTIONS_LISTS[key].regime }),
});

export async function fetchOpenSanctions(key, { fetchFn = globalThis.fetch } = {}) {
  const response = await fetchFn(openSanctionsUrl(key), {
    headers: { Accept: 'text/csv,*/*', 'User-Agent': 'personal-data-client/1.0' },
    redirect: 'follow', signal: AbortSignal.timeout(120_000),
  });
  if (!response.ok) throw new Error(`HTTP ${response.status}`);
  const { text } = await readResponseLimited(response, 16 * 1024 * 1024);
  const parsed = parseOpenSanctionsList(key, text);
  if (parsed.entries.length < 100) throw new Error('LIST_TOO_SMALL');
  return parsed;
}

// ── UK Trade Remedies Authority ──────────────────────────────────────────────

const TRA_SKIP = /\b(?:board|minutes|evaluation|trends monitor|register of|annual report|consultation|guidance|statistics|framework|vacanc|appointment)\b/i;
const TRA_STAGES = [
  ['imposed', 12, /\b(?:new (?:anti-dumping |anti-subsidy |safeguard )?(?:measure|duty) imposed|(?:measure|duty|duties) imposed|imposes?|imposed|extends?|extended|continu(?:es|ed))\b/i],
  ['proposed', 5, /\b(?:proposes?|proposed|recommends?|recommended|provisional)\b/i],
  ['initiation', 4, /\b(?:investigat\w*|initiat\w*|reviews?|launches?|examin\w*)\b/i],
];

/** gov.uk search API results to measure items. A TRA story that names no foreign country is not an action. */
export function parseUkTra(body, now) {
  const items = [];
  for (const row of Array.isArray(body?.results) ? body.results : []) {
    const title = decode(row.title);
    const at = Date.parse(row.public_timestamp ?? '');
    const link = typeof row.link === 'string' && row.link.startsWith('/') ? `https://www.gov.uk${row.link}` : '';
    if (!title || !link || !Number.isFinite(at) || at > now || TRA_SKIP.test(title)) continue;
    if (!['news_story', 'press_release', 'notice', 'case'].includes(row.format) && !/^\/government\/news\//.test(row.link)) continue;
    const description = decode(row.description);
    const stage = TRA_STAGES.find(([, , pattern]) => pattern.test(title));
    if (!stage || !/\b(?:dumping|subsid|duty|duties|measure|safeguard|import)/i.test(`${title} ${description}`)) continue;
    // The headline names the product, the summary names where it comes from.
    const targets = findCountries(`${title}. ${description}`, 'en').filter((code) => code !== 'GB');
    if (!targets.length) continue;
    items.push({ id: link.slice(link.lastIndexOf('/') + 1), actor: 'GB', source: UK_TRA_SOURCE, at, title: title.slice(0, 320), targets, stage: stage[0], points: stage[1], url: link });
  }
  return items.sort((a, b) => b.at - a.at || a.id.localeCompare(b.id, 'en'));
}

export async function fetchUkTra(now, { fetchFn = globalThis.fetch } = {}) {
  const response = await fetchFn(UK_TRA_API, {
    headers: { Accept: 'application/json', 'User-Agent': 'personal-data-client/1.0' },
    redirect: 'error', signal: AbortSignal.timeout(30_000),
  });
  if (!response.ok) throw new Error(`HTTP ${response.status}`);
  const body = JSON.parse((await readResponseLimited(response, 4 * 1024 * 1024)).text);
  if (!Array.isArray(body?.results)) throw new Error('INVALID_GOVUK_RESPONSE');
  return parseUkTra(body, now);
}

// ── Japan MOF customs notices ────────────────────────────────────────────────

const JP_DUTY = /(不当廉売関税|相殺関税)/;
const JP_STAGES = [
  ['extended', 8, /課税(?:期間)?の延長を決定/],
  ['imposed', 12, /課税を決定/],
  ['provisional', 5, /仮の(?:課税|決定)/],
  ['initiation', 4, /(?:調査|見直し調査|再調査)を(?:開始|行う|します)|調査の開始/],
];
const JP_ORIGIN_SEPARATOR = /^(?:及び|並びに|、|並びに)/;

/** Origin countries of a Japanese duty heading: "大韓民国産及び中華人民共和国産…に対する…関税". */
export function japaneseDutyOrigins(title) {
  const text = clean(title);
  const origins = [];
  let rest = text;
  for (;;) {
    rest = rest.replace(JP_ORIGIN_SEPARATOR, '');
    const match = leadingCountry(rest, 'ja');
    if (!match || rest[match.length] !== '産') break;
    origins.push(match.code);
    rest = rest.slice(match.length + 1);
  }
  return [...new Set(origins)];
}

/** MOF news RSS items to duty decisions. Notices that terminate or revoke a duty are not actions against a target. */
export function parseJpMofRss(xml, now) {
  const items = [];
  for (const chunk of String(xml).split(/<item[ >]/).slice(1)) {
    const tag = (name) => {
      const match = new RegExp(`<${name}[^>]*>([\\s\\S]*?)</${name}>`).exec(chunk);
      return match ? decode(match[1]) : '';
    };
    const title = tag('title');
    const link = tag('link');
    const at = Date.parse(tag('pubDate'));
    if (!title || !Number.isFinite(at) || at > now || !JP_DUTY.test(title) || /(?:廃止|終了|終結|撤廃|取消|免除)/.test(title)) continue;
    const stage = JP_STAGES.find(([, , pattern]) => pattern.test(title));
    const targets = japaneseDutyOrigins(title).filter((code) => code !== 'JP');
    if (!stage || !targets.length) continue;
    let url = '';
    try {
      const parsed = new URL(link);
      url = parsed.origin === 'https://www.mof.go.jp' ? parsed.href : '';
    } catch { /* no usable link */ }
    if (!url) continue;
    items.push({ id: url.slice(url.lastIndexOf('/') + 1).replace(/\.html$/, ''), actor: 'JP', source: JP_MOF_SOURCE, at, title: title.slice(0, 320), targets, stage: stage[0], points: stage[1], url });
  }
  return items.sort((a, b) => b.at - a.at || a.id.localeCompare(b.id, 'en'));
}

export async function fetchJpMof(now, { fetchFn = globalThis.fetch } = {}) {
  const response = await fetchFn(JP_MOF_RSS, {
    headers: { Accept: 'application/rss+xml,application/xml,*/*', 'User-Agent': 'personal-data-client/1.0' },
    redirect: 'error', signal: AbortSignal.timeout(30_000),
  });
  if (!response.ok) throw new Error(`HTTP ${response.status}`);
  const { text } = await readResponseLimited(response, 4 * 1024 * 1024);
  if (!text.includes('<item')) throw new Error('INVALID_RSS_RESPONSE');
  return parseJpMofRss(text, now);
}

// ── EU Council restrictive-measures acts ─────────────────────────────────────

// These regimes protect the named state; its name in a title is not a target.
const EU_PROTECTED_STATES = new Set(['UA', 'MD']);

export function restrictiveMeasuresQuery(now, days = 45) {
  const from = new Date(now - days * DAY).toISOString().slice(0, 10);
  return `PREFIX cdm: <http://publications.europa.eu/ontology/cdm#>
PREFIX xsd: <http://www.w3.org/2001/XMLSchema#>
SELECT ?date ?celex ?title WHERE {
 ?work cdm:work_date_document ?date .
 ?work cdm:resource_legal_id_celex ?celex .
 ?exp cdm:expression_belongs_to_work ?work ; cdm:expression_title ?title ;
      cdm:expression_uses_language <http://publications.europa.eu/resource/authority/language/ENG> .
 FILTER(?date >= "${from}"^^xsd:date && regex(str(?title), "^Council .*concerning restrictive measures", "i"))
} ORDER BY DESC(?date) LIMIT 200`;
}

/** Council decisions and regulations whose title names the state the regime is aimed at. */
export function parseRestrictiveMeasures(bindings, now) {
  const items = new Map();
  for (const row of bindings ?? []) {
    const title = decode(row.title?.value);
    const celex = decode(row.celex?.value);
    const at = Date.parse(row.date?.value ?? '');
    if (!title || !/^3\d{4}[DR]\d{4}$/.test(celex) || !Number.isFinite(at) || at > now) continue;
    const tail = title.slice(title.search(/restrictive measures/i));
    const targets = findCountries(tail, 'en').filter((code) => !EU_PROTECTED_STATES.has(code) && code !== 'US' && code !== 'GB');
    if (!targets.length) continue;
    const day = new Date(at).toISOString().slice(0, 10);
    // The decision and the regulation that implement one step share a day and a regime.
    const key = `${targets.join('+')}:${day}`;
    const existing = items.get(key);
    if (existing && /^Council Regulation/.test(existing.title) === /^Council Regulation/.test(title)) continue;
    if (!existing || /^Council Regulation/.test(title)) {
      items.set(key, { celex, at, title: title.slice(0, 320), targets, eventId: `eu-cfsp:${key}`, url: `https://eur-lex.europa.eu/legal-content/EN/TXT/?uri=CELEX:${celex}` });
    }
  }
  return [...items.values()].sort((a, b) => b.at - a.at || a.celex.localeCompare(b.celex, 'en'));
}

export async function fetchRestrictiveMeasures(now, { fetchFn = globalThis.fetch } = {}) {
  const url = new URL('https://publications.europa.eu/webapi/rdf/sparql');
  url.searchParams.set('query', restrictiveMeasuresQuery(now));
  const response = await fetchFn(url, {
    headers: { Accept: 'application/sparql-results+json', 'User-Agent': CHROME_UA },
    redirect: 'error', signal: AbortSignal.timeout(90_000),
  });
  if (!response.ok) throw new Error(`HTTP ${response.status}`);
  const body = JSON.parse((await readResponseLimited(response, 8 * 1024 * 1024)).text);
  if (!Array.isArray(body?.results?.bindings)) throw new Error('INVALID_SPARQL_RESPONSE');
  return parseRestrictiveMeasures(body.results.bindings, now);
}
