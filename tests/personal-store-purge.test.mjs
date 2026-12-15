// The store purge deletes only what a rule names. These tests pin the rules:
// what goes (retired families, corrupt values, data far past its own budget),
// what never goes (archives, state, live look-alikes) and how the collector
// runs it.
import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync, readdirSync, statSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { createEngine } from '../scripts/local/embedded-store.mjs';
import {
  HARD_LIMIT_FACTOR, ORPHAN_RULES, applyPurge, invalidReason, isProtected, metaFetchedAt, orphanRule, planPurge, purgeStore,
  registryBudgets, staleReason,
} from '../scripts/local/store-purge.mjs';
import { purgeMode } from '../scripts/personal-store-purge.mjs';
import { STORE_PURGE_EVERY_MIN, purgeStoreIfDue } from '../scripts/personal-collect.mjs';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const DAY = 86_400_000;
const NOW = Date.UTC(2026, 11, 16, 12);

const envelope = (seed, data = { rows: [1] }) => JSON.stringify({ _seed: { recordCount: 1, state: 'OK', ...seed }, data });

function storeWith(entries, { now = NOW } = {}) {
  const engine = createEngine({ now: () => now });
  for (const [key, value] of Object.entries(entries)) engine.exec(['SET', key, value]);
  return { engine, command: async (args) => engine.exec(args) };
}

test('retired families are orphans, together with their seed bookkeeping', () => {
  for (const key of [
    'resilience:history:v23:KR', 'infrastructure:submarine-cables:v1', 'seed-meta:infrastructure:submarine-cables',
    'economic:wb-external-debt:v1', 'seed-meta:economic:wb-external-debt', 'resilience:fossil-electricity-share:v1',
    'seed-meta:resilience:education-attainment', 'seed-baseline:resilience:education-attainment:v1',
    'seed-completion:resilience:education-attainment', 'market:sp500-constituents:v1', 'market:breadth-history:v1',
    'seed-meta:consumer-prices:coverage:ae', 'seed-activated:safety:toronto-tfs', 'seed-activated:infra:grid-disruption-clock',
    'seed-activated:economic:statcan-wds',
  ]) assert.ok(orphanRule(key), key);
});

test('live data that shares a prefix with a retired family is not an orphan', () => {
  for (const key of [
    'resilience:static:AF', 'resilience:food-stocks:v1', 'resilience:low-carbon-generation:v1', 'resilience:power-losses:v1',
    'resilience:recovery:import-hhi:v1', 'seed-meta:resilience:static', 'seed-meta:resilience:recovery:import-hhi',
    'infrastructure:outages:v1', 'infra:outages:v1', 'market:stocks-bootstrap:v1', 'market:stock-index:v1:US',
    'seed-meta:economic:worldbank-techreadiness:v1', 'economic:grocery-basket:v1',
  ]) assert.equal(orphanRule(key), null, key);
});

function sourceFiles(dir, out = []) {
  for (const entry of readdirSync(dir)) {
    const full = path.join(dir, entry);
    if (entry === 'node_modules' || entry === 'generated' || /\[rpc\]\.js$/.test(entry)) continue;
    if (statSync(full).isDirectory()) sourceFiles(full, out);
    else if (/\.(m?js|cjs|ts)$/.test(entry) && !/\.test\./.test(entry) && !/\.d\.ts$/.test(entry)) out.push(full);
  }
  return out;
}

test('no code outside the purge still names a retired family', () => {
  const files = ['api', 'server', 'scripts', 'shared', 'src'].flatMap((dir) => sourceFiles(path.join(ROOT, dir)))
    .filter((file) => !/store-purge\.mjs$/.test(file));
  const text = files.map((file) => [file, readFileSync(file, 'utf8')]);
  for (const { id, data } of ORPHAN_RULES) {
    const stillNamed = text.filter(([, body]) => body.includes(data)).map(([file]) => path.relative(ROOT, file));
    assert.deepEqual(stillNamed, [], `${id} (${data}) is referenced; it is not an orphan`);
  }
});

