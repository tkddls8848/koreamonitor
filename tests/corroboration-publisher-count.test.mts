/**
 * #6428 — the user-visible corroboration count reports PUBLISHERS.
 *
 * Every "N sources" string the dashboard shows is a claim that N independent
 * outlets carried the story. The counts feeding those strings were article
 * counts (`sourceCount`) or feed-label counts, so one newsroom shipping the
 * same wire through several of its own feeds rendered as several sources.
 *
 * These assert the count each surface actually reads, not the map — the map's
 * own contract lives in tests/publisher-families.test.mjs.
 */

import assert from 'node:assert/strict';
import { describe, it } from 'node:test';

import { clusterNewsCore } from '../shared/news-clustering-core.js';
import type { ClusteredEvent } from '../src/types';

const ONE_STORY = 'Missile attack kills troops in border strike officials say';

function item(source: string, suffix = '') {
  return {
    source,
    title: `${ONE_STORY}${suffix}`,
    link: `https://example.test/${encodeURIComponent(source)}${encodeURIComponent(suffix)}`,
    pubDate: new Date('2026-08-10T10:00:00Z'),
    isAlert: false,
  };
}

const tierOf = (source: string) => (source.startsWith('Reuters') || source.startsWith('BBC') ? 1 : 2);

describe('clusterNewsCore publisher count (#6428)', () => {
  it('separates article volume from publisher breadth', () => {
    const clusters = clusterNewsCore(
      [
        item('Reuters World'),
        item('Reuters US', ' amid warnings'),
        item('Reuters Business', ' officials add'),
        item('BBC World', ' say officials'),
      ],
      tierOf,
    );

    assert.equal(clusters.length, 1, 'fixture must cluster into one story or this asserts nothing');
    assert.equal(clusters[0]!.sourceCount, 4, 'sourceCount stays the article count — velocity reads it');
    assert.equal(
      clusters[0]!.uniquePublisherCount,
      2,
      'three Reuters feeds are one publisher; with the BBC that is two',
    );
  });

  it('counts one outlet republishing itself once', () => {
    const clusters = clusterNewsCore(
      [item('Al Jazeera'), item('Al Jazeera', ' updated')],
      tierOf,
    );
    assert.equal(clusters.length, 1);
    assert.equal(clusters[0]!.sourceCount, 2);
    assert.equal(clusters[0]!.uniquePublisherCount, 1);
  });

  it('counts genuinely independent outlets in full', () => {
    const clusters = clusterNewsCore(
      [item('Reuters World'), item('BBC World', ' say officials'), item('Al Jazeera', ' reports')],
      tierOf,
    );
    assert.equal(clusters.length, 1);
    assert.equal(clusters[0]!.uniquePublisherCount, 3);
  });
});
