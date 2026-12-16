// Non-US sanctions designations and trade-defence measures: parsers and builders.
//
// Three keyless official lists feed `policy:global-actions:v1`:
//   EU  Financial Sanctions Files (Commission FSF, regulation publication dates)
//   GB  UK Sanctions List (FCDO, DateDesignated)
//   UN  Security Council consolidated list (LISTED_ON)
// plus EU anti-dumping and countervailing regulations and Council restrictive-
// measures acts from the Publications Office (Cellar) SPARQL endpoint, the UK
// Trade Remedies Authority and Japan MOF duty decisions, and OpenSanctions
// tables for the Japanese, Chinese and Russian lists (see _actor-actions.mjs).
// Tests import this module, not the seeder.
//
// A designation's target is the state the regime is aimed at when the regime is
// country-specific (Iran, Syria, Belarus...). Thematic regimes (cyber, human
// rights, terrorism, chemical weapons) and the Ukraine and Moldova regimes,
// which protect the named state, take the designee's nationality and address
// countries instead. A designation with no resolvable country is counted as
// unattributed and creates no link.

import { createRequire } from 'node:module';
import { CHROME_UA } from './_seed-utils.mjs';
import {
  SEMA_JSON_URL, englishCountryLabel, fetchSemaJson, normalizeName, parseSemaJson, readResponseLimited, semaRecordId,
} from './_sema-sanctions.mjs';
import {
  OPEN_SANCTIONS_LISTS, fetchJpMof, fetchOpenSanctions, fetchRestrictiveMeasures, fetchUkTra, openSanctionsPage,
  openSanctionsUrl, parseOpenSanctionsList,
} from './_actor-actions.mjs';

const require = createRequire(import.meta.url);
const { countryNameToIso2 } = require('../shared/country-name-to-iso2.cjs');

export const GLOBAL_POLICY_KEY = 'policy:global-actions:v1';
export const DAY = 86_400_000;
/** Evidence older than this never contributes to an impact link. */
export const POLICY_WINDOW_DAYS = 30;
/** Keep a margin so a late-published list entry is still picked up. */
export const RETAIN_DAYS = 45;
export const LIST_BYTES = 80 * 1024 * 1024;

export const LISTS = {
  EU: { actor: 'EU', source: 'EU Financial Sanctions Files',
    url: 'https://webgate.ec.europa.eu/fsd/fsf/public/files/xmlFullSanctionsList_1_1/content?token=dG9rZW4tMjAxNw',
    page: 'https://www.sanctionsmap.eu/' },
  GB: { actor: 'GB', source: 'UK Sanctions List (FCDO)',
    url: 'https://sanctionslist.fcdo.gov.uk/docs/UK-Sanctions-List.xml',
    page: 'https://www.gov.uk/government/publications/the-uk-sanctions-list' },
  UN: { actor: 'UN', source: 'UN Security Council consolidated list',
    url: 'https://scsanctions.un.org/resources/xml/en/consolidated.xml',
    page: 'https://main.un.org/securitycouncil/en/content/un-sc-consolidated-list' },
  CA: { actor: 'CA', source: 'Global Affairs Canada', url: SEMA_JSON_URL,
    page: 'https://www.international.gc.ca/world-monde/international_relations-relations_internationales/sanctions/consolidated-consolide.aspx?lang=eng' },
};

// Lists that come from OpenSanctions tables keep the same shape as the official XML lists.
for (const [key, list] of Object.entries(OPEN_SANCTIONS_LISTS)) {
  LISTS[key] = { actor: list.actor, source: list.source, url: openSanctionsUrl(key), page: openSanctionsPage(key) };
}
Object.freeze(LISTS);

export const CELLAR_SPARQL = 'https://publications.europa.eu/webapi/rdf/sparql';
export const EU_TRADE_SOURCE = 'EU Official Journal (EUR-Lex)';

