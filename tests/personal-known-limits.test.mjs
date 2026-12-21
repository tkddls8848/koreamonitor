// A source this machine cannot reach is reported as NOT_CONFIGURED, never hidden:
// the entry applies only while the credential or access is missing.
import test from 'node:test';
import assert from 'node:assert/strict';
import {
  ACLED_PROBE_INTERVAL_MS, KNOWN_LIMITS, activeKnownLimits, publishKnownLimits,
} from '../scripts/personal-known-limits.mjs';
import { __testing__ } from '../api/health.js';

const ALL_SET = {
  AISSTREAM_API_KEY: 'x', ENTSO_E_TOKEN: 'x', CONSUMER_PRICES_CORE_BASE_URL: 'http://core', EXA_API_KEY: 'x', ICAO_API_KEY: 'x',
  ORBITAL_WATCH_ENABLED: 'true', PROXY_URL: 'http://proxy', ITS_API_KEY: 'x', UTIC_API_KEY: 'x',
};

test('every published key is a registered health freshness key', () => {
  const registered = new Set(Object.values(__testing__.SEED_META).map((cfg) => cfg.key));
  for (const limit of KNOWN_LIMITS) {
    for (const key of limit.metaKeys) assert.ok(registered.has(key), `${limit.id}: ${key} is not in SEED_META`);
  }
});

test('an entry applies only while its credential is missing', async () => {
  const probe = async () => null;
  const ids = (env) => activeKnownLimits(env, { probe })
    .then((limits) => limits.map((limit) => limit.id));
  assert.deepEqual(await ids(ALL_SET), []);
  assert.deepEqual(await ids({ ...ALL_SET, AISSTREAM_API_KEY: '' }), ['aisstream']);
  assert.deepEqual(await ids({ ...ALL_SET, EXA_API_KEYS: 'a,b', EXA_API_KEY: '' }), []);
  assert.deepEqual(await ids({ ...ALL_SET, PROXY_URL: '', JAPAN_MOD_PROXY_URL: 'http://jp' }), []);
  assert.deepEqual(await ids({ ...ALL_SET, ORBITAL_WATCH_ENABLED: 'false' }), ['orbital-watch']);
  // One agency's key is enough to publish a camera list.
  assert.deepEqual(await ids({ ...ALL_SET, ITS_API_KEY: '' }), []);
  assert.deepEqual(await ids({ ...ALL_SET, ITS_API_KEY: '', UTIC_API_KEY: '' }), ['road-cctv']);
});

test('collectors that cannot publish are named so the pass skips them', async () => {
  const limits = await activeKnownLimits({}, { probe: async () => null });
  const skipped = limits.flatMap((limit) => limit.collectors);
  assert.deepEqual(skipped.sort(), ['electricity-prices', 'grocery-basket', 'road-cctv']);
});

test('ACLED counts only when its data API refuses the account, and is probed rarely', async () => {
  let calls = 0;
  const state = {};
  const probe = async () => { calls += 1; return 403; };
  const first = await activeKnownLimits(ALL_SET, { state, now: 1000, probe });
  assert.deepEqual(first.map((limit) => limit.id), ['acled-access']);
  await activeKnownLimits(ALL_SET, { state, now: 1000 + ACLED_PROBE_INTERVAL_MS - 1, probe });
  assert.equal(calls, 1);
  const open = await activeKnownLimits(ALL_SET, { state, now: 1000 + ACLED_PROBE_INTERVAL_MS, probe: async () => 200 });
  assert.deepEqual(open.map((limit) => limit.id), []);
  assert.equal((await activeKnownLimits(ALL_SET, { state: {}, probe: async () => null })).filter((limit) => limit.id === 'acled-access').length, 0, 'an unreachable probe proves nothing');
});

test('publishing writes sourceState unavailable with the limit id and no records', async () => {
  const writes = [];
  const limits = [{ id: 'entsoe', reason: 'r', metaKeys: ['seed-meta:energy:electricity-prices'], collectors: [] }];
  const written = await publishKnownLimits(limits, {
    now: 42,
    write: async (...args) => { writes.push(args); return true; },
  });
  assert.deepEqual(written, ['seed-meta:energy:electricity-prices']);
  const [dataKey, records, metaKey, ttl, coverage, extra] = writes[0];
  assert.equal(dataKey, 'energy:electricity-prices');
  assert.equal(records, 0);
  assert.equal(metaKey, 'seed-meta:energy:electricity-prices');
  assert.equal(ttl, undefined);
  assert.equal(coverage, null);
  assert.deepEqual(extra, { sourceState: 'unavailable', sourceVersion: 'personal-known-limit', knownLimit: 'entsoe', fetchedAt: 42 });
});
