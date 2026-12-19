// 경보 수집기(scripts/seed-alerts.mjs)의 읽기 모델 조립. 네트워크도 저장소도 쓰지 않는다.
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { ALERTS_KEY, buildAlerts, countryPlace } from '../scripts/seed-alerts.mjs';
import { DEFAULT_COLLECTORS, STANDALONE_INTERVAL_MIN } from '../scripts/personal-collect.mjs';

const H = 3_600_000;
const NOW = Date.parse('2026-12-19T12:00:00Z');

const conflictEvent = (id, { source, title, summary, hoursAgo = 2, actor = 'RU', target = 'UA', snippet = '', severity = 3 }) => ({
  id: `${id}:conflict:${actor}:${target}`, actor, target, kind: 'conflict', direction: 'directed', severity, summary,
  item: { id, title, snippet, source, url: `https://example.test/${id}`, publishedAt: NOW - hoursAgo * H },
});
const news = (events) => ({ status: 'ok', events });
const build = (inputs, previous = [], revoked = new Set()) => buildAlerts(inputs, NOW, previous, revoked);
const byKind = (result, kind) => result.alerts.filter((alert) => alert.kind === kind);

test('the collector is scheduled after every input it reads', () => {
  assert.equal(ALERTS_KEY, 'alerts:v1');
  const at = (name) => DEFAULT_COLLECTORS.indexOf(name);
  assert.ok(at('alerts') > 0);
  for (const input of ['news-events', 'ukmto-incidents', 'ioda-outages', 'federal-register', 'global-policy-actions']) {
    assert.ok(at(input) >= 0 && at(input) < at('alerts'), input);
  }
  assert.ok(at('alerts') < at('world-overview'));
  assert.ok(STANDALONE_INTERVAL_MIN.alerts <= 15);
});

test('two outlets reporting the same strike become one confirmed alert with both sources', () => {
  const result = build({ newsEvents: news([
    conflictEvent('a1', { source: 'Reuters World', title: 'Russia strikes Kyiv with missiles, 7 killed', summary: '러시아가 키이우를 미사일로 공격해 7명이 숨졌다', hoursAgo: 3 }),
    conflictEvent('b1', { source: 'Meduza', title: 'Russia strikes Kyiv with missiles, seven killed', summary: '러시아의 키이우 미사일 공격으로 7명이 숨졌다', hoursAgo: 2 }),
  ]) });
  const alerts = byKind(result, 'strike');
  assert.equal(alerts.length, 1);
  assert.equal(alerts[0].status, 'confirmed');
  assert.equal(alerts[0].statusRule, 'R-CONFIRM-2FAM');
  assert.equal(alerts[0].sources.length, 2);
  assert.equal(alerts[0].counts.independentFamilies, 2);
  assert.equal(alerts[0].place.iso2, 'UA');
  // 제목이 키이우를 말하므로 도시 정밀도다.
  assert.equal(alerts[0].place.precision, 'city');
  assert.equal(alerts[0].firstSeenAt, NOW - 3 * H);
  assert.deepEqual(alerts[0].history.map((entry) => [entry.from, entry.to]), [['', 'confirmed']]);
});

test('different stories between the same countries stay separate alerts', () => {
  const result = build({ newsEvents: news([
    conflictEvent('a1', { source: 'Reuters World', title: 'Russia strikes Kyiv with missiles, 7 killed', summary: '러시아가 키이우를 미사일로 공격했다' }),
    conflictEvent('b1', { source: 'Meduza', title: 'Drone hits oil depot near Kharkiv overnight', summary: '러시아 드론이 하르키우 인근 유류 저장소를 타격했다' }),
  ]) });
  assert.equal(byKind(result, 'strike').length, 2);
  assert.ok(byKind(result, 'strike').every((alert) => alert.status !== 'confirmed'));
});

test('a story more than 24 hours after the first report is a new alert', () => {
  const result = build({ newsEvents: news([
    conflictEvent('a1', { source: 'Reuters World', title: 'Russia strikes Kyiv with missiles, 7 killed', summary: '러시아가 키이우를 미사일로 공격했다', hoursAgo: 40 }),
    conflictEvent('b1', { source: 'Meduza', title: 'Russia strikes Kyiv with missiles, 7 killed', summary: '러시아가 키이우를 미사일로 공격했다', hoursAgo: 2 }),
  ]) });
  assert.equal(byKind(result, 'strike').length, 2);
});