test('only JSON-shaped values that fail to parse, or claim a future fetch, are invalid', () => {
  assert.equal(invalidReason('{"a":1', NOW), 'unparseable JSON');
  assert.equal(invalidReason('[1,2', NOW), 'unparseable JSON');
  assert.equal(invalidReason(envelope({ fetchedAt: NOW + 3 * DAY }), NOW), 'fetched in the future');
  assert.equal(invalidReason(envelope({ fetchedAt: NOW, newestItemAt: NOW + 500 * DAY, maxContentAgeMin: 60 }), NOW), 'newest item in the future');
  // an annual release dated by its period end, a fortnight ahead, is legitimate
  assert.equal(invalidReason(envelope({ fetchedAt: NOW, newestItemAt: NOW + 15 * DAY, maxContentAgeMin: 864000 }), NOW), null);
  assert.equal(invalidReason(envelope({ fetchedAt: NOW + 60_000 }), NOW), null);
  // Pointers, ids, compressed blobs and CSV lists are valid non-JSON strings.
  for (const raw of ['01a26f54cf75-20caef4e0ea2', 'gz64:H4sIAAAA', 'AD,AE,AF', '6e4fdef083c3', '1797371187596-5pe1oi', '__WM_NEG__']) assert.equal(invalidReason(raw, NOW), null, raw);
  assert.equal(invalidReason(undefined, NOW), null);
});

test('data is too old only past three times its own budget', () => {
  const minutes = (days) => days * 1440;
  // content budget of 30 days: 80 days old is within 3x, 100 days is not
  const content = (ageDays) => envelope({ fetchedAt: NOW, newestItemAt: NOW - ageDays * DAY, maxContentAgeMin: minutes(30) });
  assert.equal(staleReason(content(80), NOW), null);
  assert.match(staleReason(content(100), NOW), /newest item 100d old, budget 30d x3/);
  // fetch budget of 2 days
  const fetched = (ageDays) => envelope({ fetchedAt: NOW - ageDays * DAY });
  assert.equal(staleReason(fetched(5), NOW, { maxStaleMin: minutes(2) }), null);
  assert.match(staleReason(fetched(7), NOW, { maxStaleMin: minutes(2) }), /last fetched 7d ago/);
  // a fresh seed-meta keeps an old envelope; the latest release is never "too old"
  assert.equal(staleReason(fetched(30), NOW, { maxStaleMin: minutes(2), metaAt: NOW - DAY }), null);
  // no budget, or nothing to date it by: kept
  assert.equal(staleReason(fetched(300), NOW), null);
  assert.equal(staleReason('{"rows":[]}', NOW, { maxStaleMin: minutes(2) }), null);
  assert.equal(HARD_LIMIT_FACTOR, 3);
});

test('seed-meta dates come from either the envelope or the bare shape', () => {
  assert.equal(metaFetchedAt('{"fetchedAt":5}'), 5);
  assert.equal(metaFetchedAt('{"_seed":{"fetchedAt":7}}'), 7);
  assert.equal(metaFetchedAt('{"status":"error","firstFailureAt":9}'), null);
  assert.equal(metaFetchedAt('nope'), null);
});

test('registry budgets map a data key to its meta key, limit and optionality', () => {
  const budgets = registryBudgets({
    BOOTSTRAP_KEYS: { a: 'a:v1', family: 'family:' },
    STANDALONE_KEYS: { b: 'b:v1', optional: 'o:v1', waiting: 'w:v1' },
    SEED_META: {
      a: { key: 'seed-meta:a', maxStaleMin: 60 },
      family: { key: 'seed-meta:f', maxStaleMin: 5 },
      b: { key: 'seed-meta:b', maxStaleMin: 'soon' },
      optional: { key: 'seed-meta:o', maxStaleMin: 30, activationKey: 'seed-activated:o' },
      waiting: { key: 'seed-meta:w', maxStaleMin: 30, firstPublicationMaxWaitMin: 60 },
    },
    ON_DEMAND_KEYS: new Set(['optional', 'waiting']),
  }, { isRouteOwned: (key) => key === 'b:v1' || key === 'seed-meta:route' });
  assert.deepEqual([...budgets], [
    ['a:v1', { metaKey: 'seed-meta:a', maxStaleMin: 60, activationKey: null, optional: false }],
    ['o:v1', { metaKey: 'seed-meta:o', maxStaleMin: 30, activationKey: 'seed-activated:o', optional: true }],
    ['w:v1', { metaKey: 'seed-meta:w', maxStaleMin: 30, activationKey: null, optional: false }],
  ]);
});

