import assert from 'node:assert/strict';
import { test } from 'node:test';
import { __testing__ } from '../api/health.js';

test('world pair trends are registered as a standalone on-demand seed', () => {
  assert.equal(__testing__.STANDALONE_KEYS.worldPairTrends, 'gdelt:bulk:world-pair-trends:v1');
  assert.equal(__testing__.SEED_META.worldPairTrends.key, 'seed-meta:gdelt:bulk:world-pair-trends');
  assert.equal(__testing__.SEED_META.worldPairTrends.maxStaleMin, 240);
  assert.equal(__testing__.ON_DEMAND_KEYS.has('worldPairTrends'), true);
  assert.equal(__testing__.ACTIVATION_MARKERS.worldPairTrends, 'seed-activated:gdelt:bulk:world-pair-trends');
});


test('daily AI relations are an activation-marked on-demand health key', () => {
  assert.equal(__testing__.STANDALONE_KEYS.worldRelationsAi, 'world-overview:ai:v1');
  assert.equal(__testing__.SEED_META.worldRelationsAi.key, 'seed-meta:world-overview:ai');
  assert.equal(__testing__.SEED_META.worldRelationsAi.maxStaleMin, 2160);
  assert.equal(__testing__.ACTIVATION_MARKERS.worldRelationsAi, 'seed-activated:world-overview:ai');
  assert.equal(__testing__.ON_DEMAND_KEYS.has('worldRelationsAi'), true);
});

const ROWS = [
  ['worldOverview', 'world-overview:snapshot:v1', 'seed-meta:world-overview:snapshot', 360],
  ['worldRelations', 'world-overview:relations:v1', 'seed-meta:world-overview:relations', 4320],
  ['worldPairTrends', 'gdelt:bulk:world-pair-trends:v1', 'seed-meta:gdelt:bulk:world-pair-trends', 240],
  ['worldRelationsAi', 'world-overview:ai:v1', 'seed-meta:world-overview:ai', 2160],
  ['impactLinks', 'world:impact-links:v1', 'seed-meta:world:impact-links', 90],
  ['alerts', 'alerts:v1', 'seed-meta:alerts:alerts', 45],
  ['globalPolicyActions', 'policy:global-actions:v1', 'seed-meta:policy:global-actions', 1440],
  ['worldLensIndicators', 'world:lens-indicators:v1', 'seed-meta:world:lens-indicators', 2880],
  ['worldLensFx', 'world:lens-fx:v2', 'seed-meta:world:lens-fx', 2880],
  ['worldLensStocks', 'world:lens-stocks:v1', 'seed-meta:world:lens-stocks', 2880],
  ['worldLenses', 'world:lenses:v1', 'seed-meta:world:lenses', 90],
];

test('registers world overview probes as on-demand standalone keys with activation markers', () => {
  for (const [name, key, meta, minutes] of ROWS) {
    const activationKey = `seed-activated:${key.replace(/:v\d+$/, '')}`;
    assert.equal(__testing__.STANDALONE_KEYS[name], key);
    assert.deepEqual(__testing__.SEED_META[name], { key: meta, maxStaleMin: minutes, activationKey,
      cutover: { mode: 'activation-marker', fromKey: null, issue: 9, activationKey } });
    assert.equal(__testing__.ACTIVATION_MARKERS[name], activationKey);
    assert.equal(__testing__.ON_DEMAND_KEYS.has(name), true);
  }
});

test('accepts a published impact-links snapshot with zero observations', () => {
  assert.equal(__testing__.ZERO_RECORD_DATA_OK_KEYS.has('impactLinks'), true);
});

test('stays pending before first publish and reports stale data after maxStaleMin', () => {
  const now = Date.parse('2026-11-22T00:00:00Z');
  const classify = (present, active, ageMinutes = 1) => __testing__.classifyKey('worldRelations',
    __testing__.STANDALONE_KEYS.worldRelations, { allowOnDemand: true }, {
      keyStrens: new Map(present ? [[__testing__.STANDALONE_KEYS.worldRelations, 100]] : []),
      keyErrors: new Map(), keyMetaErrors: new Map(), now,
      activationStates: new Map([['worldRelations', active]]),
      keyMetaValues: new Map(present ? [[__testing__.SEED_META.worldRelations.key, JSON.stringify({ fetchedAt: now - ageMinutes * 60_000, recordCount: 10, status: 'ok' })]] : []),
    });
  assert.equal(classify(false, false).status, 'EMPTY_ON_DEMAND');
  assert.equal(classify(false, true).status, 'EMPTY');
  assert.equal(classify(true, true).status, 'OK');
  assert.equal(classify(true, true, 4321).status, 'STALE_SEED');
});
