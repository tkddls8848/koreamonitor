#!/usr/bin/env node
/**
 * 경보 읽기 모델 `alerts:v1` (스펙: docs/superpowers/specs/2026-12-19-alert-verification-pivot.md, 1단계).
 *
 * 이 수집기는 새로 외부 호출을 하지 않는다. 이미 저장소에 있는 값만 읽는다.
 *
 * 입력 키                            → 경보 종류          출처 유형
 * news:impact-events:v1 (conflict)   → strike · clash     뉴스(AI 추출) — 상태는 독립 계열 수로 정한다
 * maritime:ukmto-incidents:v1        → maritime           공식 1차(UKMTO)
 * infra:ioda-outages:v1              → outage             공식 1차(IODA 측정값, severity medium 이상만)
 * policy:federal-register:v1         → policy             공식 1차(연방관보)
 * sanctions:changes:v1               → policy             공식 1차(OFAC SDN 추가)
 * policy:global-actions:v1           → policy             공식 1차(EU·영국·UN·캐나다 등 명단·공보)
 *
 * 위치(스펙 7절 2단계): 뉴스 경보는 제목·요약·한국어 요약에서 대상국(상호 교전이면 행위국까지)의 지명을 지명 사전
 * (scripts/lib/alert-gazetteer.mjs, GeoNames CC BY 4.0)으로 찾아 도시·지역 정밀도로 올린다. 서로 다른 지명이 둘 이상이거나
 * 하나도 없으면 나라 중심점(country)에 둔다. UKMTO는 자체 좌표(point), 통신 장애·정책은 나라 중심점이다.
 * 새 LLM 호출은 없고, 뉴스 사건 추출 결과(입장은 모두 'supports')만 재사용한다.
 * 상태·이유는 shared/alert-state.js가 정하고, 뉴스 계열 판정은 shared/outlet-tiers.js를 따른다.
 * 물리 근거(열점·AIS 등)와 반박 입장 분류는 3단계 일이라 여기서는 비어 있다.
 *
 * 반복 신호 합치기(2026-12-19): 같은 종류 + 같은 대상의 신호는 한 경보로 합치고 모든 출처를 남긴다.
 *  - 통신 장애: 같은 나라의 IODA 신호(신호 종류·시작 시각이 달라도)를 앞 신호와 24시간 이내 간격이면 한 경보로 본다.
 *  - 해상 사건: UKMTO 사건 번호가 같은 보고는 한 경보다.
 *  - 제재 명단: 같은 명단·발표 주체·대상국·같은 날(UTC) 발표는 한 묶음이다(레짐이 달라도).
 * 합친 경보는 `signalCount`(합친 신호 수)와 최초·최근 시각(firstSeenAt·lastSeenAt)을 가진다.
 *
 * 같은 사건 판정(뉴스): 종류가 같고, 같은 두 나라 쌍이며, 첫 보도와 24시간 이내이고,
 * 제목 또는 한국어 요약의 단어가 절반 이상 겹칠 때만 한 경보로 합친다. 합치지 못하면
 * 별개 경보가 되어 단독으로 남는다(독립성을 부풀리지 않는 방향).
 */
import { createHash } from 'node:crypto';
import { pathToFileURL } from 'node:url';
import countryNames from '../shared/country-name-to-iso2.cjs';
import { evaluateAlertState } from '../shared/alert-state.js';
import { IMPACT_DAY_MS as DAY } from '../shared/impact-links.ts';
import { loadEnvFile, readCanonicalValue, runSeed } from './_seed-utils.mjs';
import { markActivated } from './_world-overview-io.mjs';
import { NEWS_EVENTS_KEY } from './_news-events.mjs';
import { readNewsEventRevocations } from './seed-news-events.mjs';
import { GLOBAL_POLICY_KEY, LISTS as GLOBAL_LISTS, TRADE_ACTION_SOURCES } from './_global-policy.mjs';
import { countryCentroid } from './lib/country-centroid.mjs';
import { findPlace } from './lib/alert-gazetteer.mjs';
import { ALERTS_KEY, ALERTS_SCHEMA_VERSION, ALERT_KINDS } from '../shared/alerts.ts';

export { ALERTS_KEY, ALERTS_SCHEMA_VERSION, ALERT_KINDS };