test('a single tier1 report is likely, an unlisted outlet is single, state outlets are party-only', () => {
  const result = build({ newsEvents: news([
    conflictEvent('a1', { source: 'BBC World', title: 'Israel shells UN site in Syria, two dead', summary: '이스라엘이 시리아 유엔 시설을 포격했다', actor: 'IL', target: 'SY' }),
    conflictEvent('b1', { source: 'Totally New Feed', title: 'Missile hits depot in Odesa region', summary: '오데사 지역 보급 창고에 미사일이 떨어졌다', target: 'UA' }),
    conflictEvent('c1', { source: 'TASS', title: 'Ukrainian drones shot down over Bryansk', summary: '우크라이나 드론이 브랸스크 상공에서 격추됐다', actor: 'UA', target: 'RU' }),
  ]) });
  const status = Object.fromEntries(byKind(result, 'strike').map((alert) => [alert.claimOriginal.split(' ')[0], alert.status]));
  assert.deepEqual(status, { Israel: 'likely', Missile: 'single', Ukrainian: 'party-only' });
  assert.equal(result.summary.byStatus.likely, 1);
  assert.equal(result.summary.byStatus.single, 1);
  assert.equal(result.summary.byStatus['party-only'], 1);
});

test('news alerts older than 72 hours without reinforcement expire; revoked urls and other kinds are ignored', () => {
  const result = build({ newsEvents: news([
    conflictEvent('old', { source: 'Meduza', title: 'Shelling reported near Donetsk', summary: '도네츠크 인근 포격이 보고됐다', hoursAgo: 100 }),
    conflictEvent('gone', { source: 'Reuters World', title: 'Revoked report', summary: '철회된 보도', hoursAgo: 1 }),
    { ...conflictEvent('tariff', { source: 'Reuters World', title: 'New tariff announced', summary: '새 관세' }), kind: 'tariffs' },
    conflictEvent('self', { source: 'Reuters World', title: 'Same side', summary: '같은 편', actor: 'UA', target: 'UA' }),
  ]) }, [], new Set(['https://example.test/gone']));
  const alerts = byKind(result, 'strike');
  assert.equal(alerts.length, 1);
  assert.equal(alerts[0].status, 'expired');
  assert.equal(alerts[0].statusRule, 'R-EXPIRE');
});

test('UKMTO incidents are official, located by their own coordinates; advisories and old or unplaced reports are handled', () => {
  const result = build({ ukmto: { incidents: [
    { id: 'ukmto-1', incidentNumber: 1, incidentType: 'Attack', place: 'Gulf of Aden', description: 'Tanker hit', occurredAt: NOW - 5 * H, location: { latitude: 11.8, longitude: 43.6 } },
    { id: 'ukmto-2', incidentNumber: 2, incidentType: 'Hijack', place: 'Somali Basin', description: 'x', occurredAt: NOW - 6 * H, location: { latitude: 0, longitude: 0 } },
    { id: 'ukmto-3', incidentNumber: 3, incidentType: 'Advisory', place: 'Red Sea', description: 'x', occurredAt: NOW - 1 * H, location: { latitude: 15, longitude: 40 } },
    { id: 'ukmto-4', incidentNumber: 4, incidentType: 'Attack', place: 'Old', description: 'x', occurredAt: NOW - 20 * 24 * H, location: { latitude: 1, longitude: 1 } },
  ] } });
  const alerts = byKind(result, 'maritime');
  assert.equal(alerts.length, 2);
  assert.ok(alerts.every((alert) => alert.status === 'confirmed' && alert.statusRule === 'R-CONFIRM-OFFICIAL'));
  const located = alerts.find((alert) => alert.claimKo.includes('#1'));
  const unplaced = alerts.find((alert) => alert.claimKo.includes('#2'));
  assert.deepEqual([located.place.precision, located.place.lat], ['point', 11.8]);
  assert.deepEqual([unplaced.place.precision, unplaced.place.lat, unplaced.place.lon], ['none', 0, 0]);
});

