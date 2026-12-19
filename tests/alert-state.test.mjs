// 경보 상태 엔진(shared/alert-state.js)의 규칙표(spec §4.2)를 행마다 고정한다.
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { ALERT_WINDOW_MS, evaluateAlertState } from '../shared/alert-state.js';
import { OUTLET_TIER_CONFLICTS, OUTLET_TIERS, outletClassForFamily } from '../shared/outlet-tiers.js';
import { publisherFamilyFor } from '../shared/publisher-families.js';

const H = 60 * 60 * 1000;
const NOW = Date.parse('2026-12-19T12:00:00Z');

/** 뉴스 출처 하나. 입장은 기본 supports. */
const news = (label, hoursAgo = 2, extra = {}) => ({
  label, title: `Strike hits port city (${label})`, url: `https://example.test/${encodeURIComponent(label)}/${hoursAgo}`,
  publishedAt: NOW - hoursAgo * H, stance: 'supports', aiExtracted: true, ...extra,
});
const official = (sourceId, hoursAgo = 2, extra = {}) => ({
  sourceId, title: `${sourceId} notice`, url: `https://example.test/${sourceId}`, publishedAt: NOW - hoursAgo * H, ...extra,
});
const evaluate = (kind, sources, extra = {}) => evaluateAlertState({ kind, sources, now: NOW, ...extra });

test('outlet tier table has no conflicting family and resolves what it lists', () => {
  assert.deepEqual(OUTLET_TIER_CONFLICTS, []);
  assert.equal(outletClassForFamily(publisherFamilyFor('Reuters World')), 'wire');
  assert.equal(outletClassForFamily(publisherFamilyFor('BBC Asia')), 'major'); // 같은 계열의 다른 판
  assert.equal(outletClassForFamily(publisherFamilyFor('Meduza')), 'regional');
  assert.equal(outletClassForFamily(publisherFamilyFor('TASS')), 'party');
  assert.equal(outletClassForFamily(publisherFamilyFor('Some Brand New Feed')), 'unknown');
  for (const labels of Object.values(OUTLET_TIERS)) assert.ok(labels.every((label) => typeof label === 'string' && label.trim()));
});

test('R-CONTRA: a tier1 contradiction with fewer than two supporting families wins first', () => {
  const result = evaluate('strike', [news('Meduza'), news('AP News', 1, { stance: 'contradicts' })]);
  assert.equal(result.status, 'contradicted');
  assert.equal(result.ruleId, 'R-CONTRA');
  assert.match(result.reasonKo, /반대 보도 1곳/);
  assert.equal(result.disputed, false);
});

test('R-CONTRA outranks an official source that supports the claim when support is under two families', () => {
  const result = evaluate('maritime', [official('ukmto'), news('Reuters World', 1, { stance: 'contradicts' })]);
  assert.equal(result.ruleId, 'R-CONTRA');
});

test('R-CONTRA does not fire when two independent families support: the state holds and the alert is disputed', () => {
  const result = evaluate('strike', [news('Reuters World'), news('Meduza'), news('BBC World', 1, { stance: 'contradicts' })]);
  assert.equal(result.status, 'confirmed');
  assert.equal(result.ruleId, 'R-CONFIRM-2FAM');
  assert.equal(result.disputed, true);
});

test('a contradiction from a regional outlet alone does not hide an alert, it only disputes it', () => {
  const result = evaluate('strike', [news('BBC World'), news('Meduza', 1, { stance: 'contradicts' })]);
  assert.equal(result.status, 'likely');
  assert.equal(result.ruleId, 'R-LIKELY-TIER1');
  assert.equal(result.disputed, true);
});

test('a party source cannot contradict an alert into contradicted', () => {
  const result = evaluate('strike', [news('Meduza'), news('TASS', 1, { stance: 'contradicts' })]);
  assert.equal(result.status, 'single');
  assert.equal(result.disputed, false);
});

test('R-CONFIRM-OFFICIAL: one official primary source for its own kind confirms', () => {
  const result = evaluate('maritime', [official('ukmto')]);
  assert.equal(result.status, 'confirmed');
  assert.equal(result.ruleId, 'R-CONFIRM-OFFICIAL');
  assert.match(result.reasonKo, /UKMTO/);
});

test('an official source outside its own kind is not a primary source for the claim', () => {
  const result = evaluate('strike', [official('ukmto')]);
  assert.notEqual(result.status, 'confirmed');
  assert.equal(result.counts.independentFamilies, 0);
});

test('an unregistered sourceId is never official', () => {
  const result = evaluate('policy', [official('made-up-feed')]);
  assert.notEqual(result.status, 'confirmed');
});

