#!/usr/bin/env node
/**
 * Embedded-store inventory (2026-11-27 UTC). Only dated attributable evidence contributes.
 *
 * Kind       | Input used                                             | Other inputs inspected
 * sanctions  | policy:federal-register:v1; sanctions:changes:v1       | sanctions:pressure:v1 and sanctions:country-counts:v1 are aggregate stocks. world-overview:relations:v1 has undated pair counts.
 * tariffs    | policy:federal-register:v1 (trade measures, AD/CVD)    | trade:tariffs:v2:842 absent. Trade barriers/restrictions are annual, customs revenue is monthly, and the U.S. HTS catalog release was Nov 10.
 * conflict   | conflict:ucdp-events:v1 (country-level event evidence) | Latest was Nov 5. ACLED cache absent. unrest:events:v1 held unverified mentions. News threat summary lacks actor attribution.
 * tension    | world-overview:ai:v1 (stored relations and citations)   | world-overview:relations:v1 has no dated tension events. News digest classifications alone lack attribution.
 * support    | world-overview:ai:v1 (explicit aid/pact citations)     | world-overview:relations:v1 has standing alliances. Verification dates do not date a new alliance.
 * energy     | energy:intelligence:feed:v1, energy:disruptions:v1, energy:fuel-shortages:v1 | Registry evidence dated April. energy:chokepoint-flows:v1 and supply_chain:transit-summaries:v1 lack country impact/actor attribution. Status and dependencies absent.
 * financial  | markets:treasury-auctions:v1, markets:funding-stress:v1 | CII score caches and military CII absent. CII priors and economic stress are contextual. China decision signals had no recent explicit stress or bilateral measures.
 *
 * Per-evidence points (heuristic significance, not measured impact): sanctions 8–18,
 * tariffs 5–12, conflict 10–25 by reported fatalities, tension and support 12
 * per attributable citation, energy 10–18 by evidence and severity, financial
 * 12 for weak auctions or 12–24 for funding spreads. Same-list sanctions additions
 * count once per target and effective day. Publications without a known release
 * time are bucketed at UTC midnight. Weight decays linearly to 50% at age 7d.
 * Magnitude is the rounded sum, capped at 100. Trend compares points in the
 * latest 24h to daily points over the previous 6d. No prior points means new
 * when recent evidence exists. ±25% marks rising/falling, otherwise steady.
 */
import { pathToFileURL } from 'node:url';
import countryNames from '../shared/country-name-to-iso2.cjs';
import iso3ToIso2 from '../shared/iso3-to-iso2.json' with { type: 'json' };
import { IMPACT_DAY_MS as DAY, IMPACT_LINKS_KEY, summarizeImpactLinks, UCDP_WINDOW_DAYS } from '../shared/impact-links.ts';
import { loadEnvFile, readCanonicalValue, runSeed } from './_seed-utils.mjs';
import { markActivated } from './_world-overview-io.mjs';
import { NEWS_EVENTS_KEY } from './_news-events.mjs';
import { readNewsEventRevocations } from './seed-news-events.mjs';
import { detectSyndication } from '../shared/syndication.js';
import { GLOBAL_POLICY_KEY, LISTS as GLOBAL_LISTS, EU_TRADE_SOURCE, TRADE_ACTION_SOURCES } from './_global-policy.mjs';
import { EU_ACTS_SOURCE, JP_MOF_SOURCE, UK_TRA_SOURCE } from './_actor-actions.mjs';