const KEYS = {
  newsEvents: NEWS_EVENTS_KEY,
  ukmto: 'maritime:ukmto-incidents:v1',
  ioda: 'infra:ioda-outages:v1',
  federalRegister: 'policy:federal-register:v1',
  sanctionsChanges: 'sanctions:changes:v1',
  globalPolicy: GLOBAL_POLICY_KEY,
};
const LOOKBACK_DAYS = 7;
const POLICY_LOOKBACK_DAYS = 14;
const SAME_EVENT_HOURS = 24;
const SAME_EVENT_SIMILARITY = 0.5;
const MAX_ALERTS = 400;
const MAX_HISTORY = 8;
// 같은 나라의 통신 장애 신호가 이 간격 안에서 이어지면 한 경보다.
const OUTAGE_MERGE_MS = 24 * 3_600_000;
const STATUS_RANK = { confirmed: 0, likely: 1, single: 2, 'party-only': 3, contradicted: 4, expired: 5 };
const KO = new Intl.DisplayNames('ko', { type: 'region' });
const rows = (value) => Array.isArray(value) ? value : [];
const text = (value, limit = 320) => typeof value === 'string'
  ? value.replace(/[\u0000-\u001f\u007f]/g, ' ').replace(/\s+/g, ' ').trim().slice(0, limit) : '';
const timestamp = (value) => {
  if (typeof value === 'number') return value;
  if (typeof value !== 'string') return NaN;
  return /^\d{13}$/.test(value) ? Number(value) : Date.parse(value);
};
const within = (at, now, days) => Number.isFinite(at) && at > 0 && at >= now - days * DAY && at <= now;
const safeUrl = (value) => {
  if (typeof value !== 'string' || value.length > 2048) return '';
  try {
    const url = new URL(value);
    return ['https:', 'http:'].includes(url.protocol) && !url.username && !url.password ? url.href : '';
  } catch {
    return '';
  }
};
const hash = (...parts) => createHash('sha256').update(parts.join('|')).digest('hex').slice(0, 16);
const iso2 = (value) => {
  const code = countryNames.countryNameToIso2(value);
  return typeof code === 'string' && /^[A-Z]{2}$/.test(code) ? code : '';
};
const nameKo = (code) => (code === 'EU' ? '유럽연합' : code === 'UN' ? '유엔' : code ? KO.of(code) || code : '');

/** 지명 사전에서 찾은 도시·지역 위치. 찾지 못하면 null. */
function namedPlace(code, text) {
  const hit = findPlace(code, text);
  return hit ? { name: hit.name, iso2: code, lat: hit.lat, lon: hit.lon, precision: hit.precision } : null;
}

/** 나라 중심점 위치. 중심점이 없으면 지도에 찍지 않는다(precision 'none'). */
export function countryPlace(code) {
  const centroid = /^[A-Z]{2}$/.test(code ?? '') ? countryCentroid(code) : null;
  if (!centroid) return { name: nameKo(code) || '', iso2: code || '', lat: 0, lon: 0, precision: 'none' };
  return { name: nameKo(code), iso2: code, lat: centroid.lat, lon: centroid.lng, precision: 'country' };
}

// ── 뉴스 사건(conflict) ────────────────────────────────────────────────────────
const STOPWORDS = new Set(['the', 'and', 'for', 'with', 'after', 'amid', 'over', 'into', 'from', 'that', 'this', 'says', 'said', 'new', 'has', 'are', 'was', 'were']);
const tokens = (value) => new Set(String(value ?? '').normalize('NFKC').toLowerCase().split(/[^\p{L}\p{N}]+/u)
  .filter((word) => (/\p{Script=Hangul}/u.test(word) ? word.length >= 2 : word.length >= 3) && !STOPWORDS.has(word)));
function jaccard(a, b) {
  if (!a.size || !b.size) return 0;
  let shared = 0;
  for (const word of a) if (b.has(word)) shared += 1;
  return shared / (a.size + b.size - shared);
}
/** 제목 또는 한국어 요약이 충분히 겹치면 같은 사건으로 본다. */
function sameStory(a, b) {
  return Math.max(jaccard(tokens(a.item.title), tokens(b.item.title)), jaccard(tokens(a.summary), tokens(b.summary))) >= SAME_EVENT_SIMILARITY;
}
const CLASH = /\b(?:clash\w*|fighting|firefight|battle)\b|교전|충돌/iu;

