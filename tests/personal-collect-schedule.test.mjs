// collect:personal is the only scheduler in the personal setup: a seeder it does
// not list never runs, and its dataset stays empty on the dashboard.
import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync, readdirSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import {
  DEFAULT_COLLECTORS, STANDALONE_INTERVAL_MIN, collectorScript, collectorWatchGroups, dueCollectors,
} from '../scripts/personal-collect.mjs';

const SCRIPTS = fileURLToPath(new URL('../scripts/', import.meta.url));

test('the snapshot builder runs last, after every input collector', () => assert.equal(DEFAULT_COLLECTORS.at(-1), 'world-overview'));

test('every default collector resolves to a script, once', () => {
  for (const name of DEFAULT_COLLECTORS) assert.doesNotThrow(() => collectorScript(name), name);
  assert.equal(new Set(DEFAULT_COLLECTORS).size, DEFAULT_COLLECTORS.length);
});

test('every bundle is collected', () => {
  const bundles = readdirSync(SCRIPTS).filter((f) => /^seed-bundle-.*\.mjs$/.test(f)).map((f) => f.slice(5, -4));
  assert.deepEqual(bundles.filter((b) => !DEFAULT_COLLECTORS.includes(b)), []);
});

test('watch keeps time-sensitive collectors on their own cadence during a slow bulk pass', () => {
  const [digest, news, shipping, transit, quotes, impact, alerts, bulk] = collectorWatchGroups(DEFAULT_COLLECTORS, 15, false);
  assert.deepEqual(digest, { names: ['news-threat-summary'], every: 15, force: true, fixedCadence: true });
  assert.deepEqual(news, { names: ['news-events'], every: 5, force: true, fixedCadence: true });
  assert.equal(STANDALONE_INTERVAL_MIN['news-events'], 5);
  assert.deepEqual(shipping, { names: ['shipping-stress'], every: 15, force: true, fixedCadence: true });
  assert.deepEqual(transit, { before: ['bundle-portwatch'], names: ['transit-summaries'], every: 10, force: true, fixedCadence: true });
  assert.deepEqual(quotes, { names: ['market-quotes', 'commodity-quotes'], every: 15, force: true, fixedCadence: true });
  assert.deepEqual(impact, { before: ['world-lens-indicators'], names: ['impact-links', 'world-lenses'], every: 30, force: true, fixedCadence: true });
  assert.deepEqual(alerts, { names: ['alerts'], every: 10, force: true, fixedCadence: true });
  assert.equal(bulk.names.at(-1), 'world-overview');
  // only the bulk loop runs the store purge, after its pass
  assert.equal(bulk.purge, true);
  for (const group of [digest, news, shipping, transit, quotes, impact, alerts]) assert.equal(group.purge, undefined);
  const scheduled = [digest, news, shipping, transit, quotes, impact, alerts, bulk].flatMap((group) => [...(group.before ?? []), ...group.names]);
  assert.equal(scheduled.length, DEFAULT_COLLECTORS.length);
  assert.deepEqual(new Set(scheduled), new Set(DEFAULT_COLLECTORS));
  assert.deepEqual(collectorWatchGroups(['hormuz'], 7, true), [{ names: ['hormuz'], every: 7, force: true }]);
});

test('PortWatch, GDELT and fire detections run before their dependent collectors', () => {
  const bulk = collectorWatchGroups(DEFAULT_COLLECTORS, 15, false).at(-1).names;
  for (const [producer, consumer] of [
    ['bundle-portwatch', 'transit-summaries'],
    ['gdelt-bulk-materializer', 'unrest-events'],
    ['fire-detections', 'thermal-escalation'],
  ]) {
    const passes = producer === 'bundle-portwatch' ? [DEFAULT_COLLECTORS] : [DEFAULT_COLLECTORS, bulk];
    for (const pass of passes) {
      assert.ok(pass.indexOf(producer) >= 0 && pass.indexOf(producer) < pass.indexOf(consumer), consumer);
    }
  }
});

test('the lenses follow annual inputs, monthly feeds and impact links in a full pass', () => {
  const lenses = DEFAULT_COLLECTORS.indexOf('world-lenses');
  for (const input of ['world-lens-indicators', 'bundle-macro', 'oecd-cli', 'gpr', 'impact-links']) {
    const index = DEFAULT_COLLECTORS.indexOf(input);
    assert.ok(index >= 0 && index < lenses, input);
  }
  assert.equal(STANDALONE_INTERVAL_MIN['world-lens-indicators'], 1440);
});

test('the GPS interference feed is collected through its fetch script', () => {
  assert.match(collectorScript('gpsjam'), /fetch-gpsjam\.mjs$/);
  assert.ok(DEFAULT_COLLECTORS.includes('gpsjam'));
});

test('the fixed relations collector runs daily', () => assert.equal(STANDALONE_INTERVAL_MIN['world-relations'], 1440));

test('the pizza index uses an ordinary collector function without evaluating source text', () => {
  assert.ok(DEFAULT_COLLECTORS.includes('pizzint'));
  const seeder = readFileSync(collectorScript('pizzint'), 'utf8');
  assert.match(seeder, /createPersonalCollectorTasks/);
  assert.doesNotMatch(seeder, /runInContext|relayBlock/);
});

test('the AI relations collector runs right after insights', () => {
  assert.equal(DEFAULT_COLLECTORS.indexOf('world-relations-ai'), DEFAULT_COLLECTORS.indexOf('insights') + 1);
});

test('a standalone collector waits out its interval; others run every pass', () => {
  const now = 10 * 24 * 60 * 60_000;
  const every = STANDALONE_INTERVAL_MIN['fear-greed'] * 60_000;
  const names = ['earthquakes', 'fear-greed'];
  assert.deepEqual(dueCollectors(names, {}, now), names);
  assert.deepEqual(dueCollectors(names, { 'fear-greed': now - every + 1, earthquakes: now }, now), ['earthquakes']);
  assert.deepEqual(dueCollectors(names, { 'fear-greed': now - every }, now), names);
});