test('R-CONFIRM-2FAM: two independent families confirm, tier1 is shown', () => {
  const result = evaluate('strike', [news('Reuters World'), news('Meduza')]);
  assert.equal(result.status, 'confirmed');
  assert.equal(result.ruleId, 'R-CONFIRM-2FAM');
  assert.equal(result.counts.independentFamilies, 2);
  assert.match(result.reasonKo, /독립 2곳 · 1등급 포함/);
  const regionalOnly = evaluate('strike', [news('Meduza'), news('Channels TV')]);
  assert.equal(regionalOnly.ruleId, 'R-CONFIRM-2FAM');
  assert.doesNotMatch(regionalOnly.reasonKo, /1등급/);
});

test('two editions of one publisher are one family', () => {
  const result = evaluate('strike', [news('BBC World'), news('BBC Asia'), news('BBC Middle East')]);
  assert.equal(result.counts.independentFamilies, 1);
  assert.equal(result.status, 'likely');
  assert.equal(result.ruleId, 'R-LIKELY-TIER1');
});

test('a trusted origin publisher from an aggregator joins the family of the same wire', () => {
  const result = evaluate('strike', [
    news('Reuters World'),
    news('Google News Search', 2, { originPublisher: 'Reuters', originPublisherTrusted: true }),
  ]);
  assert.equal(result.counts.independentFamilies, 1);
  // 신뢰하지 않는 출처 표기는 무시한다.
  const forged = evaluate('strike', [
    news('Meduza'),
    news('Channels TV', 2, { originPublisher: 'Associated Press', originPublisherTrusted: false }),
  ]);
  assert.equal(forged.counts.independentFamilies, 2);
});

test('syndicated copies of one story count once', () => {
  const lead = 'Missiles struck the port district overnight damaging warehouses and cutting power to several neighbourhoods while rescue crews searched the rubble for survivors until morning';
  const copy = (label, hoursAgo) => ({ ...news(label, hoursAgo), title: 'Missiles strike port district', snippet: lead });
  const result = evaluate('strike', [copy('Reuters World', 3), copy('Meduza', 2)]);
  assert.equal(result.counts.independentFamilies, 1);
  assert.equal(result.status, 'likely');
  // 같은 길이의 서로 다른 글이면 독립이다.
  const independent = evaluate('strike', [
    { ...news('Reuters World'), snippet: lead },
    { ...news('Meduza'), snippet: 'Local officials said an apartment block was hit by drones after sirens sounded across the region and the governor urged residents to stay indoors until the all clear was given later' },
  ]);
  assert.equal(independent.counts.independentFamilies, 2);
});

test('R-LIKELY-TIER1: one tier1 family is likely', () => {
  const result = evaluate('strike', [news('Reuters World')]);
  assert.equal(result.status, 'likely');
  assert.equal(result.ruleId, 'R-LIKELY-TIER1');
  assert.match(result.reasonKo, /1등급 1곳/);
});

test('R-LIKELY-PHYS: one non-tier1 family plus a matching physical observation is likely', () => {
  const result = evaluate('strike', [news('Meduza')], { physical: [{ axis: 'firms', result: 'match' }] });
  assert.equal(result.status, 'likely');
  assert.equal(result.ruleId, 'R-LIKELY-PHYS');
  assert.match(result.reasonKo, /물리 근거 1건/);
});

test('physical evidence never confirms: many matches and one report stay below confirmed', () => {
  const physical = ['firms', 'ukmto', 'ais-gap', 'ioda'].map((axis) => ({ axis, result: 'match' }));
  for (const label of ['Meduza', 'Reuters World']) {
    const result = evaluate('strike', [news(label)], { physical });
    assert.equal(result.status, 'likely', label);
  }
});

test('physical evidence alone, without any report, creates no state above single', () => {
  const unknownOnly = evaluate('strike', [news('Some Brand New Feed')], { physical: [{ axis: 'firms', result: 'match' }] });
  assert.equal(unknownOnly.status, 'single');
  const partyOnly = evaluate('strike', [news('TASS')], { physical: [{ axis: 'firms', result: 'match' }] });
  assert.equal(partyOnly.status, 'party-only');
});

test('none and nodata physical results do not change the state', () => {
  for (const result of ['none', 'nodata']) {
    assert.equal(evaluate('strike', [news('Meduza')], { physical: [{ axis: 'firms', result }] }).status, 'single');
  }
});

test('R-SINGLE: one non-tier1 family without physical evidence is single', () => {
  const result = evaluate('strike', [news('Meduza')]);
  assert.equal(result.status, 'single');
  assert.equal(result.ruleId, 'R-SINGLE');
});