const KEYS = {
  federalRegister: 'policy:federal-register:v1',
  sanctionsChanges: 'sanctions:changes:v1',
  globalPolicy: GLOBAL_POLICY_KEY,
  ucdp: 'conflict:ucdp-events:v1',
  relations: 'world-overview:ai:v1',
  energyNews: 'energy:intelligence:feed:v1',
  disruptions: 'energy:disruptions:v1',
  shortages: 'energy:fuel-shortages:v1',
  auctions: 'markets:treasury-auctions:v1',
  funding: 'markets:funding-stress:v1',
  newsEvents: NEWS_EVENTS_KEY,
};
const COUNTRIES = new Set([...Object.values(iso3ToIso2), 'BQ', 'BV', 'CC', 'CX', 'GF', 'GP', 'MQ', 'RE', 'SJ', 'TK', 'YT']);
const BLOCS = new Set(['EU', 'UN', 'NATO']);
const KO = new Intl.DisplayNames('ko', { type: 'region' });
const EN = new Intl.DisplayNames('en', { type: 'region' });
const DIPLOMATIC_POINTS = 12;
const LABELS = {
  sanctions: '제재·수출 통제', tariffs: '관세·무역 조치', conflict: '무력 분쟁',
  tension: '외교 긴장', support: '동맹·지원', energy: '에너지 공급 차질', financial: '금융 스트레스',
};
const rows = (value) => Array.isArray(value) ? value : [];
const country = (value) => {
  const iso2 = countryNames.countryNameToIso2(value);
  return COUNTRIES.has(iso2) ? iso2 : null;
};
const timestamp = (value) => {
  if (typeof value === 'number') return value;
  if (typeof value !== 'string') return NaN;
  return /^\d{13}$/.test(value) ? Number(value) : Date.parse(value);
};
const text = (value, limit = 320) => typeof value === 'string'
  ? value.replace(/[\u0000-\u001f\u007f]/g, ' ').trim().slice(0, limit) : '';
// Sanctions and tariff evidence is bursty: the EU and UN list a few times a
// quarter. They count for 30 days, every other kind for 7.
const POLICY_KINDS = new Set(['sanctions', 'tariffs']);
const POLICY_WINDOW_DAYS = 30;
const within = (at, now, days = 7) => Number.isSafeInteger(at) && at >= now - days * DAY && at <= now;
const safeUrl = (value) => {
  if (typeof value !== 'string' || value.length > 2048) return '';
  try {
    const url = new URL(value);
    return ['https:', 'http:'].includes(url.protocol) && !url.username && !url.password ? url.href : '';
  } catch {
    return '';
  }
};

function federalRegister(payload, add) {
  for (const row of rows(payload?.items)) {
    const tariff = row?.topic === 'tariff';
    if (!tariff && !['sanctions', 'export-control'].includes(row?.topic)) continue;
    const title = text(row.title);
    // Exclude administrative timing notices, withdrawals and general licenses that relieve restrictions.
    if (/\b(?:general licen[cs]es?|revocations?|withdrawals?|extension of time|opportunity to request administrative review)\b/i.test(title)) continue;
    // A duty review can publish rates for the remaining parties and rescind in part.
    if (/\brescissions?\b/i.test(title) && !(tariff
      && /\b(?:preliminary|final) results and rescission,? in part\b/i.test(title)
      && /\b(?:antidumping|countervailing) duty administrative review\b/i.test(title))) continue;
    const preliminary = row.type !== 'Rule' && !/\bfinal\b/i.test(title);
    for (const target of rows(row.countries)) {
      if (country(target) === 'US') continue;
      add(tariff ? 'tariffs' : 'sanctions', 'US', target, tariff ? (preliminary ? 5 : 12) : (preliminary ? 8 : 15), {
        source: 'Federal Register', title, url: row.url, publishedAt: row.filedAt ?? row.date,
      }, { eventId: row.id, keepEarliest: true });
    }
  }
}

const SANCTIONS_LISTS = new Map([
  ['SDN', ['US', 'OFAC SDN', 'https://sanctionslistservice.ofac.treas.gov/api/PublicationPreview/exports/sdn_advanced.xml']],
]);

const LEDGER_SOURCES = new Set([...SANCTIONS_LISTS.values()].map(([, source]) => source));
const GLOBAL_SOURCES = new Set(Object.values(GLOBAL_LISTS).map(({ source }) => source));
const TRADE_ACTION_NAMES = new Set([UK_TRA_SOURCE, JP_MOF_SOURCE]);