/** 대상국의 지명을 먼저, 상호 교전이면 행위국의 지명을 본다. 지명이 없으면 대상국 중심점이다. */
function newsPlace(first, members) {
  const text = members.map(({ item, summary }) => `${item.title ?? ''} ${item.snippet ?? ''} ${summary ?? ''}`).join(' ');
  const codes = first.direction === 'mutual' ? [first.target, first.actor] : [first.target];
  for (const code of codes) {
    const named = namedPlace(code, text);
    if (named) return named;
  }
  return countryPlace(first.target);
}

function newsAlerts(payload, revoked, now) {
  const events = [];
  for (const event of rows(payload?.events)) {
    const item = event?.item;
    if (!item || event.kind !== 'conflict' || revoked.has(item.url) || !within(item.publishedAt, now, LOOKBACK_DAYS)
      || ![1, 2, 3, 4, 5].includes(event.severity) || typeof event.summary !== 'string' || !event.summary.trim()
      || !event.actor || !event.target || event.actor === event.target
      || !['directed', 'mutual'].includes(event.direction) || !safeUrl(item.url) || !text(item.title)) continue;
    events.push(event);
  }
  events.sort((a, b) => a.item.publishedAt - b.item.publishedAt || a.item.url.localeCompare(b.item.url, 'en'));
  const clusters = [];
  for (const event of events) {
    const pair = [event.actor, event.target].sort().join(':');
    const cluster = clusters.find((c) => c.pair === pair
      && event.item.publishedAt - c.events[0].item.publishedAt <= SAME_EVENT_HOURS * 3_600_000
      && c.events.some((member) => sameStory(member, event)));
    if (cluster) cluster.events.push(event);
    else clusters.push({ pair, events: [event] });
  }
  return clusters.map(({ pair, events: members }) => {
    const [first] = members;
    const kind = CLASH.test(`${first.item.title} ${first.summary}`) ? 'clash' : 'strike';
    const seen = new Set();
    const sources = [];
    for (const { item } of members) {
      if (seen.has(item.url)) continue;
      seen.add(item.url);
      sources.push({
        label: text(item.source, 100), title: text(item.title), snippet: text(item.snippet, 600), url: safeUrl(item.url),
        publishedAt: item.publishedAt, originPublisher: item.originPublisher, originPublisherTrusted: item.originPublisherTrusted,
        stance: 'supports', aiExtracted: true,
      });
    }
    const day = new Date(first.item.publishedAt).toISOString().slice(0, 10);
    return {
      id: hash(kind, pair, day, text(first.item.title).toLowerCase()),
      kind, claimKo: text(first.summary, 200), claimOriginal: text(first.item.title),
      place: newsPlace(first, members), occurredAt: 0,
      actors: [{ ref: first.actor, role: 'actor' }, { ref: first.target, role: 'target' }],
      sources,
    };
  });
}

// ── 공식 출처 ─────────────────────────────────────────────────────────────────
const UKMTO_TYPES = {
  attack: '공격', hijack: '피랍', 'illegal boarding': '불법 승선', 'attempted boarding': '승선 시도',
  'suspicious activity': '의심 활동',
};