test('unknown labels fail closed: any number of them is single, and they never add to a known family', () => {
  const manyUnknown = evaluate('strike', [news('Brand New Feed A'), news('Brand New Feed B'), news('Brand New Feed C')]);
  assert.equal(manyUnknown.status, 'single');
  assert.equal(manyUnknown.counts.independentFamilies, 0);
  assert.equal(manyUnknown.counts.unknownSources, 3);
  const mixed = evaluate('strike', [news('Reuters World'), news('Brand New Feed A')]);
  assert.equal(mixed.status, 'likely'); // 확인이 아니다
  assert.equal(mixed.counts.independentFamilies, 1);
});

test('a source without an explicit supports stance never counts as corroboration', () => {
  const sources = [news('Reuters World'), { ...news('AP News'), stance: undefined }, { ...news('BBC World'), stance: 'neutral' }];
  const result = evaluate('strike', sources);
  assert.equal(result.counts.independentFamilies, 1);
  assert.equal(result.status, 'likely');
});

test('R-PARTY: state and party sources alone are not independent', () => {
  const result = evaluate('strike', [news('TASS'), news('Xinhua'), news('Pentagon')]);
  assert.equal(result.status, 'party-only');
  assert.equal(result.ruleId, 'R-PARTY');
  assert.equal(result.counts.independentFamilies, 0);
});

test('party sources do not lift a single report to confirmed', () => {
  const result = evaluate('strike', [news('Meduza'), news('TASS'), news('RT')]);
  assert.equal(result.status, 'single');
  assert.equal(result.counts.partySources, 2);
});

test('GDELT-labelled items carry no weight: an unlisted label is unknown, not independent evidence', () => {
  const result = evaluate('strike', [news('GDELT'), news('Meduza')]);
  assert.equal(result.counts.independentFamilies, 1);
  assert.equal(result.status, 'single');
});

test('R-EXPIRE: single and party-only alerts end after the 72 hour window without reinforcement', () => {
  const old = (label) => news(label, 73);
  const single = evaluate('strike', [old('Meduza')]);
  assert.equal(single.status, 'expired');
  assert.equal(single.ruleId, 'R-EXPIRE');
  assert.equal(evaluate('strike', [old('TASS')]).status, 'expired');
  // 창 안에서는 만료하지 않는다.
  assert.equal(evaluate('strike', [news('Meduza', 71)]).status, 'single');
  // 확인·유력은 만료하지 않는다.
  assert.equal(evaluate('strike', [old('Reuters World')]).status, 'likely');
  assert.equal(evaluate('maritime', [official('ukmto', 100)]).status, 'confirmed');
});

test('a report after the window is attached but does not promote an alert', () => {
  const result = evaluate('strike', [news('Meduza', 100), news('Reuters World', 10)]);
  assert.equal(result.status, 'expired');
  assert.equal(result.sources.find((source) => source.label === 'Reuters World').inWindow, false);
  assert.equal(result.sources.find((source) => source.label === 'Reuters World').independent, false);
});

test('a persisted firstSeenAt keeps the window anchored to the first sighting', () => {
  const result = evaluate('strike', [news('Meduza', 1)], { firstSeenAt: NOW - 80 * H });
  assert.equal(result.status, 'expired');
  assert.equal(result.firstSeenAt, NOW - 80 * H);
});

test('sources with no usable time or from the future are ignored', () => {
  const result = evaluate('strike', [
    { ...news('Reuters World'), publishedAt: NOW + H },
    { ...news('AP News'), publishedAt: 0 },
    { ...news('BBC World'), publishedAt: Number.NaN },
  ]);
  assert.equal(result.ruleId, 'R-NOEVIDENCE');
  assert.equal(result.status, 'expired');
});

test('policy rule 7: an official listing is confirmed and a news report on it changes nothing', () => {
  const base = evaluate('policy', [official('ofac-sdn')]);
  const withNews = evaluate('policy', [official('ofac-sdn'), news('Meduza', 1, { stance: 'contradicts' }), news('TASS')]);
  assert.equal(base.status, 'confirmed');
  assert.equal(base.ruleId, 'R-CONFIRM-OFFICIAL');
  assert.equal(withNews.status, 'confirmed');
  assert.equal(withNews.ruleId, 'R-CONFIRM-OFFICIAL');
});

test('the state is a pure function: same input, same output, input untouched', () => {
  const sources = [news('Reuters World'), news('Meduza')];
  const copy = JSON.parse(JSON.stringify(sources));
  const a = evaluate('strike', sources);
  const b = evaluate('strike', sources);
  assert.deepEqual(a, b);
  assert.deepEqual(sources, copy);
  assert.equal(ALERT_WINDOW_MS, 72 * H);
});

test('an empty or malformed source list is handled without throwing', () => {
  for (const sources of [undefined, null, [], [null, 3, 'x']]) {
    assert.equal(evaluate('strike', sources).ruleId, 'R-NOEVIDENCE');
  }
});