function sanctionsChanges(payload, add, now) {
  const batches = new Map();
  for (const row of rows(payload?.events)) {
    if (row?.op !== 'added' || !SANCTIONS_LISTS.has(row.list) || !row.id) continue;
    const publishedAt = timestamp(row.effectiveAt || row.at);
    if (!within(publishedAt, now, POLICY_WINDOW_DAYS)) continue;
    for (const raw of rows(row.cc)) {
      const target = country(raw);
      if (!target) continue;
      const day = Math.floor(publishedAt / DAY);
      const key = [row.list, target, day].join(':');
      if (!batches.has(key)) batches.set(key, { list: row.list, target, day, publishedAt, ids: new Set() });
      const batch = batches.get(key);
      batch.publishedAt = Math.max(batch.publishedAt, publishedAt);
      batch.ids.add(row.id);
    }
  }
  for (const { list, target, day, publishedAt, ids } of batches.values()) {
    const [actor, source, url] = SANCTIONS_LISTS.get(list);
    if (actor === target) continue;
    add('sanctions', actor, target, Math.min(18, 8 + 2 * Math.log2(ids.size)), {
      source, title: `${ids.size} list additions associated with ${target}`, url, publishedAt,
    }, { eventId: `${list}:${day}` });
  }
}

/**
 * Non-US designations and trade measures (policy:global-actions:v1): EU, UK, UN, Japanese, Chinese and
 * Russian lists, EU trade defence and Council acts, UK Trade Remedies Authority, Japan MOF duty decisions.
 */
function globalPolicy(payload, add) {
  for (const list of Object.values(payload?.lists ?? {})) {
    if (!['ok', 'retained'].includes(list?.status)) continue;
    for (const action of rows(list.actions)) {
      if (!GLOBAL_LISTS[action?.list]) continue;
      for (const [target, count] of Object.entries(action.targets ?? {})) {
        if (!Number.isFinite(count) || count < 1) continue;
        add('sanctions', action.actor, target, Math.min(18, 8 + 2 * Math.log2(count)), {
          source: action.source,
          title: `${count} new listing${count === 1 ? '' : 's'} naming ${target} under ${text(action.regime, 90)} (${action.list})`,
          url: action.url, publishedAt: action.at,
        }, { eventId: `${action.list}:${action.regime}:${action.at}` });
      }
    }
  }
  for (const item of rows(payload?.tradeDefence?.items)) {
    for (const target of rows(item?.targets)) {
      add('tariffs', 'EU', target, item.stage === 'initiation' ? 4 : item.stage === 'provisional' ? 5 : 12, {
        source: EU_TRADE_SOURCE, title: item.title, url: item.url, publishedAt: item.at,
      }, { eventId: item.celex, keepEarliest: true });
    }
  }
  if (['ok', 'retained'].includes(payload?.restrictive?.status)) {
    for (const item of rows(payload.restrictive.items)) {
      for (const target of rows(item?.targets)) {
        add('sanctions', 'EU', target, 12, {
          source: EU_ACTS_SOURCE, title: item.title, url: item.url, publishedAt: item.at,
        }, { eventId: item.eventId || item.celex, keepEarliest: true });
      }
    }
  }
  for (const key of TRADE_ACTION_SOURCES) {
    const source = payload?.tradeActions?.[key];
    if (!['ok', 'retained'].includes(source?.status)) continue;
    for (const item of rows(source.items)) {
      if (item?.actor !== key) continue;
      for (const target of rows(item.targets)) {
        add('tariffs', item.actor, target, Number.isFinite(item.points) ? item.points : 5, {
          source: item.source, title: item.title, url: item.url, publishedAt: item.at,
        }, { eventId: `${item.actor}:${item.id}`, keepEarliest: true });
      }
    }
  }
}

