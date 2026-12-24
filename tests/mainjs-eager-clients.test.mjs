import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const __dirname = dirname(fileURLToPath(import.meta.url));
const repoRoot = resolve(__dirname, '..');

const SERVICE_BARREL_DEFERRED_EXPORTS = [
  './rss',
  './trending-keywords',
  './daily-market-brief',
  './military-vessels',
  './cross-module-integration',
];

const DATA_LOADER_DEFERRED_BARREL_EXPORTS = [
  'fetchCategoryFeeds',
  'getFeedFailures',
  'drainTrendingSignals',
  'ingestHeadlines',
  'buildDailyMarketBrief',
  'cacheDailyMarketBrief',
  'getCachedDailyMarketBrief',
  'shouldRefreshDailyBrief',
  'fetchMilitaryVessels',
  'initMilitaryVesselStream',
  'isMilitaryVesselTrackingConfigured',
];


const DATA_LOADER_LAZY_PROMISE_SLOTS = [
  'dailyMarketBriefModulePromise',
  'ingestHeadlinesPromise',
  'drainTrendingSignalsPromise',
];

// Matches a direct eager assignment without crossing string-literal quotes.
const EAGER_CONSTRUCTION = /^[^'"`\n]*=\s*new IntelligenceServiceClient\(/m;
const LAZY_FACTORY = /createLazyClient\(\(\)\s*=>\s*new IntelligenceServiceClient\(/;
// Counts every construction site and every lazy-wrapped one. EAGER_CONSTRUCTION
// only catches the `<lhs> = new ...` assignment form; these catch the
// non-assignment eager forms it misses (`export default new ...`, a standalone
// `new ...().warmup()` call, an IIFE) by requiring construction count to equal
// lazy-wrapped count — i.e. every construction must go through createLazyClient.
const ANY_CONSTRUCTION = /new\s+IntelligenceServiceClient\s*\(/g;
const LAZY_CONSTRUCTION = /createLazyClient\(\s*\(\)\s*=>\s*new\s+IntelligenceServiceClient\s*\(/g;

function stripComments(src) {
  return src
    .replace(/\/\*[\s\S]*?\*\//g, '')
    .replace(/\/\/[^\n]*/g, '');
}

function escapeRegExp(value) {
  const special = '\\^$.*+?()[]{}|';
  return [...value].map((ch) => special.includes(ch) ? '\\' + ch : ch).join('');
}

function skipQuoted(src, index, quote) {
  let i = index + 1;
  while (i < src.length) {
    if (src[i] === '\\') {
      i += 2;
      continue;
    }
    if (src[i] === quote) return i + 1;
    i++;
  }
  return src.length;
}

function dynamicImportSpecifiers(src) {
  const specifiers = [];
  let i = 0;
  while (i < src.length) {
    const ch = src[i];
    const next = src[i + 1];

    if (ch === '/' && next === '/') {
      const end = src.indexOf('\n', i + 2);
      i = end === -1 ? src.length : end + 1;
      continue;
    }
    if (ch === '/' && next === '*') {
      const end = src.indexOf('*/', i + 2);
      i = end === -1 ? src.length : end + 2;
      continue;
    }
    if (ch === "'" || ch === '"' || ch === '`') {
      i = skipQuoted(src, i, ch);
      continue;
    }
    if (src.startsWith('import', i) && !/[A-Za-z0-9_$]/.test(src[i - 1] ?? '') && !/[A-Za-z0-9_$]/.test(src[i + 6] ?? '')) {
      if (/\btypeof\s*$/.test(src.slice(Math.max(0, i - 16), i))) {
        i++;
        continue;
      }
      let j = i + 6;
      while (/\s/.test(src[j] ?? '')) j++;
      if (src[j] !== '(') {
        i++;
        continue;
      }
      j++;
      while (/\s/.test(src[j] ?? '')) j++;
      const quote = src[j];
      if (quote !== "'" && quote !== '"') {
        i++;
        continue;
      }
      j++;
      let specifier = '';
      while (j < src.length) {
        if (src[j] === '\\') {
          specifier += src[j + 1] ?? '';
          j += 2;
          continue;
        }
        if (src[j] === quote) {
          specifiers.push(specifier);
          i = j + 1;
          break;
        }
        specifier += src[j];
        j++;
      }
      if (j >= src.length) i = src.length;
      continue;
    }
    i++;
  }
  return specifiers;
}

function valueImportSpecifiers(src) {
  const specifiers = [];
  const re = /\bimport\s+(?!type\b)[\s\S]*?\s+from\s+['"]([^'"]+)['"]/g;
  let match;
  while ((match = re.exec(src)) !== null) {
    specifiers.push(match[1]);
  }
  return specifiers;
}

function servicesBarrelValueImportBlock(src) {
  return src.match(/\bimport\s+\{([\s\S]*?)\}\s+from\s+['"]@\/services['"]/)?.[1] ?? '';
}

function valueImportBlock(src, specifier) {
  const re = new RegExp(`\\bimport\\s+\\{([\\s\\S]*?)\\}\\s+from\\s+['"]${escapeRegExp(specifier)}['"]`, 'g');
  return [...src.matchAll(re)].map((match) => match[1]).join('\n');
}

describe('main.js eager diet — service clients are lazy-initialized', () => {
  it('does not flag line-commented examples of the eager pattern', () => {
    const commentedExample = '// was: const client = new IntelligenceServiceClient(getRpcBaseUrl(), {})';
    assert.doesNotMatch(stripComments(commentedExample), EAGER_CONSTRUCTION);
  });

  it('does not flag string-literal examples of the eager pattern', () => {
    const stringExample = 'const example = "was: = new IntelligenceServiceClient(getRpcBaseUrl(), {})";';
    assert.doesNotMatch(stripComments(stringExample), EAGER_CONSTRUCTION);
  });

  it('still flags direct eager client declarations', () => {
    const eagerDeclaration = 'const client: IntelligenceServiceClient = new IntelligenceServiceClient(getRpcBaseUrl(), {})';
    assert.match(stripComments(eagerDeclaration), EAGER_CONSTRUCTION);
  });

  it('construction-count check catches non-assignment eager forms EAGER_CONSTRUCTION misses', () => {
    const countWrapped = (src) =>
      (stripComments(src).match(LAZY_CONSTRUCTION) ?? []).length ===
      (stripComments(src).match(ANY_CONSTRUCTION) ?? []).length;

    // Bypasses that EAGER_CONSTRUCTION (assignment-only) does NOT catch:
    assert.equal(countWrapped('export default new IntelligenceServiceClient(getRpcBaseUrl(), {})'), false);
    assert.equal(countWrapped('new IntelligenceServiceClient(getRpcBaseUrl(), {}).warmup();'), false);
    assert.equal(countWrapped('const c = (() => new IntelligenceServiceClient(x))();'), false);
    // An eager construction added alongside a legit lazy factory must still fail:
    assert.equal(
      countWrapped(
        'const client = createLazyClient(() => new IntelligenceServiceClient(getRpcBaseUrl(), {}));\n' +
          'new IntelligenceServiceClient(getRpcBaseUrl(), {}).getCountryFacts();',
      ),
      false,
    );
    // A correctly lazy-wrapped sole construction passes:
    assert.equal(
      countWrapped('const client = createLazyClient(() => new IntelligenceServiceClient(getRpcBaseUrl(), {}));'),
      true,
    );
  });
});

describe('main.js eager diet — export panel is interaction-loaded', () => {

  it('checks every import block from the same specifier', () => {
    const source = [
      'import { buildMapUrl } from "@/utils";',
      'import { ExportPanel } from "@/utils";',
    ].join('\n');

    assert.match(valueImportBlock(source, '@/utils'), /\bExportPanel\b/);
  });
});
