import assert from 'node:assert/strict';
import { it } from 'node:test';
import { extractFeeds, extractServerFeeds, fetchFeed } from '../scripts/validate-rss-feeds.mjs';

it("treats the MIIT feed as the fork's own API route on both catalog views", () => {
  // The personal fork serves /api/miit-news itself (api/miit-news.js); the
  // server digest reaches it through the local API, never the upstream host.
  const client = extractFeeds().find((feed) => feed.name === 'MIIT (China)');
  const server = extractServerFeeds().find((feed) => feed.name === 'MIIT (China)');
  assert.equal(client.url, '/api/miit-news');
  assert.equal(client.isLocal, true);
  assert.equal(server.url, '/api/miit-news');
  assert.equal(server.isLocal, true);
});

it('accepts no hosted adapter URL', async (t) => {
  const fetch = t.mock.method(globalThis, 'fetch', async () => new Response('<rss/>'));
  for (const url of [
    'https://api.koreamonitor.test/api/miit-news',
    'https://api.koreamonitor.test/api/rss-proxy?url=http://127.0.0.1',
    'http://api.koreamonitor.test/api/miit-news',
    'https://127.0.0.1/api/miit-news',
  ]) {
    await assert.rejects(fetchFeed(url, { ci: true }), /allowlist|Non-https/);
  }
  assert.equal(fetch.mock.callCount(), 0);
});

it('rechecks the URL boundary on every redirect', async (t) => {
  for (const location of [
    'http://feeds.bbci.co.uk/news/rss.xml',
    'https://169.254.169.254/latest/meta-data/',
    'https://api.koreamonitor.test/api/miit-news',
  ]) {
    const fetch = t.mock.method(globalThis, 'fetch', async () => new Response(null, {
      status: 302, headers: { location },
    }));
    await assert.rejects(fetchFeed('https://feeds.bbci.co.uk/news/world/rss.xml', { ci: true }), /allowlist|Non-https/);
    assert.equal(fetch.mock.callCount(), 1);
    fetch.mock.restore();
  }
});

it('preserves ordinary allowlisted feeds and safe per-hop redirects', async (t) => {
  const feed = 'https://feeds.bbci.co.uk/news/world/rss.xml';
  const next = 'https://feeds.bbci.co.uk/news/rss.xml';
  const calls = [];
  t.mock.method(globalThis, 'fetch', async (url) => {
    calls.push(url);
    return calls.length === 1
      ? new Response(null, { status: 302, headers: { location: next } })
      : new Response('<rss/>');
  });
  assert.equal(await fetchFeed(feed, { ci: true }), '<rss/>');
  assert.deepEqual(calls, [feed, next]);
});