function conflict(payload, add) {
  for (const row of rows(payload?.events)) {
    if (!/^\d+$/.test(row?.id)) continue;
    const target = country(row.country);
    if (!target) continue;
    // Side order does not name the aggressor. Use the other state only when both
    // are explicitly identified and one is the country where the event occurred.
    const state = (side) => country(typeof side === 'string' ? side.match(/^Government of (.+)$/)?.[1] : null);
    const a = state(row.sideA);
    const b = state(row.sideB);
    const actor = (a === target && b) || (b === target && a) || target;
    const points = 10 + Math.min(15, 4 * Math.log2(1 + Math.max(0, Number(row.deathsBest) || 0)));
    const time = timestamp(row.dateEnd);
    if (!Number.isSafeInteger(time) || time <= 0 || time > 8.64e15) continue;
    const place = KO.of(target) + (row.locationName ? ` ${text(row.locationName, 72)}` : '');
    const sides = [[a, row.sideA], [b, row.sideB]].map(([code, name]) => code ? `${KO.of(code)} 정부` : text(name, 65))
      .filter(Boolean).join(' · ');
    const date = new Date(time).toISOString().slice(0, 10);
    const deaths = Number.isFinite(row.deathsBest) ? `사망 추정 ${row.deathsBest}명` : '';
    add('conflict', actor, target, points, {
      source: 'UCDP', title: [`${place} 무력 충돌`, sides, date, deaths, `(UCDP ${row.id})`].filter(Boolean).join(' · '),
      url: 'https://ucdp.uu.se/downloads/', publishedAt: row.dateEnd,
    }, { eventId: row.id });
  }
}

const STATE_NAMES = {
  US: ['US', 'U.S.', 'United States', 'United States of America'],
  GB: ['UK', 'U.K.', 'United Kingdom', 'Britain'],
  CN: ['China', 'People’s Republic of China'],
  KP: ['North Korea', 'DPRK'],
  KR: ['South Korea', 'Republic of Korea'],
};

function statePattern(code) {
  return `(?:${(STATE_NAMES[code] ?? [EN.of(code)]).map((name) => name.replace(/[.*+?^\${}()|[\]\\]/g, '\\$&')).join('|')})`;
}

// Match only constructions with states as the actors in a diplomatic act.
// Mentioning both states, a national of either state, or a company's criticism
// does not establish a government action or a bilateral relation.
function classifyRelationEvidence(kind, first, second, rawTitle) {
  const title = text(rawTitle).normalize('NFKC').replace(/[\s\u200b\u200c\u200d]+/g, ' ');
  const pair = [first, second].sort();
  const [a, b] = pair.map(statePattern);
  const starts = (pattern) => new RegExp(`^${pattern}`, 'iu').test(title);
  const subject = (state) => `(?:the )?${state}(?:['’]s (?:government|foreign ministry))?`;
  const aid = '(?:(?:new|additional|emergency|military|economic|financial|humanitarian|diplomatic) )*';
  const recipientEnd = '(?:$|(?=[,;:]| (?:[-–—] |as\\b|after\\b|amid\\b|under\\b|following\\b|in response to\\b)))';
  for (const [actor, target, x, y] of [[pair[0], pair[1], a, b], [pair[1], pair[0], b, a]]) {
    const from = subject(x);
    const to = subject(y);
    if (kind === 'tension' && (
      starts(`${from} (?:warns|condemns|sanctions|denounces) ${to}(?:$|(?=[,;:]| (?:[-–—] |against\\b|over\\b|about\\b|after\\b|of\\b|(?:not )?to\\b)))`)
      || starts(`${from} (?:summons|expels) (?:the )?${to}['’]s (?:ambassador|envoy|diplomats?)\\b`)
      || starts(`${from} (?:announces|lodges|files) (?:a )?(?:formal |diplomatic )?protest (?:with ${to}\\b|after ${to} (?:denies|refuses|rejects)\\b)`)
    )) return { actor, target };
    if (kind === 'support' && starts(`${from} (?:provides|sends|pledges|approves|delivers) ${aid}(?:aid|assistance|support) (?:to|for) ${to}${recipientEnd}`)) {
      return { actor, target };
    }
  }
  // The German wire construction explicitly names the US tariff plans
  // and the two governments that protested those same plans.
  if (kind === 'tension' && pair[1] === 'US' && ['CN', 'JP'].includes(pair[0])
    && /\bUS-Zölle\s*[-–—]\s*China und Japan protestieren gegen Zollpläne\s*$/iu.test(title)) {
    return { actor: pair[0], target: 'US' };
  }
  const joint = `(?:${subject(a)} and ${subject(b)}|${subject(b)} and ${subject(a)})`;
  if ((kind === 'tension' && starts(`${joint} (?:exchange diplomatic protests|trade official accusations)\\b`))
    || (kind === 'support' && (starts(`${joint} (?:sign|ratify|agree to) (?:a |an )?(?:new )?(?:bilateral |defen[cs]e |military |mutual (?:aid|defen[cs]e) )+(?:agreement|pact|treaty)\\b`)
      || (pair[0] === 'IN' && pair[1] === 'JP' && /^Japan to use Indian (?:military )?ranges for [\w -]+(?:training|exercises) under (?:a )?new (?:defen[cs]e )?pact\b/iu.test(title))))) {
    return { actor: pair[0], target: pair[1], undirected: true };
  }
  return null;
}