const decode = (value) => String(value ?? '')
  .replace(/&lt;/g, '<').replace(/&gt;/g, '>').replace(/&quot;/g, '"').replace(/&apos;/g, "'")
  .replace(/&#(\d+);/g, (_, n) => String.fromCodePoint(Number(n)))
  .replace(/&#x([0-9a-f]+);/gi, (_, n) => String.fromCodePoint(parseInt(n, 16)))
  .replace(/&amp;/g, '&').replace(/\s+/g, ' ').trim();
const attr = (tag, name) => {
  const match = new RegExp(`\\b${name}="([^"]*)"`).exec(tag);
  return match ? decode(match[1]) : '';
};
const day = (ms) => new Date(ms).toISOString().slice(0, 10);
const iso2 = (value) => (typeof value === 'string' && /^[A-Z]{2}$/.test(value) && value !== 'XX' ? value : null);

/** Country name to ISO-2, tolerating the official long forms the lists use. */
export function resolveCountry(raw) {
  const name = decode(raw);
  if (!name) return null;
  const direct = countryNameToIso2(name);
  if (direct) return iso2(direct);
  if (/people.s republic of china/i.test(name)) return 'CN';
  if (/democratic people.s republic of korea|korea, democratic/i.test(name)) return 'KP';
  return iso2(countryNameToIso2(name.replace(/^(?:the )?(?:republic|state|islamic republic|kingdom) of /i, '')));
}

const EU_PROGRAMME_STATE = {
  IRN: 'IR', SYR: 'SY', BLR: 'BY', PRK: 'KP', AFG: 'AF', MMR: 'MM', RUS: 'RU', RUSDA: 'RU', COD: 'CD', IRQ: 'IQ',
  VEN: 'VE', LBY: 'LY', TUN: 'TN', SDN: 'SD', SDNZ: 'SD', SOM: 'SO', NIC: 'NI', CAF: 'CF', HTI: 'HT', YEM: 'YE',
  SSD: 'SS', GTM: 'GT', GIN: 'GN', MLI: 'ML',
};
const UN_LIST_STATE = {
  DRC: 'CD', Iraq: 'IQ', Libya: 'LY', Somalia: 'SO', CAR: 'CF', Sudan: 'SD', Yemen: 'YE', Haiti: 'HT',
  SouthSudan: 'SS', Taliban: 'AF', DPRK: 'KP', Iran: 'IR', GB: 'GW',
};
// These regimes protect the named state; its own nationals are not their target.
const EU_PROTECTED = { UKR: 'UA' };

/**
 * Canada's list names only the regulation of each row: no nationality, address
 * or country field. Reviewed by hand against every regulation in the 2026-12-10
 * list; a regulation missing here stays unassigned until someone adds it.
 */
export const CA_REGIME_STATE = Object.freeze({
  Belarus: 'BY', China: 'CN', Guatemala: 'GT', Haiti: 'HT', Iran: 'IR', 'Myanmar (Burma)': 'MM', Nicaragua: 'NI',
  Russia: 'RU', 'South Sudan': 'SS', 'Sri Lanka': 'LK', Sudan: 'SD', Syria: 'SY', Venezuela: 'VE', Zimbabwe: 'ZW',
  // These protect the named state; their designees' own country is not published.
  Ukraine: null, Moldova: null,
  // Thematic: JVCFOR, Hamas terrorist attacks, extremist settler violence.
  JVCFOR: null, Hamas: null, Settler: null,
});

/**
 * Canada's consolidated list: one entry per designee and target state, dated by
 * its first listing there. A ship is identified by IMO number, a person by name
 * and date of birth, so a second schedule item is not a second designation.
 */
export function parseCaList(json, lastModified = '') {
  const { records } = parseSemaJson(json);
  const births = new Map(JSON.parse(json).data.map((row) => [
    semaRecordId(String(row.Regulation), String(row.Schedule).trim(), String(row['Item Number']).trim()),
    String(row['Date of Birth']).trim(),
  ]));
  const entries = new Map();
  let publishedAt = 0;
  for (const record of records) {
    const regime = englishCountryLabel(record._regime);
    const state = CA_REGIME_STATE[regime] ?? null;
    const identity = record._identifiers[0] ?? `${normalizeName(record.name) || record.name}|${births.get(record.id) ?? ''}`;
    // Unassigned rows count no country, so they keep their own row identity.
    const key = state ? `${state}|${record.entityType}|${identity}` : record.id;
    const listedAt = Number(record.effectiveAt);
    publishedAt = Math.max(publishedAt, listedAt);
    const prior = entries.get(key);
    if (prior && prior.listedAt <= listedAt) continue;
    entries.set(key, { id: record.id, listedAt, regime, state, excluded: null, countries: [], url: '' });
  }
  // The JSON carries no generation date; the server's Last-Modified is the publication.
  return toList('CA', [...entries.values()], Date.parse(lastModified) || publishedAt);
}

function toList(list, entries, publishedAt) {
  return { list, publishedAt, entries };
}

/** EU Financial Sanctions Files: one entry per sanctionEntity, dated by its first regulation. */
export function parseEuFsf(xml) {
  const generated = Date.parse(/generationDate="([^"]+)"/.exec(xml)?.[1] ?? '');
  const entries = [];
  for (const block of String(xml).split('<sanctionEntity ').slice(1)) {
    const head = block.slice(0, block.indexOf('>'));
    const id = attr(head, 'euReferenceNumber') || attr(head, 'logicalId');
    const regs = [...block.matchAll(/<regulation\b([^>]*)>(?:\s*<publicationUrl>([^<]*)<\/publicationUrl>)?/g)]
      .map(([, tag, url]) => ({ at: Date.parse(attr(tag, 'publicationDate')), programme: attr(tag, 'programme'), url: decode(url) }))
      .filter((reg) => Number.isFinite(reg.at));
    if (!id || !regs.length) continue;
    regs.sort((a, b) => a.at - b.at);
    const [first] = regs;
    // Citizenship and address first; the country of birth only when neither is given.
    const named = (tags) => [...block.matchAll(new RegExp(`<(?:${tags})\\b[^>]*\\bcountryIso2Code="([A-Z]{2})"`, 'g'))]
      .map((match) => iso2(match[1])).filter(Boolean);
    const countries = new Set(named('citizenship|address'));
    if (!countries.size) for (const code of named('birthdate')) countries.add(code);
    entries.push({
      id, listedAt: first.at, regime: first.programme || 'EU', state: EU_PROGRAMME_STATE[first.programme] ?? null,
      excluded: EU_PROTECTED[first.programme] ?? null, countries: [...countries], url: first.url || '',
    });
  }
  return toList('EU', entries, Number.isFinite(generated) ? generated : 0);
}

function ukRegimeState(regime) {
  const name = /^The (.+?) \((?:Sanctions|International Sanctions)\b/.exec(regime)?.[1];
  return name ? resolveCountry(name) : null;
}

/** UK Sanctions List: DateDesignated is the day of first designation. */
export function parseUkList(xml) {
  const generated = /<DateGenerated>(\d\d)\/(\d\d)\/(\d{4})/.exec(xml);
  const entries = [];
  for (const block of String(xml).split('<Designation>').slice(1)) {
    const date = /<DateDesignated>(\d\d)\/(\d\d)\/(\d{4})/.exec(block);
    const id = /<UniqueID>([^<]+)</.exec(block)?.[1]?.trim();
    if (!date || !id) continue;
    const regime = decode(/<RegimeName>([^<]*)</.exec(block)?.[1]);
    const countries = new Set();
    for (const match of block.matchAll(/<(?:AddressCountry|Nationality)>([^<]+)</g)) {
      const code = resolveCountry(match[1]);
      if (code) countries.add(code);
    }
    entries.push({
      id, listedAt: Date.UTC(+date[3], +date[2] - 1, +date[1]), regime: regime.replace(/^The /, '').replace(/ Regulations \d{4}$/, ''),
      state: ukRegimeState(regime), excluded: null, countries: [...countries], url: '',
    });
  }
  return toList('GB', entries, generated ? Date.UTC(+generated[3], +generated[2] - 1, +generated[1]) : 0);
}

/** UN Security Council consolidated list: LISTED_ON is the listing date. */
export function parseUnList(xml) {
  const generated = Date.parse(/dateGenerated="([^"]+)"/.exec(xml)?.[1] ?? '');
  const entries = [];
  for (const [, , block] of String(xml).matchAll(/<(INDIVIDUAL|ENTITY)>([\s\S]*?)<\/\1>/g)) {
    const listed = Date.parse(/<LISTED_ON>([^<]+)</.exec(block)?.[1] ?? '');
    const ref = /<REFERENCE_NUMBER>([^<]+)</.exec(block)?.[1]?.trim();
    if (!Number.isFinite(listed) || !ref) continue;
    const type = decode(/<UN_LIST_TYPE>([^<]*)</.exec(block)?.[1]);
    const countries = new Set();
    for (const match of block.matchAll(/<NATIONALITY>\s*<VALUE>([^<]+)<\/VALUE>|<COUNTRY>([^<]+)<\/COUNTRY>/g)) {
      const code = resolveCountry(match[1] ?? match[2]);
      if (code) countries.add(code);
    }
    entries.push({
      id: ref, listedAt: listed, regime: type || 'UN', state: UN_LIST_STATE[type] ?? null, excluded: null,
      countries: [...countries], url: `https://scsanctions.un.org/consolidated/#${encodeURIComponent(ref)}`,
    });
  }
  return toList('UN', entries, Number.isFinite(generated) ? generated : 0);
}

export const PARSERS = {
  EU: parseEuFsf, GB: parseUkList, UN: parseUnList, CA: parseCaList,
  ...Object.fromEntries(Object.keys(OPEN_SANCTIONS_LISTS).map((key) => [key, (csv) => parseOpenSanctionsList(key, csv)])),
};

/** Countries a designation is aimed at, never the actor itself. */
export function entryTargets(entry, actor) {
  const targets = entry.state ? [entry.state] : entry.countries.filter((code) => code !== entry.excluded);
  return [...new Set(targets.filter((code) => code !== actor))];
}

/**
 * Group designations first listed inside the window by list, regime and UTC day,
 * and count the whole current list per target country.
 */
export function summarizeList(parsed, now, { windowDays = RETAIN_DAYS } = {}) {
  const { actor, page, source } = LISTS[parsed.list];
  const cutoff = now - windowDays * DAY;
  const groups = new Map();
  const stock = {};
  let unattributed = 0;
  for (const entry of parsed.entries) {
    const targets = entryTargets(entry, actor);
    for (const code of targets) stock[code] = (stock[code] ?? 0) + 1;
    if (!(entry.listedAt > cutoff && entry.listedAt <= now)) continue;
    if (!targets.length) { unattributed++; continue; }
    const at = Math.floor(entry.listedAt / DAY) * DAY;
    const key = `${entry.regime}|${at}`;
    const group = groups.get(key) ?? { list: parsed.list, actor, source, regime: entry.regime, at, count: 0, targets: {}, url: '', ids: [] };
    group.count++;
    if (!group.url && entry.url) group.url = entry.url;
    if (group.ids.length < 5) group.ids.push(entry.id);
    for (const code of targets) group.targets[code] = (group.targets[code] ?? 0) + 1;
    groups.set(key, group);
  }
  const actions = [...groups.values()].map((group) => ({
    ...group,
    url: group.url || `${page}#${encodeURIComponent(group.regime.replace(/\s+/g, '-'))}-${day(group.at)}`,
  })).sort((a, b) => b.at - a.at || a.regime.localeCompare(b.regime, 'en'));
  return { list: parsed.list, publishedAt: parsed.publishedAt, entryCount: parsed.entries.length, unattributed, actions, stock };
}

/** Targets named after "originating in", up to a clause that drops them from the measure. */
export function tradeDefenceTargets(title) {
  const text = decode(title);
  const match = /\boriginating in (?:or consigned from )?(.+?)(?= and terminating| following| pursuant| and definitively| and collecting| and amending|$)/i.exec(text);
  if (!match) return [];
  return [...new Set(match[1].split(/,\s*|\s+and\s+/).map((part) => resolveCountry(part.replace(/^the /i, ''))).filter(Boolean))];
}

const DUTY = /\b(?:anti-?dumping|countervailing) dut(?:y|ies)\b/i;
// Notices in the C series: the Commission opens (or reopens) a proceeding against named origins.
const INITIATION = /^Notice of initiation (?:of |concerning )?(?:an? )?(?:(?:expiry|interim|accelerated|partial interim) )?(?:review|proceeding|anti-dumping|anti-subsidy|countervailing)\b/i;
const IMPOSES =/\b(?:imposing|extending|reimposing|re-imposing)\b/i;

/** Map Cellar SPARQL bindings to measure items. Corrections, terminations and repeals are not measures. */
export function parseTradeDefence(bindings, now) {
  const items = new Map();
  for (const row of bindings ?? []) {
    const title = decode(row.title?.value);
    const celex = decode(row.celex?.value);
    const at = Date.parse(row.date?.value ?? '');
    if (!title || !Number.isFinite(at) || at > now) continue;
    if (/^5\d{4}XC\d{4,5}$/.test(celex)) {
      if (!INITIATION.test(title) || !/\b(?:anti-?dumping|anti-?subsid|countervailing)/i.test(title)) continue;
      const origins = tradeDefenceTargets(title);
      if (!origins.length) continue;
      items.set(celex, {
        celex, at, title: title.slice(0, 320), targets: origins, stage: 'initiation',
        url: `https://eur-lex.europa.eu/legal-content/EN/TXT/?uri=CELEX:${celex}`,
      });
      continue;
    }
    if (!/^3\d{4}[A-Z]\d{4}$/.test(celex)) continue;
    if (!DUTY.test(title) || !IMPOSES.test(title) || /\b(?:correcting|repealing|terminating the (?:anti-?dumping|investigation|proceeding))\b/i.test(title)) continue;
    const targets = tradeDefenceTargets(title);
    if (!targets.length) continue;
    items.set(celex, {
      celex, at, title: title.replace(/ /g, ' ').slice(0, 320), targets,
      stage: /\bprovisional\b/i.test(title) && !/\bdefinitive\b/i.test(title) ? 'provisional' : 'definitive',
      url: `https://eur-lex.europa.eu/legal-content/EN/TXT/?uri=CELEX:${celex}`,
    });
  }
  return [...items.values()].sort((a, b) => b.at - a.at || a.celex.localeCompare(b.celex, 'en'));
}

export function tradeDefenceQuery(now, days = RETAIN_DAYS) {
  const from = day(now - days * DAY);
  return `PREFIX cdm: <http://publications.europa.eu/ontology/cdm#>
PREFIX xsd: <http://www.w3.org/2001/XMLSchema#>
SELECT ?date ?celex ?title WHERE {
 ?work cdm:work_date_document ?date .
 ?work cdm:resource_legal_id_celex ?celex .
 ?exp cdm:expression_belongs_to_work ?work ; cdm:expression_title ?title ;
      cdm:expression_uses_language <http://publications.europa.eu/resource/authority/language/ENG> .
 FILTER(?date >= "${from}"^^xsd:date && regex(str(?title), "anti-dumping dut|countervailing dut|^Notice of initiation", "i"))
} ORDER BY DESC(?date) LIMIT 200`;
}

export async function fetchTradeDefence(now, { fetchFn = globalThis.fetch } = {}) {
  const url = new URL(CELLAR_SPARQL);
  url.searchParams.set('query', tradeDefenceQuery(now));
  const response = await fetchFn(url, {
    headers: { Accept: 'application/sparql-results+json', 'User-Agent': CHROME_UA },
    redirect: 'error', signal: AbortSignal.timeout(90_000),
  });
  if (!response.ok) throw new Error(`HTTP ${response.status}`);
  const body = JSON.parse((await readResponseLimited(response, 8 * 1024 * 1024)).text);
  if (!Array.isArray(body?.results?.bindings)) throw new Error('INVALID_SPARQL_RESPONSE');
  return parseTradeDefence(body.results.bindings, now);
}

export async function fetchList(list, { fetchFn = globalThis.fetch } = {}) {
  if (OPEN_SANCTIONS_LISTS[list]) return fetchOpenSanctions(list, { fetchFn });
  const { url } = LISTS[list];
  const parsed = new URL(url);
  if (parsed.protocol !== 'https:') throw new Error('UNTRUSTED_SOURCE_HOST');
  let text;
  let lastModified;
  if (list === 'CA') ({ text, lastModified } = await fetchSemaJson(url, { fetchFn }));
  else {
    const response = await fetchFn(parsed, {
      headers: { Accept: 'application/xml,text/xml,*/*', 'User-Agent': CHROME_UA },
      redirect: 'follow', signal: AbortSignal.timeout(180_000),
    });
    if (!response.ok) throw new Error(`HTTP ${response.status}`);
    ({ text } = await readResponseLimited(response, LIST_BYTES));
  }
  const result = PARSERS[list](text, lastModified);
  if (result.entries.length < 100) throw new Error('LIST_TOO_SMALL');
  return result;
}

/**
 * Build the stored payload. A list that fails this pass keeps its previous
 * summary, marked retained, until the retention window passes.
 */
export const TRADE_ACTION_SOURCES = ['GB', 'JP'];

function carried(result, prior, now) {
  if (result && !result.error) return { status: 'ok', fetchedAt: now, items: result.items };
  if (prior?.fetchedAt && now - prior.fetchedAt < RETAIN_DAYS * DAY) return { ...prior, status: 'retained' };
  return { status: 'unavailable', fetchedAt: 0, items: [] };
}

export function buildGlobalPolicy({ lists, tradeDefence, restrictive, tradeActions, previous, now }) {
  const out = { asOf: now, lists: {}, tradeDefence: { status: 'unavailable', fetchedAt: 0, items: [] } };
  out.restrictive = carried(restrictive, previous?.restrictive, now);
  out.tradeActions = Object.fromEntries(TRADE_ACTION_SOURCES.map((key) => [key, carried(tradeActions?.[key], previous?.tradeActions?.[key], now)]));
  for (const list of Object.keys(LISTS)) {
    const result = lists[list];
    const prior = previous?.lists?.[list];
    if (result && !result.error) {
      out.lists[list] = { status: 'ok', fetchedAt: now, ...summarizeList(result, now) };
    } else if (prior?.fetchedAt && now - prior.fetchedAt < RETAIN_DAYS * DAY) {
      out.lists[list] = { ...prior, status: 'retained', error: String(result?.error?.message ?? result?.error ?? 'missing') };
    } else {
      out.lists[list] = { status: 'unavailable', fetchedAt: 0, publishedAt: 0, entryCount: 0, unattributed: 0, actions: [], stock: {},
        error: String(result?.error?.message ?? result?.error ?? 'missing') };
    }
  }
  const prior = previous?.tradeDefence;
  if (tradeDefence && !tradeDefence.error) {
    out.tradeDefence = { status: 'ok', fetchedAt: now, items: tradeDefence.items };
  } else if (prior?.fetchedAt && now - prior.fetchedAt < RETAIN_DAYS * DAY) {
    out.tradeDefence = { ...prior, status: 'retained' };
  }
  return out;
}