test('history archives, state and counters are protected', () => {
  for (const key of [
    'world:lenses:v1', 'world:lens-stocks:v1', 'economic:no2-activity:series:v2:jing-jin-ji', 'history:country:KR', 'risk:scores:history:US',
    'intelligence:snapshot:v1:mena:1', 'intel-history:cost:v1:x', 'forecast:evidence:v1:abc', 'story:track:v1:x', 'world-overview:snapshot:v1:2026-11-22',
    'thermal:escalation:history:v1', 'seed-lock:conflict:acled-intel', 'seed-meta:market:quotes', 'bundle:turn:macro', 'wm:events:queue',
    'correlation:market-alerts:ledger:v1', 'health:failure-log', 'health:incident-alerts', 'health:verdict:v2', 'brief:owner:2026-12-08-2210', 'digest:accumulator:v1:energy:en',
  ]) assert.ok(isProtected(key), key);
  for (const key of ['economic:yield-curve:jp:v1', 'market:quotes:v1:AAPL', 'weather:alerts:v1', 'health:disease-outbreaks:v1', 'health:vpd-tracker:realtime:v1']) assert.equal(isProtected(key), false, key);
});

test('a purge removes orphans and long-dead data, and nothing else', async () => {
  const budgets = new Map([['energy:disruptions:v1', { metaKey: 'seed-meta:energy:disruptions', maxStaleMin: 1440, activationKey: 'seed-activated:energy:disruptions', optional: true }]]);
  const { engine, command } = storeWith({
    'resilience:history:v23:KR': 'x',
    'seed-meta:consumer-prices:coverage:ae': '{"fetchedAt":1}',
    'resilience:static:AF': envelope({ fetchedAt: NOW - 400 * DAY }), // live, undated by any budget
    'energy:disruptions:v1': envelope({ fetchedAt: NOW - 30 * DAY }), // 30d vs a 1d budget
    'energy:pipelines:gas:v1': envelope({ fetchedAt: NOW - DAY }),
    'broken:json:v1': '{"rows":[1,2',
    'world:lenses:v1': envelope({ fetchedAt: NOW - 400 * DAY, newestItemAt: NOW - 400 * DAY, maxContentAgeMin: 60 }), // protected archive
    'seed-meta:energy:disruptions': `{"fetchedAt":${NOW - 30 * DAY}}`,
    'seed-activated:energy:disruptions': '1',
    'unclassified:thing': 'whatever',
  });
  const plan = await planPurge(command, { now: NOW, budgets });
  assert.deepEqual(plan.orphan.map((e) => e.key).sort(), ['resilience:history:v23:KR', 'seed-meta:consumer-prices:coverage:ae']);
  assert.deepEqual(plan.invalid.map((e) => e.key), ['broken:json:v1']);
  assert.deepEqual(plan.tooOld.map((e) => e.key), ['energy:disruptions:v1']);

  const dry = await purgeStore(command, { dryRun: true, now: NOW, budgets, log: () => {} });
  assert.equal(dry.removed, 0);
  assert.match(dry.line, /dry run.*orphan 2, invalid 1, too old 1/);
  assert.equal(engine.exec(['DBSIZE']), 10);

  const done = await purgeStore(command, { now: NOW, budgets, log: () => {} });
  // the dropped optional dataset takes its seed-meta and activation marker with it
  assert.equal(done.removed, 6);
  assert.deepEqual(engine.exec(['SCAN', '0'])[1].sort(), [
    'energy:pipelines:gas:v1', 'resilience:static:AF', 'unclassified:thing', 'world:lenses:v1',
  ]);
});

test('a value a collector rewrote after the scan is kept', async () => {
  const budgets = new Map([['energy:disruptions:v1', { metaKey: 'seed-meta:energy:disruptions', maxStaleMin: 1440, activationKey: null, optional: true }]]);
  const { engine, command } = storeWith({ 'energy:disruptions:v1': envelope({ fetchedAt: NOW - 30 * DAY }) });
  const plan = await planPurge(command, { now: NOW, budgets });
  assert.equal(plan.tooOld.length, 1);
  engine.exec(['SET', 'energy:disruptions:v1', envelope({ fetchedAt: NOW })]);
  assert.equal(await applyPurge(command, plan), 0);
  assert.equal(engine.exec(['EXISTS', 'energy:disruptions:v1']), 1);
});