function ukmtoAlerts(payload, now) {
  // 같은 사건 번호의 보고는 한 경보다. 먼저 나온 보고가 주장을 정하고 나머지는 출처로 붙는다.
  const incidents = new Map();
  for (const row of rows(payload?.incidents)) {
    const at = timestamp(row?.occurredAt) || timestamp(row?.reportedAt);
    const type = text(row?.incidentType, 60);
    if (!row?.id || !type || /^advisory$/i.test(type) || !within(at, now, LOOKBACK_DAYS)) continue;
    const lat = Number(row.location?.latitude);
    const lon = Number(row.location?.longitude);
    // 0,0은 좌표 없음으로 보고 지도에 찍지 않는다.
    const located = Number.isFinite(lat) && Number.isFinite(lon) && Math.abs(lat) <= 90 && Math.abs(lon) <= 180 && !(lat === 0 && lon === 0);
    const place = text(row.place, 90);
    const label = UKMTO_TYPES[type.toLowerCase()] ?? '사건';
    const source = { sourceId: 'ukmto', label: 'UKMTO', title: text(`${type} — ${place}`), url: 'https://www.ukmto.org/', publishedAt: at };
    const key = row.incidentNumber ?? row.id;
    const existing = incidents.get(key);
    if (existing) {
      existing.sources.push(source);
      existing.signalCount += 1;
      continue;
    }
    incidents.set(key, {
      id: hash('maritime', row.id),
      kind: 'maritime', claimKo: `${place || '해상'}에서 선박 ${label} 보고 (UKMTO #${row.incidentNumber ?? row.id})`,
      claimOriginal: text(`${type} — ${place}: ${row.description ?? ''}`, 320),
      place: { name: place, iso2: '', lat: located ? lat : 0, lon: located ? lon : 0, precision: located ? 'point' : 'none' },
      occurredAt: at, actors: [], sources: [source], signalCount: 1,
    });
  }
  return [...incidents.values()];
}

const IODA_SEVERITY_KO = { medium: '중간', high: '높음' };

function iodaAlerts(payload, now) {
  const byCountry = new Map();
  for (const row of rows(payload?.outages)) {
    const start = timestamp(row?.start);
    // 낮은 강도의 신호는 몇 분짜리 흔들림이 대부분이라 경보로 올리지 않는다.
    if (!row?.id || !Object.hasOwn(IODA_SEVERITY_KO, row.severity) || !within(start, now, LOOKBACK_DAYS)) continue;
    const code = iso2(row.iso2);
    const group = byCountry.get(code) ?? [];
    group.push({ row, start, code });
    byCountry.set(code, group);
  }
  const alerts = [];
  for (const [code, group] of byCountry) {
    // 같은 나라의 신호는 앞 신호와 OUTAGE_MERGE_MS 안에 이어지면 한 경보로 합친다.
    group.sort((a, b) => a.start - b.start || String(a.row.id).localeCompare(String(b.row.id), 'en'));
    const clusters = [];
    for (const entry of group) {
      const last = clusters[clusters.length - 1];
      if (last && entry.start - last[last.length - 1].start <= OUTAGE_MERGE_MS) last.push(entry);
      else clusters.push([entry]);
    }
    for (const cluster of clusters) {
      const worst = cluster.some(({ row }) => row.severity === 'high') ? 'high' : 'medium';
      const signals = [...new Set(cluster.flatMap(({ row }) => rows(row.signals).map((signal) => text(signal, 24)).filter(Boolean)))].join('·');
      const countryName = text(cluster[0].row.countryName, 60);
      const day = new Date(cluster[0].start).toISOString().slice(0, 10);
      alerts.push({
        id: hash('outage', code || countryName, day),
        kind: 'outage',
        claimKo: `${nameKo(code) || countryName} 인터넷 연결 장애 감지 (강도 ${IODA_SEVERITY_KO[worst]}${signals ? `, ${signals}` : ''})`,
        claimOriginal: text(`IODA outage: ${cluster[0].row.countryName ?? code}${signals ? ` (${signals})` : ''}`),
        place: countryPlace(code), occurredAt: cluster[0].start, actors: [], signalCount: cluster.length,
        sources: cluster.map(({ row, start }) => ({
          sourceId: 'ioda', label: 'IODA', title: text(`IODA outage: ${row.countryName ?? code}${rows(row.signals).length ? ` (${rows(row.signals).map((signal) => text(signal, 24)).join('·')})` : ''}`),
          url: safeUrl(row.url) || 'https://ioda.inetintel.cc.gatech.edu/', publishedAt: start,
        })),
      });
    }
  }
  return alerts;
}

/** 정책 경보 하나. 대상국이 하나면 그 나라, 아니면 발표 주체 나라를 위치로 쓴다. */
function policyAlert({ sourceId, actor, targets, claimKo, claimOriginal, url, publishedAt, key, extraSources = [], signalCount = 1 }) {
  const targetCodes = [...new Set(targets.map(iso2).filter(Boolean))];
  const placeCode = targetCodes.length === 1 ? targetCodes[0] : actor;
  return {
    id: hash('policy', sourceId, key),
    kind: 'policy', claimKo: text(claimKo, 240), claimOriginal: text(claimOriginal),
    place: countryPlace(placeCode), occurredAt: publishedAt,
    actors: [{ ref: actor, role: 'actor' }, ...targetCodes.map((ref) => ({ ref, role: 'target' }))],
    sources: [{ sourceId, label: '', title: text(claimOriginal), url: safeUrl(url), publishedAt }, ...extraSources],
    signalCount,
  };
}