test('IODA outages: only medium and high strength become alerts, located at the country centroid', () => {
  const outage = (id, severity, hoursAgo = 5) => ({ id, iso2: 'IR', countryName: 'Iran', start: NOW - hoursAgo * H, end: NOW - 1 * H, severity, signals: ['bgp'], score: 100, url: 'https://ioda.example/IR' });
  const result = build({ ioda: { outages: [outage('i1', 'high'), outage('i2', 'medium'), outage('i3', 'low'), outage('i4', 'high', 24 * 30)] } });
  const alerts = byKind(result, 'outage');
  // 같은 나라의 중간·높음 신호 두 개는 한 경보로 합쳐지고, 낮은 강도와 오래된 신호는 들어오지 않는다.
  assert.equal(alerts.length, 1);
  assert.equal(alerts[0].signalCount, 2);
  assert.ok(alerts.every((alert) => alert.status === 'confirmed' && alert.place.iso2 === 'IR' && alert.place.precision === 'country'));
});

test('policy alerts come only from official records and are confirmed', () => {
  const result = build({
    federalRegister: { items: [
      { id: 'fr-1', title: 'Additions to the Entity List', topic: 'export-control', countries: ['Malaysia'], type: 'Rule', url: 'https://www.federalregister.gov/d/fr-1', filedAt: NOW - 6 * H },
      { id: 'fr-2', title: 'Administrative notice; Correction', topic: 'export-control', countries: [], type: 'Rule', url: 'https://www.federalregister.gov/d/fr-2', filedAt: NOW - 6 * H },
      { id: 'fr-3', title: 'General License 12 authorizing wind-down', topic: 'sanctions', countries: ['Russia'], type: 'Rule', url: 'https://www.federalregister.gov/d/fr-3', filedAt: NOW - 6 * H },
      { id: 'fr-4', title: 'Wine imports', topic: 'other', countries: ['France'], type: 'Rule', url: 'https://www.federalregister.gov/d/fr-4', filedAt: NOW - 6 * H },
    ] },
    sanctionsChanges: { events: [
      { at: NOW - 30 * H, effectiveAt: String(NOW - 30 * H), op: 'added', list: 'SDN', id: 'SDN:1', cc: ['IR'] },
      { at: NOW - 30 * H, effectiveAt: String(NOW - 30 * H), op: 'added', list: 'SDN', id: 'SDN:2', cc: ['IR'] },
      { at: NOW - 30 * H, effectiveAt: String(NOW - 30 * H), op: 'removed', list: 'SDN', id: 'SDN:3', cc: ['IR'] },
    ] },
    globalPolicy: { lists: { EU: { status: 'ok', actions: [{ list: 'EU', actor: 'EU', source: 'EU Financial Sanctions Files', regime: 'HR', at: NOW - 40 * H, count: 2, targets: { HT: 2 }, url: 'https://eur-lex.europa.eu/x' }] } } },
  });
  const policy = byKind(result, 'policy');
  assert.equal(policy.length, 3);
  assert.ok(policy.every((alert) => alert.status === 'confirmed' && alert.statusRule === 'R-CONFIRM-OFFICIAL'));
  assert.ok(policy.some((alert) => alert.claimKo.includes('2건') && alert.place.iso2 === 'IR'));
  assert.ok(policy.some((alert) => alert.place.iso2 === 'MY'));
  assert.ok(policy.some((alert) => alert.place.iso2 === 'HT' && alert.actors.some((actor) => actor.ref === 'EU')));
});

test('state changes are recorded with their rule, and firstSeenAt survives across runs', () => {
  const inputs = (events) => ({ newsEvents: news(events) });
  const first = build(inputs([conflictEvent('a1', { source: 'Meduza', title: 'Russia strikes Kyiv with missiles, 7 killed', summary: '러시아가 키이우를 미사일로 공격했다', hoursAgo: 30 })]));
  const [single] = first.alerts;
  assert.equal(single.status, 'single');
  const second = build(inputs([
    conflictEvent('a1', { source: 'Meduza', title: 'Russia strikes Kyiv with missiles, 7 killed', summary: '러시아가 키이우를 미사일로 공격했다', hoursAgo: 30 }),
    conflictEvent('b1', { source: 'Reuters World', title: 'Russia strikes Kyiv with missiles, 7 killed', summary: '러시아가 키이우를 미사일로 공격했다', hoursAgo: 8 }),
  ]), first.alerts);
  const [confirmed] = second.alerts;
  assert.equal(confirmed.id, single.id);
  assert.equal(confirmed.status, 'confirmed');
  assert.deepEqual(confirmed.history.map((entry) => [entry.from, entry.to, entry.ruleId]),
    [['', 'single', 'R-SINGLE'], ['single', 'confirmed', 'R-CONFIRM-2FAM']]);
  // 같은 상태가 이어지면 이력이 늘지 않는다.
  const third = build(inputs([
    conflictEvent('a1', { source: 'Meduza', title: 'Russia strikes Kyiv with missiles, 7 killed', summary: '러시아가 키이우를 미사일로 공격했다', hoursAgo: 30 }),
    conflictEvent('b1', { source: 'Reuters World', title: 'Russia strikes Kyiv with missiles, 7 killed', summary: '러시아가 키이우를 미사일로 공격했다', hoursAgo: 8 }),
  ]), second.alerts);
  assert.equal(third.alerts[0].history.length, 2);
});

