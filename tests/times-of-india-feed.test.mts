import assert from 'node:assert/strict';
import { after, before, describe, it } from 'node:test';
import { readFileSync, rmSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { isAllowedDomain } from '../api/_rss-allowed-domain-match.js';
import { resolveHostOrigin } from '../scripts/source-origin.mjs';
import { __testing__ as digestTesting } from '../server/worldmonitor/news/v1/list-feed-digest';
import { VARIANT_FEEDS } from '../server/worldmonitor/news/v1/_feeds';
import { bundleFeedsModule } from './_lib/bundle-feeds-module.mts';

interface FeedEntry {
  name: string;
  url: string | Record<string, string>;
  lang?: string;
}

interface ClientFeedsModule {
  FEEDS: Record<string, FeedEntry[]>;
  FULL_FEEDS: Record<string, FeedEntry[]>;
  INTEL_SOURCES: FeedEntry[];
  SOURCE_TIERS: Record<string, number>;
  SOURCE_TYPES: Record<string, string>;
  SOURCE_PROPAGANDA_RISK: Record<string, { risk: string }>;
  MAJOR_PUBLISHER_DEFAULT_SOURCES: readonly string[];
  computeDefaultDisabledSources: (locale?: string) => string[];
}

const SOURCE = 'Times of India';
const URL = 'https://timesofindia.indiatimes.com/rssfeeds/-2128936835.cms';
const HOST = 'timesofindia.indiatimes.com';
const repoRoot = join(dirname(fileURLToPath(import.meta.url)), '..');
const tempDir = join(repoRoot, 'tmp-times-of-india-feed-test');

let client: ClientFeedsModule;

before(async () => {
  client = await bundleFeedsModule<ClientFeedsModule>({
    repoRoot,
    tempDir,
    outfileName: 'client-feeds.mjs',
  });
});

after(() => rmSync(tempDir, { recursive: true, force: true }));

describe('Times of India licensed India feed', () => {
  it('uses the same direct feed and provider identity on client and server Asia surfaces', () => {
    const clientFeed = client.FULL_FEEDS.asia?.find((feed) => feed.name === SOURCE);
    const serverFeed = VARIANT_FEEDS.full?.asia?.find((feed) => feed.name === SOURCE);

    assert.ok(clientFeed, `client full/asia missing ${SOURCE}`);
    assert.ok(serverFeed, `server full/asia missing ${SOURCE}`);
    assert.equal(clientFeed.url, URL);
    assert.equal(serverFeed.url, URL);
    assert.equal(clientFeed.lang, 'en');
    assert.equal(serverFeed.lang, 'en');
  });

  it('records India origin, India coverage, RSS allowlisting, and reviewed editorial metadata', () => {
    const geography = JSON.parse(
      readFileSync(join(repoRoot, 'shared/source-geography.json'), 'utf8'),
    ) as Record<string, string[]>;

    assert.deepEqual(geography[SOURCE], ['IN']);
    assert.equal(resolveHostOrigin(HOST), 'IN');
    assert.equal(isAllowedDomain(HOST), true);
    assert.equal(client.SOURCE_TIERS[SOURCE], 2);
    assert.equal(client.SOURCE_TYPES[SOURCE], 'mainstream');
    assert.equal(client.SOURCE_PROPAGANDA_RISK[SOURCE]?.risk, 'low');
  });

  it('preserves headline, summary, timestamp, publisher credit, and original link during digest ingestion', () => {
    const publishedAt = new Date(Date.now() - 60_000).toISOString();
    const originalLink = 'https://timesofindia.indiatimes.com/india/example-story/articleshow/123456.cms';
    const xml = `<?xml version="1.0" encoding="UTF-8"?>
      <rss version="2.0"><channel><item>
        <title><![CDATA[India policy & markets update]]></title>
        <description>&lt;a href="${originalLink}"&gt;&lt;img src="https://static.toiimg.com/photo/123456.cms" /&gt;&lt;/a&gt;<![CDATA[The policy update includes enough original context for the digest summary and downstream analysis surfaces.]]></description>
        <link><![CDATA[${originalLink}]]></link>
        <guid><![CDATA[${originalLink}]]></guid>
        <pubDate>${publishedAt}</pubDate>
      </item></channel></rss>`;

    const parsed = digestTesting.parseRssXml(
      xml,
      { name: SOURCE, url: URL, lang: 'en' },
      'full',
    );

    assert.ok(parsed);
    assert.equal(parsed.items.length, 1);
    assert.equal(parsed.items[0]?.source, SOURCE);
    assert.equal(parsed.items[0]?.title, 'India policy & markets update');
    assert.equal(parsed.items[0]?.link, originalLink);
    assert.equal(parsed.items[0]?.publishedAt, new Date(publishedAt).getTime());
    assert.match(parsed.items[0]?.description ?? '', /enough original context/);
    assert.doesNotMatch(parsed.items[0]?.description ?? '', /<img|toiimg/i);
  });
});