const FR_SKIP = /\b(?:general licen[cs]es?|revocations?|withdrawals?|extension of time|opportunity to request administrative review)\b/i;
const FR_TOPICS = { sanctions: '제재', 'export-control': '수출 통제', tariff: '관세' };

function federalRegisterAlerts(payload, now) {
  const alerts = [];
  for (const row of rows(payload?.items)) {
    const topic = FR_TOPICS[row?.topic];
    const at = timestamp(row?.filedAt ?? row?.date);
    const title = text(row?.title);
    // 대상국이 적힌 공시만 올린다. 대상국이 없는 정정·행정 공고는 경보가 아니다.
    const targets = rows(row.countries).filter((target) => iso2(target) && iso2(target) !== 'US');
    if (!topic || !row.id || !title || !targets.length || FR_SKIP.test(title) || !within(at, now, POLICY_LOOKBACK_DAYS)) continue;
    alerts.push(policyAlert({
      sourceId: 'federal-register', actor: 'US', targets, url: row.url, publishedAt: at, key: row.id,
      claimKo: `미국 연방관보 ${topic} 공시: ${title}`, claimOriginal: title,
    }));
  }
  return alerts;
}

function sanctionsChangeAlerts(payload, now) {
  const batches = new Map();
  for (const row of rows(payload?.events)) {
    if (row?.op !== 'added' || row.list !== 'SDN' || !row.id) continue;
    const at = timestamp(row.effectiveAt || row.at);
    if (!within(at, now, POLICY_LOOKBACK_DAYS)) continue;
    for (const raw of rows(row.cc)) {
      const target = iso2(raw);
      if (!target || target === 'US') continue;
      const day = Math.floor(at / DAY);
      const key = `${target}:${day}`;
      if (!batches.has(key)) batches.set(key, { target, day, at, ids: new Set() });
      const batch = batches.get(key);
      batch.at = Math.max(batch.at, at);
      batch.ids.add(row.id);
    }
  }
  return [...batches.values()].map(({ target, day, at, ids }) => policyAlert({
    sourceId: 'ofac-sdn', actor: 'US', targets: [target], publishedAt: at, key: `${target}:${day}`,
    url: 'https://sanctionslistservice.ofac.treas.gov/api/PublicationPreview/exports/sdn_advanced.xml',
    claimKo: `미국 OFAC가 ${nameKo(target)} 관련 ${ids.size}건을 SDN 제재 명단에 추가`,
    claimOriginal: `${ids.size} OFAC SDN list additions associated with ${target}`,
  }));
}

const LIST_SOURCE_ID = { EU: 'eu-official', GB: 'uk-official', UN: 'un-official' };