test('missing inputs are reported, never invented, and an empty store yields an empty list', () => {
  const result = build({});
  assert.deepEqual(result.alerts, []);
  assert.equal(result.summary.total, 0);
  assert.ok(result.sources.every((source) => source.status === 'missing'));
  assert.equal(build({ ukmto: { incidents: [] } }).sources.find((source) => source.id === 'ukmto').status, 'available');
});

test('alerts are ordered newest first by last update and the output is deterministic', () => {
  const inputs = {
    newsEvents: news([conflictEvent('b1', { source: 'Meduza', title: 'Shelling near Sumy', summary: '수미 인근 포격', hoursAgo: 1 })]),
    ukmto: { incidents: [{ id: 'ukmto-9', incidentNumber: 9, incidentType: 'Attack', place: 'Red Sea', description: 'x', occurredAt: NOW - 8 * H, location: { latitude: 14, longitude: 41 } }] },
  };
  const a = build(inputs);
  // 단독이어도 더 최근에 갱신된 경보가 확인 경보보다 앞선다.
  assert.deepEqual(a.alerts.map((alert) => alert.status), ['single', 'confirmed']);
  assert.ok(a.alerts[0].lastSeenAt > a.alerts[1].lastSeenAt);
  assert.deepEqual(a, build(inputs));
});

const outageRow = (id, hoursAgo, extra = {}) => ({ id, iso2: 'DE', countryName: 'Germany', start: NOW - hoursAgo * H, end: NOW - 1 * H, severity: 'medium', signals: ['bgp'], score: 100, url: 'https://ioda.example/DE', ...extra });

test('repeated IODA signals for one country become one alert with every source, a count and first/last times', () => {
  const result = build({ ioda: { outages: [
    outageRow('ioda-de-bgp-1', 40), outageRow('ioda-de-ping-1', 30, { signals: ['ping-slash24'] }),
    outageRow('ioda-de-bgp-2', 20, { severity: 'high' }), outageRow('ioda-de-ping-2', 6, { signals: ['ping-slash24', 'darknet'] }),
    outageRow('ioda-fr-bgp-1', 10, { iso2: 'FR', countryName: 'France' }),
  ] } });
  const alerts = byKind(result, 'outage');
  assert.equal(alerts.length, 2);
  const de = alerts.find((alert) => alert.place.iso2 === 'DE');
  assert.equal(de.signalCount, 4);
  assert.equal(de.sources.length, 4);
  assert.deepEqual([de.firstSeenAt, de.lastSeenAt], [NOW - 40 * H, NOW - 6 * H]);
  assert.equal(de.status, 'confirmed');
  assert.equal(de.statusRule, 'R-CONFIRM-OFFICIAL');
  assert.equal(de.claimKo.split('인터넷 연결 장애 감지').length, 2);
  assert.match(de.claimKo, /강도 높음/);
  assert.match(de.claimKo, /bgp·ping-slash24·darknet/);
  assert.equal(alerts.find((alert) => alert.place.iso2 === 'FR').signalCount, 1);
});

test('IODA signals more than 24 hours apart for one country stay separate alerts, and ids are stable across runs', () => {
  const inputs = { ioda: { outages: [outageRow('a', 100), outageRow('b', 90), outageRow('c', 20), outageRow('d', 10)] } };
  const first = build(inputs);
  const alerts = byKind(first, 'outage');
  assert.deepEqual(alerts.map((alert) => alert.signalCount).sort(), [2, 2]);
  assert.equal(new Set(alerts.map((alert) => alert.id)).size, 2);
  assert.deepEqual(first, build(inputs));
});