function relations(payload, add) {
  if (payload?.status !== 'ok') return;
  for (const row of rows(payload.relations)) {
    if (!['tension', 'support', 'alliance'].includes(row?.kind)) continue;
    const kind = row.kind === 'tension' ? 'tension' : 'support';
    for (const citation of rows(row.sources)) {
      if (!citation) continue;
      add(kind, row.from, row.to, DIPLOMATIC_POINTS, {
        source: citation.publisher, title: citation.title, url: citation.url, publishedAt: citation.publishedAt,
      });
    }
  }
}

function energy(inputs, add, now) {
  for (const row of rows(inputs.energyNews?.items)) {
    const title = text(row?.title);
    const match = /^([\p{L} .’'-]{2,45}?) (?:delays?|suspends?|halts?|cuts?)\b.*\b(?:crude|oil|gas|fuel|power)\b.*\b(?:shipments?|exports|supplies|output|production|deliveries)\b/iu.exec(title);
    const target = country(match?.[1]);
    if (target) add('energy', target, target, 10, { ...row, title });
  }
  for (const row of Object.values(inputs.disruptions?.events ?? {})) {
    const [target, other] = rows(row?.countries);
    if (!target || other || timestamp(row.endAt) < now - 7 * DAY) continue;
    for (const source of rows(row.sources)) {
      if (source) add('energy', target, target, 16, { ...source, source: source.authority, publishedAt: source.date });
    }
  }
  for (const row of Object.values(inputs.shortages?.shortages ?? {})) {
    if (!row || row.resolvedAt || row.severity !== 'confirmed') continue;
    for (const source of rows(row.evidence?.evidenceSources)) {
      if (source) add('energy', row.country, row.country, 18, { ...source, source: source.authority, publishedAt: source.date });
    }
  }
}

function financial(inputs, add) {
  for (const row of rows(inputs.auctions?.coupons)) {
    if (row?.verdict !== 'weak') continue;
    const file = row.resultsFile;
    const url = typeof file === 'string' && /^R_\d{8}_\d+\.pdf$/.test(file)
      ? `https://fiscaldata.treasury.gov/static-data/published-reports/auctions-query/results/${file}`
      : 'https://fiscaldata.treasury.gov/datasets/treasury-securities-auctions-data/';
    add('financial', 'US', 'US', 12, {
      source: 'U.S. Treasury', title: `${text(row.term, 40)} Treasury auction: weak demand`, url, publishedAt: row.at,
    }, { eventId: row.cusip });
  }
  const { sofr, effr } = inputs.funding ?? {};
  if (!sofr?.date || sofr.date !== effr?.date || !Number.isFinite(sofr.rate) || !Number.isFinite(effr.rate)) return;
  const spreadBp = Math.round((sofr.rate - effr.rate) * 100);
  if (spreadBp >= 20) add('financial', 'US', 'US', Math.min(24, 12 + (spreadBp - 20) / 3), {
    source: 'New York Fed', title: `SOFR traded ${spreadBp} bp above EFFR`,
    url: 'https://www.newyorkfed.org/markets/reference-rates/sofr', publishedAt: sofr.date,
  });
}

/** Build a rolling read model. UCDP uses its latest available reporting window. */
function newsEvidence(payload, revoked, now, add) {
  const claims = new Map();
  for (const event of rows(payload?.events)) {
    if (!event?.item || !within(event.item.publishedAt, now) || revoked.has(event.item.url)
      || !Object.hasOwn(LABELS, event.kind) || ![1, 2, 3, 4, 5].includes(event.severity)
      || typeof event.summary !== 'string' || event.actor === event.target
      || !['directed', 'mutual'].includes(event.direction)) continue;
    const claim = event.summary.normalize('NFKC').replace(/[^\p{L}\p{N}]/gu, '');
    const day = Math.floor(event.item.publishedAt / DAY);
    const key = JSON.stringify([event.kind, event.actor, event.target, event.direction, day, claim]);
    if (!claims.has(key)) claims.set(key, []);
    claims.get(key).push(event);
  }
  for (const events of claims.values()) {
    const { familyOf, publishers } = detectSyndication(events.map((event) => event.item));
    for (const event of events) {
      add(event.kind, event.actor, event.target, 3 + event.severity * 2, event.item, {
        aiSummary: event.summary, eventId: event.id, undirected: event.direction === 'mutual',
        singleSource: publishers < 2, publisherFamily: familyOf(event.item),
      });
    }
  }
}

export function buildImpactLinks(inputs, now, previous = [], revoked = new Set()) {
  const observations = new Map();
  let ucdpAsOf = 0;
  for (const event of rows(inputs.ucdp?.events)) {
    if (Number.isSafeInteger(event?.dateEnd) && event.dateEnd <= now) ucdpAsOf = Math.max(ucdpAsOf, event.dateEnd);
  }
  if (!Array.isArray(inputs.ucdp?.events)) {
    for (const row of rows(previous)) {
      if (row?.kind === 'conflict' && row.evidence?.source === 'UCDP' && row.evidence.publishedAt <= now) {
        ucdpAsOf = Math.max(ucdpAsOf, row.evidence.publishedAt);
      }
    }
  }
  function add(kind, from, to, points, raw, options = {}) {
    let actor = BLOCS.has(from) ? from : country(from);
    let target = to === 'EU' ? to : country(to);
    const publishedAt = timestamp(raw.publishedAt);
    const source = text(raw.source, 100);
    const title = text(raw.title);
    const url = safeUrl(raw.url);
    const ai = Boolean(options.aiSummary);
    const inWindow = kind === 'conflict' && !ai
      ? ucdpAsOf && Number.isSafeInteger(publishedAt) && publishedAt > ucdpAsOf - UCDP_WINDOW_DAYS * DAY && publishedAt <= ucdpAsOf
      : within(publishedAt, now, POLICY_KINDS.has(kind) ? POLICY_WINDOW_DAYS : 7);
    if (!actor || !target || !source || !title || !url || !inWindow) return;
    const diplomatic = kind === 'tension' || kind === 'support';
    let undirected = options.undirected === true;
    if (diplomatic && !ai) {
      if (!COUNTRIES.has(actor) || actor === target) return;
      const relation = classifyRelationEvidence(kind, actor, target, title);
      if (!relation) return;
      ({ actor, target } = relation);
      undirected = relation.undirected === true;
    }
    const id = diplomatic ? `${kind}:${[actor, target].sort().join(':')}` : `${kind}:${actor}:${target}`;
    const eventId = text(options.eventId, 128);
    const key = eventId ? `${id}|event|${eventId}` : `${id}|${url}|${publishedAt}`;
    const existing = observations.get(key);
    if (options.keepEarliest && existing && existing.evidence.publishedAt < publishedAt) return;
    observations.set(key, {
      id, actor, target, undirected, kind, points: diplomatic && !ai ? DIPLOMATIC_POINTS : points, eventId,
      publisherFamily: options.publisherFamily,
      evidence: {
        source, title, url, publishedAt,
        ...(ai ? { aiExtracted: true, aiSummary: options.aiSummary, singleSource: options.singleSource } : {}),
      },
    });
  }

  // Carry citations across rotations of the existing daily relation/news cells.
  for (const row of rows(previous)) {
    if (Object.hasOwn(LABELS, row?.kind) && typeof row.eventId === 'string' && row.evidence && Number.isFinite(row.points)) {
      if (row.evidence.aiExtracted) continue;
      // The sanctions change ledger already covers the lookback and may revise a batch.
      if (row.kind === 'sanctions' && LEDGER_SOURCES.has(row.evidence.source) && Array.isArray(inputs.sanctionsChanges?.events)) continue;
      if (row.kind === 'sanctions' && GLOBAL_SOURCES.has(row.evidence.source) && inputs.globalPolicy?.lists) continue;
      if (row.kind === 'tariffs' && row.evidence.source === EU_TRADE_SOURCE && inputs.globalPolicy?.tradeDefence) continue;
      if (row.kind === 'sanctions' && row.evidence.source === EU_ACTS_SOURCE && inputs.globalPolicy?.restrictive) continue;
      if (row.kind === 'tariffs' && TRADE_ACTION_NAMES.has(row.evidence.source) && inputs.globalPolicy?.tradeActions) continue;
      if (row.kind === 'conflict' && Array.isArray(inputs.ucdp?.events)) continue;
      add(row.kind, row.actor, row.target, row.points, row.evidence, row);
    }
  }
  federalRegister(inputs.federalRegister, add);
  sanctionsChanges(inputs.sanctionsChanges, add, now);
  globalPolicy(inputs.globalPolicy, add);
  conflict(inputs.ucdp, add);
  relations(inputs.relations, add);
  energy(inputs, add, now);
  financial(inputs, add);
  newsEvidence(inputs.newsEvents, revoked, now, add);

  const groups = new Map();
  for (const row of observations.values()) {
    if (!groups.has(row.id)) groups.set(row.id, []);
    groups.get(row.id).push(row);
  }
  const links = [];
  const countryEvents = [];
  for (const group of groups.values()) {
    group.sort((a, b) => b.evidence.publishedAt - a.evidence.publishedAt || a.evidence.url.localeCompare(b.evidence.url, 'en'));
    const [latest] = group;
    const { id, kind } = latest;
    let points = 0;
    let recent = 0;
    let prior = 0;
    const countedNews = new Set();
    const deterministicUrls = new Set(group.filter(({ evidence }) => !evidence.aiExtracted).map(({ evidence }) => evidence.url));
    for (const row of group) {
      const age = now - row.evidence.publishedAt;
      if (row.evidence.aiExtracted) {
        const publisherDay = `${row.publisherFamily || row.evidence.source}|${Math.floor(row.evidence.publishedAt / DAY)}`;
        if (deterministicUrls.has(row.evidence.url) || countedNews.has(publisherDay)) continue;
        countedNews.add(publisherDay);
      }
      // Policy evidence keeps half its weight at the end of its 30-day window, like UCDP's.
      const weightAge = row.evidence.source === 'UCDP'
        ? (ucdpAsOf - row.evidence.publishedAt) / (2 * UCDP_WINDOW_DAYS * DAY)
        : age / ((POLICY_KINDS.has(row.kind) ? 2 * POLICY_WINDOW_DAYS : 14) * DAY);
      points += row.points * (1 - weightAge);
      if (age <= DAY) recent += row.points;
      else if (age <= 7 * DAY) prior += row.points;
    }
    const baseline = prior / 6;
    const trend = !prior ? (recent ? 'new' : 'steady') : recent > baseline * 1.25 ? 'rising' : recent < baseline * 0.75 ? 'falling' : 'steady';
    const magnitude = Math.min(100, Math.round(points));
    const lastSeen = latest.evidence.publishedAt;
    const unique = new Map();
    for (const { evidence, eventId } of group) {
      const key = evidence.source === 'UCDP' ? `ucdp:${eventId}` : evidence.url;
      const prior = unique.get(key);
      if (!prior || (evidence.aiExtracted && !prior.aiExtracted)) unique.set(key, evidence);
    }
    const evidence = [...unique.values()].slice(0, 5);
    if (latest.actor === latest.target) {
      countryEvents.push({ id: `country:${kind}:${latest.target}`, country: latest.target, kind, magnitude, lastSeen, eventCount: group.length, evidence });
      continue;
    }
    const directions = new Map(group.filter((row) => !row.undirected).map((row) => [row.actor, row]));
    const undirected = directions.size !== 1 || (latest.evidence.aiExtracted === true && latest.undirected);
    const [orientation] = directions.values();
    const [actor, target] = undirected ? [latest.actor, latest.target].sort() : [orientation.actor, orientation.target];
    const label = `${BLOCS.has(actor) ? actor : KO.of(actor)} ${undirected ? '·' : '→'} ${KO.of(target)}`;
    links.push({
      id: `${kind}:${actor}:${target}`, actor, target, undirected, kind, magnitude,
      direction: kind === 'support' ? 'support' : 'pressure',
      firstSeen: group.at(-1).evidence.publishedAt, lastSeen, trend,
      headline: latest.evidence.aiSummary || `${label} ${LABELS[kind]}`, evidence,
    });
  }
  const bySignificance = (a, b) => b.magnitude - a.magnitude || b.lastSeen - a.lastSeen || a.id.localeCompare(b.id, 'en');
  links.sort(bySignificance);
  countryEvents.sort(bySignificance);
  const sources = Object.keys(KEYS).map((id) => ({
    id,
    status: inputs[id] == null || (id === 'relations' && inputs[id].status !== 'ok') || (id === 'ucdp' && !ucdpAsOf)
      ? 'missing'
      : (id === 'ucdp' && !within(ucdpAsOf, now)) || (id === 'newsEvents' && inputs[id].status !== 'ok') ? 'delayed' : 'available',
    dataAsOf: id === 'ucdp' ? ucdpAsOf : id === 'newsEvents' ? inputs[id]?.lastSuccessAt ?? 0 : 0,
  }));
  return { generatedAt: now, links, countryEvents, summary: summarizeImpactLinks(links, now), sources, observations: [...observations.values()] };
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  loadEnvFile(import.meta.url);
  await runSeed('world', 'impact-links', IMPACT_LINKS_KEY, async () => {
    const fetched = await Promise.all(Object.entries(KEYS).map(async ([name, key]) => [name, await readCanonicalValue(key, { strict: true })]));
    if (!fetched.some(([, value]) => value != null)) throw new Error('No impact-link inputs in the personal store');
    const previous = await readCanonicalValue(IMPACT_LINKS_KEY, { strict: true });
    const inputs = Object.fromEntries(fetched);
    const revoked = inputs.newsEvents ? await readNewsEventRevocations().catch(() => {
      console.warn('Cannot read digest revocations; omitting extracted news evidence');
      inputs.newsEvents = null;
      return new Set();
    }) : new Set();
    return buildImpactLinks(inputs, Date.now(), previous?.observations, revoked);
  }, {
    ttlSeconds: 10_800,
    declareRecords: (data) => data.links.length + data.countryEvents.length,
    schemaVersion: 2,
    sourceVersion: 'impact-links-v2',
    maxStaleMin: 90,
    zeroIsValid: true,
    afterFreshness: () => markActivated('seed-activated:world:impact-links'),
  });
}