function globalPolicyAlerts(payload, now) {
  const alerts = [];
  const active = (status) => ['ok', 'retained'].includes(status);
  // 같은 명단·발표 주체·대상국·같은 날(UTC)의 추가는 레짐이 달라도 한 묶음이다.
  const batches = new Map();
  for (const list of Object.values(payload?.lists ?? {})) {
    if (!active(list?.status)) continue;
    for (const action of rows(list.actions)) {
      const at = timestamp(action?.at);
      if (!GLOBAL_LISTS[action?.list] || !within(at, now, POLICY_LOOKBACK_DAYS)) continue;
      for (const [target, count] of Object.entries(action.targets ?? {})) {
        const code = iso2(target);
        if (!code || !Number.isFinite(count) || count < 1) continue;
        const actor = text(action.actor, 8);
        const key = `${action.list}:${actor}:${code}:${Math.floor(at / DAY)}`;
        if (!batches.has(key)) batches.set(key, { key, list: action.list, actor, code, items: [] });
        batches.get(key).items.push({ at, count, regime: text(action.regime, 60), url: action.url });
      }
    }
  }
  for (const { key, list, actor, code, items } of batches.values()) {
    items.sort((a, b) => a.at - b.at || a.regime.localeCompare(b.regime, 'en'));
    const total = items.reduce((sum, item) => sum + item.count, 0);
    const regimes = [...new Set(items.map((item) => item.regime).filter(Boolean))];
    const regimeKo = regimes.length > 2 ? `${regimes.slice(0, 2).join(', ')} 외 ${regimes.length - 2}건` : regimes.join(', ');
    const sourceId = LIST_SOURCE_ID[list] ?? 'gov-official';
    const claimOriginal = `${total} new listing${total === 1 ? '' : 's'} naming ${code} under ${regimes.slice(0, 3).join(', ')} (${text(list, 8)})`;
    const [first, ...rest] = items;
    alerts.push(policyAlert({
      sourceId, actor, targets: [code], url: first.url, publishedAt: first.at, key,
      claimKo: `${nameKo(actor)}가 ${nameKo(code)} 관련 ${total}건을 ${text(list, 8)} 제재 명단에 추가${regimeKo ? ` (${regimeKo})` : ''}`,
      claimOriginal: text(claimOriginal),
      extraSources: rest.map((item) => ({
        sourceId, label: '', title: text(`${item.count} listing${item.count === 1 ? '' : 's'} under ${item.regime} (${text(list, 8)})`), url: safeUrl(item.url), publishedAt: item.at,
      })),
      signalCount: items.length,
    }));
  }
  for (const item of rows(payload?.tradeDefence?.items)) {
    const at = timestamp(item?.at);
    if (!item?.celex || !within(at, now, POLICY_LOOKBACK_DAYS)) continue;
    alerts.push(policyAlert({
      sourceId: 'eu-official', actor: 'EU', targets: rows(item.targets), url: item.url, publishedAt: at, key: `trade:${item.celex}`,
      claimKo: `EU 무역구제 조치(${text(item.stage, 24) || '결정'}): ${text(item.title, 160)}`, claimOriginal: text(item.title),
    }));
  }
  if (active(payload?.restrictive?.status)) {
    for (const item of rows(payload.restrictive.items)) {
      const at = timestamp(item?.at);
      const id = item?.eventId || item?.celex;
      if (!id || !within(at, now, POLICY_LOOKBACK_DAYS)) continue;
      alerts.push(policyAlert({
        sourceId: 'eu-official', actor: 'EU', targets: rows(item.targets), url: item.url, publishedAt: at, key: `restrictive:${id}`,
        claimKo: `EU 제한 조치: ${text(item.title, 180)}`, claimOriginal: text(item.title),
      }));
    }
  }
  for (const key of TRADE_ACTION_SOURCES) {
    const source = payload?.tradeActions?.[key];
    if (!active(source?.status)) continue;
    for (const item of rows(source.items)) {
      const at = timestamp(item?.at);
      if (item?.actor !== key || !item.id || !within(at, now, POLICY_LOOKBACK_DAYS)) continue;
      alerts.push(policyAlert({
        sourceId: key === 'GB' ? 'uk-official' : 'gov-official', actor: key, targets: rows(item.targets), url: item.url, publishedAt: at,
        key: `${key}:${item.id}`, claimKo: `${nameKo(key)} 무역 조치: ${text(item.title, 180)}`, claimOriginal: text(item.title),
      }));
    }
  }
  return alerts;
}

// ── 조립 ─────────────────────────────────────────────────────────────────────
/**
 * 모든 입력으로 경보 읽기 모델을 만든다. 순수 함수(now와 이전 경보만 받는다).
 *
 * @param {Record<string, any>} inputs KEYS의 이름 → 저장소 값(없으면 null)
 * @param {number} now
 * @param {any[]} [previous] 직전 alerts:v1의 경보. 상태 변경 이력과 최초 발견 시각을 이어 간다.
 * @param {Set<string>} [revoked] 철회된 뉴스 URL
 */
