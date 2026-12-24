import assert from 'node:assert/strict';
import { readFileSync, readdirSync } from 'node:fs';
import { resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { describe, it } from 'node:test';

import { parseAuLevel, parseRssItems } from '../scripts/seed-security-advisories.mjs';

const root = resolve(fileURLToPath(new URL('.', import.meta.url)), '..');

type AdvisoryFeed = {
  name: string;
  sourceCountry: string;
  sourceCategory: 'travel-advisory' | 'health';
  url: string;
};

const DISCLOSURE_PATTERNS_BY_COUNTRY: Record<string, RegExp[]> = {
  AU: [/\bAU\b/i, /\bAustralia\b/i, /\bDFAT\b/i, /\bSmartraveller\b/i],
  NZ: [/\bNZ\b/i, /\bNew Zealand\b/i, /\bMFAT\b/i, /\bSafeTravel\b/i],
  UK: [/\bUK\b/i, /\bFCDO\b/i],
  US: [/\bUS\b/i, /\bU\.S\.\b/i, /\bState Dept\b/i, /\bState Department\b/i],
};

const REQUIRED_FEED_URLS_BY_NAME: Record<string, string> = {
  'Australia DFAT Smartraveller': 'https://www.smartraveller.gov.au/countries/documents/index.rss',
};

function readRepoFile(path: string): string {
  return readFileSync(resolve(root, path), 'utf8');
}

function getStringProperty(objectLiteral: string, property: string): string {
  const match = objectLiteral.match(new RegExp(`${property}:\\s*'([^']+)'`));
  assert.ok(match, `Expected ADVISORY_FEEDS entry to include ${property}: ${objectLiteral}`);
  return match[1]!;
}

function extractAdvisoryFeeds(): AdvisoryFeed[] {
  const source = readRepoFile('scripts/seed-security-advisories.mjs');
  const match = source.match(/const ADVISORY_FEEDS = \[([\s\S]*?)\];/);
  assert.ok(match, 'scripts/seed-security-advisories.mjs must keep ADVISORY_FEEDS inspectable.');

  return [...match[1]!.matchAll(/\{([^{}]+)\}/g)].map((entry) => {
    const objectLiteral = entry[1]!;
    const sourceCategory = getStringProperty(objectLiteral, 'sourceCategory');
    assert.ok(
      sourceCategory === 'travel-advisory' || sourceCategory === 'health',
      `Expected sourceCategory to be travel-advisory or health: ${objectLiteral}`,
    );
    return {
      name: getStringProperty(objectLiteral, 'name'),
      sourceCountry: getStringProperty(objectLiteral, 'sourceCountry'),
      sourceCategory,
      url: getStringProperty(objectLiteral, 'url'),
    };
  });
}

function travelAdvisorySourceCountries(feeds: AdvisoryFeed[]): string[] {
  return [...new Set(feeds
    .filter((feed) => feed.sourceCategory === 'travel-advisory')
    .map((feed) => feed.sourceCountry))]
    .sort();
}

function inactiveCountryClaimPatterns(sourceCountries: string[]): RegExp[] {
  return Object.entries(DISCLOSURE_PATTERNS_BY_COUNTRY)
    .filter(([country]) => !sourceCountries.includes(country))
    .flatMap(([, patterns]) => patterns);
}

function assertDoesNotClaimInactiveSources(label: string, text: string, sourceCountries: string[]): void {
  const violations = inactiveCountryClaimPatterns(sourceCountries)
    .filter((pattern) => pattern.test(text))
    .map((pattern) => String(pattern));

  assert.deepEqual(violations, [], `${label} claims advisory sources absent from ADVISORY_FEEDS.`);
}

describe('security advisory source contract', () => {
  // The live feed (2026-10-23) numbers advice on a five-point scale where 1/5
  // is "No travel advice"; tests/security-advisory-smartraveller.test.mjs runs
  // the captured feed end to end.
  it('maps Smartraveller ta:warnings on the published five-point scale', () => {
    const ukraineRssItemFixture = parseRssItems(`
      <rss version="2.0" xmlns:ta="http://www.smartraveller.gov.au/schema/rss/travel_advisories/" xmlns:dc="http://purl.org/dc/elements/1.1/">
        <channel>
          <item>
            <title>Ukraine</title>
            <description>We continue to advise do not travel to Ukraine due to the volatile security environment and military conflict.</description>
            <link>https://www.smartraveller.gov.au/destinations/europe/ukraine</link>
            <pubDate>27 Feb 2026 00:00:00 AEDT</pubDate>
            <ta:warnings>
              <dc:coverage>Ukraine</dc:coverage>
              <ta:level>5/5</ta:level>
              <dc:description>Do not travel</dc:description>
            </ta:warnings>
          </item>
        </channel>
      </rss>
    `)[0]!;

    assert.equal(parseAuLevel(ukraineRssItemFixture), 'do-not-travel');
    assert.equal(parseAuLevel({ advisoryLevel: '5/5' }), 'do-not-travel');
    assert.equal(parseAuLevel({ advisoryLevel: '4/5' }), 'reconsider');
    assert.equal(parseAuLevel({ advisoryLevel: '3/5' }), 'caution');
    assert.equal(parseAuLevel({ advisoryLevel: '2/5' }), 'normal');
    assert.equal(parseAuLevel({ advisoryLevel: '1/5' }), 'info');
  });

  it('known advisory feeds use their published feed endpoints', () => {
    const feeds = extractAdvisoryFeeds();

    for (const [name, expectedUrl] of Object.entries(REQUIRED_FEED_URLS_BY_NAME)) {
      const feed = feeds.find((candidate) => candidate.name === name);
      assert.ok(feed, `ADVISORY_FEEDS must include ${name}.`);
      assert.equal(feed.url, expectedUrl);
    }
  });
});
