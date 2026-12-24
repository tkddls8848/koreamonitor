import { describe, it, beforeEach, afterEach } from 'node:test';
import assert from 'node:assert/strict';
import { insightsSnapshotRejection } from '../shared/insights-snapshot.js';

describe('insights-loader', () => {

  // These asserted against a local isFresh copy and against object literals
  // the test had just written ("assert.equal(degraded.worldBrief, '')" on a
  // literal ''), so neither block could fail. Both gates live in the shared
  // validator, which names the reason it rejects.
  describe('insightsSnapshotRejection — freshness gate', () => {
    const now = Date.parse('2026-09-05T12:00:00.000Z');
    const snapshotAt = (ageMs) => ({
      topStories: [{ primaryTitle: 'Test', sourceCount: 2 }],
      generatedAt: new Date(now - ageMs).toISOString(),
    });

    it('accepts a snapshot generated now', () => {
      assert.equal(insightsSnapshotRejection(snapshotAt(0), now), null);
    });

    it('accepts a snapshot inside the window', () => {
      assert.equal(insightsSnapshotRejection(snapshotAt(5 * 60 * 1000), now), null);
    });

    it('rejects a snapshot generated in the future', () => {
      assert.equal(insightsSnapshotRejection(snapshotAt(-60_000), now), 'future-generated-at');
    });
  });

  describe('insightsSnapshotRejection — payload shape gate', () => {
    const now = Date.parse('2026-09-05T12:00:00.000Z');
    const generatedAt = new Date(now).toISOString();

    it('accepts a full payload', () => {
      assert.equal(insightsSnapshotRejection({
        worldBrief: 'Test brief',
        worldBriefSources: [{ title: 'Test', source: 's', url: 'https://example.com/test' }],
        briefProvider: 'openrouter',
        status: 'ok',
        topStories: [{ primaryTitle: 'Test', sourceCount: 2 }],
        generatedAt,
        clusterCount: 10,
        multiSourceCount: 5,
        fastMovingCount: 3,
      }, now), null);
    });

    it('accepts a degraded payload with an empty brief', () => {
      assert.equal(insightsSnapshotRejection({
        worldBrief: '',
        status: 'degraded',
        topStories: [{ primaryTitle: 'Test' }],
        generatedAt,
      }, now), null);
    });

    it('rejects empty topStories', () => {
      assert.equal(insightsSnapshotRejection({ topStories: [], generatedAt }, now), 'malformed-snapshot');
    });

    it('rejects a payload with no topStories array', () => {
      assert.equal(insightsSnapshotRejection({ generatedAt }, now), 'malformed-snapshot');
    });

    it('rejects a non-object payload', () => {
      assert.equal(insightsSnapshotRejection(null, now), 'malformed-snapshot');
    });

    it('rejects a payload with no generatedAt', () => {
      assert.equal(insightsSnapshotRejection({
        topStories: [{ primaryTitle: 'Test' }],
      }, now), 'missing-generated-at');
    });

    it('rejects an unparseable generatedAt', () => {
      assert.equal(insightsSnapshotRejection({
        topStories: [{ primaryTitle: 'Test' }],
        generatedAt: 'not-a-date',
      }, now), 'missing-generated-at');
    });
  });
});