test('UKMTO reports that share an incident number are one alert', () => {
  const result = build({ ukmto: { incidents: [
    { id: 'ukmto-7-a', incidentNumber: 7, incidentType: 'Attack', place: 'Red Sea', description: 'first', occurredAt: NOW - 9 * H, location: { latitude: 14, longitude: 41 } },
    { id: 'ukmto-7-b', incidentNumber: 7, incidentType: 'Attack', place: 'Red Sea', description: 'update', occurredAt: NOW - 5 * H, location: { latitude: 14.1, longitude: 41 } },
    { id: 'ukmto-8', incidentNumber: 8, incidentType: 'Attack', place: 'Red Sea', description: 'other', occurredAt: NOW - 4 * H, location: { latitude: 13, longitude: 42 } },
  ] } });
  const alerts = byKind(result, 'maritime');
  assert.equal(alerts.length, 2);
  const merged = alerts.find((alert) => alert.claimKo.includes('#7'));
  assert.equal(merged.signalCount, 2);
  assert.equal(merged.sources.length, 2);
  assert.deepEqual([merged.firstSeenAt, merged.lastSeenAt], [NOW - 9 * H, NOW - 5 * H]);
});

test('sanctions-list additions for one list, actor, target and day merge across regimes', () => {
  const action = (regime, hoursAgo, count, target = 'IR') => ({ list: 'EU', actor: 'EU', source: 'EU Financial Sanctions Files', regime, at: NOW - hoursAgo * H, count, targets: { [target]: count }, url: `https://eur-lex.europa.eu/${regime}` });
  const result = build({ globalPolicy: { lists: { EU: { status: 'ok', actions: [
    action('IRN', 30, 2), action('HR', 29, 1), action('TERR', 28, 3), action('IRN', 80, 1), action('HR', 29, 4, 'RU'),
  ] } } } });
  const policy = byKind(result, 'policy');
  const iran = policy.filter((alert) => alert.place.iso2 === 'IR');
  assert.equal(iran.length, 2);
  const batch = iran.find((alert) => alert.signalCount === 3);
  assert.ok(batch, 'one batch holds the three same-day actions');
  assert.equal(batch.sources.length, 3);
  assert.match(batch.claimKo, /6건/);
  assert.equal(policy.filter((alert) => alert.place.iso2 === 'RU').length, 1);
});

test('a news alert is placed at the city its headline names, and stays at the country centroid otherwise', () => {
  const result = build({ newsEvents: news([
    conflictEvent('a1', { source: 'Reuters World', title: 'Russia strikes Kharkiv with missiles, 7 killed', summary: '러시아가 하르키우를 미사일로 공격해 7명이 숨졌다', hoursAgo: 3 }),
    conflictEvent('b1', { source: 'Reuters World', title: 'Missiles hit Kyiv and Lviv overnight', summary: '키이우와 리비우에 미사일이 떨어졌다', hoursAgo: 3 }),
    conflictEvent('c1', { source: 'Meduza', title: 'Shelling reported across the front', summary: '전선 전역에서 포격이 보고됐다', hoursAgo: 3 }),
    conflictEvent('d1', { source: 'BBC World', title: 'Drone attack on Novorossiysk port', summary: '드론이 노보로시스크 항구를 공격했다', hoursAgo: 3, actor: 'UA', target: 'RU' }),
    conflictEvent('e1', { source: 'BBC World', title: 'Fighting erupts near Chernihiv Oblast border', summary: '체르니히우 접경에서 교전이 벌어졌다', hoursAgo: 3 }),
  ]) });
  const by = (word) => result.alerts.find((alert) => alert.claimOriginal.includes(word));
  assert.deepEqual([by('Kharkiv').place.name, by('Kharkiv').place.precision, by('Kharkiv').place.iso2], ['하르키우', 'city', 'UA']);
  assert.ok(by('Kharkiv').place.lat > 49 && by('Kharkiv').place.lat < 51);
  // 서로 다른 두 도시를 말하면 어느 쪽인지 모르므로 나라 중심점이다.
  assert.equal(by('Kyiv').place.precision, 'country');
  assert.equal(by('front').place.precision, 'country');
  assert.deepEqual([by('Novorossiysk').place.iso2, by('Novorossiysk').place.precision], ['RU', 'city']);
  assert.equal(by('Chernihiv').place.precision, 'region');
});

test('country places use the centroid and say so; an unknown code is not placed', () => {
  assert.equal(countryPlace('KR').precision, 'country');
  assert.notEqual(countryPlace('KR').lat, 0);
  assert.deepEqual([countryPlace('').precision, countryPlace('ZZ').precision], ['none', 'none']);
});