export function buildAlerts(inputs, now, previous = [], revoked = new Set()) {
  const before = new Map(rows(previous).filter((alert) => alert?.id).map((alert) => [alert.id, alert]));
  const drafts = [
    ...newsAlerts(inputs.newsEvents, revoked, now),
    ...ukmtoAlerts(inputs.ukmto, now),
    ...iodaAlerts(inputs.ioda, now),
    ...federalRegisterAlerts(inputs.federalRegister, now),
    ...sanctionsChangeAlerts(inputs.sanctionsChanges, now),
    ...globalPolicyAlerts(inputs.globalPolicy, now),
  ];
  const byId = new Map();
  for (const draft of drafts) if (draft.id && !byId.has(draft.id)) byId.set(draft.id, draft);
  const alerts = [];
  for (const draft of byId.values()) {
    const prior = before.get(draft.id);
    const result = evaluateAlertState({
      kind: draft.kind, sources: draft.sources, physical: [], now,
      firstSeenAt: Number.isFinite(prior?.firstSeenAt) && prior.firstSeenAt > 0 ? prior.firstSeenAt : undefined,
    });
    const publishedTimes = result.sources.map((source) => source.publishedAt);
    const history = rows(prior?.history).slice(-MAX_HISTORY);
    if (!prior || prior.status !== result.status || prior.statusRule !== result.ruleId) {
      history.push({ at: now, from: prior?.status ?? '', to: result.status, ruleId: result.ruleId });
    }
    alerts.push({
      id: draft.id, kind: draft.kind, claimKo: draft.claimKo, claimOriginal: draft.claimOriginal, place: draft.place,
      occurredAt: draft.occurredAt, firstSeenAt: result.firstSeenAt, lastSeenAt: publishedTimes.length ? Math.max(...publishedTimes) : result.firstSeenAt,
      actors: draft.actors, signalCount: draft.signalCount ?? 1,
      sources: result.sources.map((source) => ({
        family: source.family, label: source.label, url: source.url, title: source.title, publishedAt: source.publishedAt,
        class: source.class, stance: source.stance, aiExtracted: source.aiExtracted, independent: source.independent, inWindow: source.inWindow,
      })),
      physical: [],
      status: result.status, statusRule: result.ruleId, reasonKo: result.reasonKo, disputed: result.disputed,
      counts: result.counts,
      contradictions: [],
      history: history.slice(-MAX_HISTORY),
    });
  }
  // 최근에 갱신된 경보가 먼저다. 같은 시각이면 상태가 강한 쪽이 앞선다.
  alerts.sort((a, b) => b.lastSeenAt - a.lastSeenAt || STATUS_RANK[a.status] - STATUS_RANK[b.status] || a.id.localeCompare(b.id, 'en'));
  const kept = alerts.slice(0, MAX_ALERTS);
  const byStatus = Object.fromEntries(Object.keys(STATUS_RANK).map((status) => [status, 0]));
  const byKind = Object.fromEntries(ALERT_KINDS.map((kind) => [kind, 0]));
  for (const alert of kept) {
    byStatus[alert.status] += 1;
    byKind[alert.kind] += 1;
  }
  const sources = Object.keys(KEYS).map((id) => ({ id, status: inputs[id] == null ? 'missing' : 'available' }));
  return { generatedAt: now, schemaVersion: ALERTS_SCHEMA_VERSION, alerts: kept, summary: { total: kept.length, byStatus, byKind }, sources };
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  loadEnvFile(import.meta.url);
  await runSeed('alerts', 'alerts', ALERTS_KEY, async () => {
    const fetched = await Promise.all(Object.entries(KEYS).map(async ([name, key]) => [name, await readCanonicalValue(key, { strict: true })]));
    if (!fetched.some(([, value]) => value != null)) throw new Error('No alert inputs in the personal store');
    const inputs = Object.fromEntries(fetched);
    const previous = await readCanonicalValue(ALERTS_KEY, { strict: true });
    const revoked = inputs.newsEvents ? await readNewsEventRevocations().catch(() => {
      console.warn('Cannot read digest revocations; omitting extracted news alerts');
      inputs.newsEvents = null;
      return new Set();
    }) : new Set();
    return buildAlerts(inputs, Date.now(), previous?.alerts, revoked);
  }, {
    ttlSeconds: 3 * 3600,
    declareRecords: (data) => data.alerts.length,
    schemaVersion: ALERTS_SCHEMA_VERSION,
    sourceVersion: 'alerts-v1',
    maxStaleMin: 45,
    zeroIsValid: true,
    afterFreshness: () => markActivated('seed-activated:alerts'),
  });
}