test('a required dataset past its limit is reported, never deleted', async () => {
  const budgets = new Map([['core:v1', { metaKey: 'seed-meta:core', maxStaleMin: 60, activationKey: 'seed-activated:core', optional: false }]]);
  const { engine, command } = storeWith({ 'core:v1': envelope({ fetchedAt: NOW - 30 * DAY }), 'seed-meta:core': `{"fetchedAt":${NOW - 30 * DAY}}` });
  const plan = await planPurge(command, { now: NOW, budgets });
  assert.deepEqual(plan.overdue.map((e) => e.key), ['core:v1']);
  assert.deepEqual(plan.tooOld, []);
  assert.equal(await applyPurge(command, plan), 0);
  assert.equal(engine.exec(['EXISTS', 'core:v1']), 1);
});

test('stamps of an optional dataset whose value is already gone are cleared past the limit', async () => {
  const budgets = new Map([
    ['dead:v1', { metaKey: 'seed-meta:dead', maxStaleMin: 60, activationKey: 'seed-activated:dead', optional: true }],
    ['recent:v1', { metaKey: 'seed-meta:recent', maxStaleMin: 60, activationKey: 'seed-activated:recent', optional: true }],
    ['never:v1', { metaKey: 'seed-meta:never', maxStaleMin: 60, activationKey: 'seed-activated:never', optional: true }],
  ]);
  const { engine, command } = storeWith({
    'seed-meta:dead': `{"fetchedAt":${NOW - 30 * DAY}}`, 'seed-activated:dead': '1',
    'seed-meta:recent': `{"fetchedAt":${NOW - 3 * 3_600_000}}`, 'seed-activated:recent': '1', // exactly at the 3 x 60 min limit, not past it
    'seed-activated:never': '1', // an activation marker with no stamp to date is kept
  });
  const plan = await planPurge(command, { now: NOW, budgets });
  assert.deepEqual(plan.tooOld.map((e) => e.key), ['seed-meta:dead']);
  assert.equal(await applyPurge(command, plan), 2);
  assert.deepEqual(engine.exec(['SCAN', '0'])[1].sort(), ['seed-activated:never', 'seed-activated:recent', 'seed-meta:recent']);
});

test('non-string values and unreadable keys are left alone', async () => {
  const { engine, command } = storeWith({});
  engine.exec(['RPUSH', 'some:list', 'a']);
  engine.exec(['ZADD', 'some:zset', '1', 'a']);
  const plan = await planPurge(command, { now: NOW });
  assert.deepEqual([plan.orphan, plan.invalid, plan.tooOld], [[], [], []]);
  assert.equal(plan.kept, 2);
});

test('the purge mode comes from WM_STORE_PURGE', () => {
  assert.equal(purgeMode({}), 'on');
  assert.equal(purgeMode({ WM_STORE_PURGE: 'dry-run' }), 'dry-run');
  assert.equal(purgeMode({ WM_STORE_PURGE: 'OFF' }), 'off');
  assert.equal(purgeMode({ WM_STORE_PURGE: '0' }), 'off');
});

test('the collector purges after a pass at most every six hours and survives a failure', async () => {
  const calls = [];
  const log = [];
  const remembered = [];
  const run = async (options) => { calls.push(options.dryRun); return { line: 'ok' }; };
  const common = { log: (line) => log.push(line), env: {}, run, remember: (at) => remembered.push(at) };
  assert.equal(STORE_PURGE_EVERY_MIN, 360);
  assert.ok(await purgeStoreIfDue({ ...common, state: {}, now: NOW }));
  assert.equal(await purgeStoreIfDue({ ...common, state: { 'store-purge': NOW - 60 * 60_000 }, now: NOW }), null);
  assert.ok(await purgeStoreIfDue({ ...common, state: { 'store-purge': NOW - 7 * 3_600_000 }, now: NOW }));
  assert.ok(await purgeStoreIfDue({ ...common, env: { WM_STORE_PURGE: 'dry-run' }, state: {}, now: NOW }));
  assert.equal(await purgeStoreIfDue({ ...common, env: { WM_STORE_PURGE: 'off' }, state: {}, now: NOW }), null);
  assert.deepEqual(calls, [false, false, true]);
  assert.deepEqual(remembered, [NOW, NOW, NOW]);
  const failing = await purgeStoreIfDue({ ...common, state: {}, now: NOW, run: async () => { throw new Error('store down'); } });
  assert.equal(failing, null);
  assert.deepEqual(log, ['store purge failed: store down']);
});
