import assert from 'node:assert/strict';
import { test } from 'node:test';
import { buildAlerts } from '../scripts/seed-alerts.mjs';
import { getAlerts } from '../server/worldmonitor/world-overview/v1/get-alerts';
import { worldOverviewHandler } from '../server/worldmonitor/world-overview/v1/handler';
import { createWorldOverviewServiceRoutes, type ServerContext } from '../src/generated/server/worldmonitor/world_overview/v1/service_server';
import { loadAlerts } from '../src/services/alerts';

const NOW = Date.parse('2026-12-19T12:00:00Z');
const H = 3_600_000;
const ctx = {} as ServerContext;
const defaults = { kind: '', status: '', limit: 0 };
const event = (id: string, source: string, title: string, summary: string, hoursAgo: number) => ({
  id: `${id}:conflict:RU:UA`, actor: 'RU', target: 'UA', kind: 'conflict', direction: 'directed', severity: 3, summary,
  item: { id, title, snippet: '', source, url: `https://example.test/${id}`, publishedAt: NOW - hoursAgo * H },
});
const stored = buildAlerts({
  newsEvents: { status: 'ok', events: [
    event('a', 'Reuters World', 'Russia strikes Kyiv with missiles, 7 killed', '러시아가 키이우를 미사일로 공격했다', 3),
    event('b', 'Meduza', 'Russia strikes Kyiv with missiles, 7 killed', '러시아가 키이우를 미사일로 공격했다', 2),
    event('c', 'Meduza', 'Drone hits depot near Sumy overnight', '드론이 수미 인근 저장소를 타격했다', 1),
  ] },
  ukmto: { incidents: [{ id: 'ukmto-1', incidentNumber: 1, incidentType: 'Attack', place: 'Gulf of Aden', description: 'x', occurredAt: NOW - 5 * H, location: { latitude: 11.8, longitude: 43.6 } }] },
}, NOW);

test('returns state, rule, Korean reason and sources for every alert, with counts before filters', async () => {
  const result = await getAlerts(ctx, defaults, async () => stored);
  assert.equal(result.generatedAt, NOW);
  assert.equal(result.alerts.length, 3);
  assert.equal(result.summary?.total, 3);
  assert.deepEqual(result.summary?.byStatus, { confirmed: 2, single: 1 });
  // 최근 갱신 순이다: 단독(1시간 전), 확인(2시간 전), UKMTO(5시간 전).
  assert.deepEqual(result.alerts.map((alert) => alert.status), ['single', 'confirmed', 'confirmed']);
  assert.ok(result.alerts.every((alert) => alert.signalCount === 1));
  const confirmed = result.alerts[1];
  assert.equal(confirmed?.status, 'confirmed');
  assert.ok(confirmed?.statusRule.startsWith('R-'));
  assert.ok(confirmed?.reasonKo);
  const news = result.alerts.find((alert) => alert.kind === 'strike' && alert.sources.length === 2);
  assert.deepEqual(news?.sources.map((source) => [source.label, source.sourceClass, source.independent]).sort(), [['Meduza', 'regional', true], ['Reuters World', 'wire', true]]);
  assert.ok(news?.sources.every((source) => source.publishedAt > 0 && source.stance === 'supports'));
  assert.equal(result.alerts.find((alert) => alert.kind === 'maritime')?.place?.precision, 'point');
});

test('filters by kind and status, limits, and keeps the unfiltered summary', async () => {
  const strikes = await getAlerts(ctx, { ...defaults, kind: ' STRIKE ' }, async () => stored);
  assert.deepEqual(strikes.alerts.map((alert) => alert.kind), ['strike', 'strike']);
  assert.equal(strikes.summary?.total, 3);
  assert.deepEqual((await getAlerts(ctx, { ...defaults, status: 'single' }, async () => stored)).alerts.map((alert) => alert.status), ['single']);
  assert.equal((await getAlerts(ctx, { ...defaults, limit: 1 }, async () => stored)).alerts.length, 1);
});

test('rejects unsupported filters before reading the store', async () => {
  for (const filter of [{ kind: 'tariffs' }, { status: 'maybe' }, { limit: -1 }, { limit: 401 }, { limit: 1.5 }]) {
    await assert.rejects(getAlerts(ctx, { ...defaults, ...filter }, async () => assert.fail('invalid requests must be rejected before Redis')));
  }
});

test('an absent or malformed snapshot is an empty list, never invented alerts', async () => {
  for (const value of [null, undefined, {}, { generatedAt: 'x', alerts: [] }, { generatedAt: NOW, alerts: 'no' }]) {
    const result = await getAlerts(ctx, defaults, async () => value);
    assert.deepEqual([result.generatedAt, result.alerts, result.summary?.total], [0, [], 0]);
  }
  const partial = await getAlerts(ctx, defaults, async () => ({ generatedAt: NOW, alerts: [null, 3, { id: 'x', status: 'single', kind: 'strike' }] }));
  assert.equal(partial.alerts.length, 1);
  assert.equal(partial.alerts[0]?.place?.precision, 'none');
  assert.equal(partial.alerts[0]?.signalCount, 1);
  const merged = await getAlerts(ctx, defaults, async () => ({ generatedAt: NOW, alerts: [{ id: 'm', status: 'confirmed', kind: 'outage', signalCount: 4 }] }));
  assert.equal(merged.alerts[0]?.signalCount, 4);
});

test('browser service reads the generated GET route', async (t) => {
  const routes = createWorldOverviewServiceRoutes({ ...worldOverviewHandler, getAlerts: (context, request) => getAlerts(context, request, async () => stored) });
  const route = routes.find((item) => item.path === '/api/world-overview/v1/get-alerts');
  assert.ok(route);
  const urls: string[] = [];
  t.mock.method(globalThis, 'fetch', async (input: string, init: RequestInit) => {
    const url = new URL(input, 'http://localhost');
    urls.push(url.pathname + url.search);
    assert.equal(init.method, 'GET');
    return route.handler(new Request(url, init));
  });
  const result = await loadAlerts();
  assert.equal(result.alerts.length, 3);
  assert.deepEqual(urls, ['/api/world-overview/v1/get-alerts?limit=400']);
});
