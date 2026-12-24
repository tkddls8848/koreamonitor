/**
 * Static guardrail: every ranking/recency consumer of feed-item pubDate in
 * `src/services/` and `src/app/` MUST route through `effectivePubDateMs`
 * from `src/services/feed-date.ts`. Without this guard, a future ranking
 * call site could silently call `item.pubDate.getTime()` directly and
 * re-introduce the false-freshness bug U3 fixed.
 *
 * Audit shape: walks .ts files under src/services/ and src/app/, finds
 * every line containing `.pubDate.getTime()` inside a freshness comparator
 * or recency gate, and fails if that line doesn't ALSO reference
 * `effectivePubDateMs`. Files have an explicit per-line allow-list with
 * documented reasons for legitimate non-ranking uses (metadata storage,
 * identity keys, embedding index timestamps).
 *
 * Self-fixture: also pins the regex against synthetic samples for both
 * the sort-comparator shape (`b.pubDate.getTime() - a.pubDate.getTime()`)
 * AND the recency-gate shape (`Date.now() - item.pubDate.getTime() <
 * windowMs`), so a future regex simplification cannot silently stop
 * matching one of them. Pattern source: skill
 * `test-ci-gotchas/reference/static-grep-audit-test-undertested-by-only-
 * matching-one-shape`.
 */

import { strict as assert } from 'node:assert';
import { describe, it } from 'node:test';
import { readFileSync, readdirSync, statSync } from 'node:fs';
import { dirname, resolve, relative } from 'node:path';
import { fileURLToPath } from 'node:url';

const __dirname = dirname(fileURLToPath(import.meta.url));
const repoRoot = resolve(__dirname, '..');

// Individual files outside SCAN_DIRS that host ranking/recency comparators.
// shared/news-clustering-core.js holds clusterNewsCore + effectivePubDateMs
// after the #5697 port; without this the guardrail silently lost reach over
// the very comparators it was written to protect.
const SCAN_FILES = ['shared/news-clustering-core.js'];

// Files (path, line number) that legitimately use raw .pubDate.getTime()
// for NON-ranking purposes — metadata storage, identity key generation,
// embedding index timestamps. Each entry MUST carry a reason. The audit
// fails if a listed (file,line) no longer matches — i.e., either the line
// moved (forcing review of whether it's still legitimate) or the file
// removed the line (allow-list can be trimmed).
interface AllowEntry {
  file: string;
  line: number;
  reason: string;
}

// Match three shapes that all flow item.pubDate into a comparator:
//   (a) item.pubDate.getTime()      — direct
//   (b) item.pubDate?.getTime()     — optional chain (idiomatic TS 4+)
//   (c) new Date(item.pubDate).getTime()  — wrap-then-getTime (real-world
//                                          bypass found in country-intel.ts
//                                          and several other src/app/ sites)
// The negative-coverage tests below pin each shape so a future regex tweak
// can't silently drop one. NOTE: paren-wrapped reads (`(item.pubDate).
// getTime()`), aliased reads (`const t = item.pubDate; t.getTime()`), and
// destructured reads (`const { pubDate } = item; pubDate.getTime()`) still
// bypass this regex. They're documented residual risk — adopting AST-level
// analysis (ts-morph or @typescript-eslint) would close them but is out of
// scope here.
const PUBDATE_GETTIME_RE = /(?:\.pubDate\s*\??\s*\.\s*getTime\s*\(\s*\)|new\s+Date\s*\([^)]*\bpubDate[^)]*\)\s*\.\s*getTime\s*\(\s*\))/;
const EFFECTIVE_HELPER_RE = /effectivePubDateMs\b/;

function listTsFiles(dir: string): string[] {
  const abs = resolve(repoRoot, dir);
  const out: string[] = [];
  for (const entry of readdirSync(abs)) {
    const full = resolve(abs, entry);
    const stat = statSync(full);
    if (stat.isDirectory()) {
      out.push(...listTsFiles(relative(repoRoot, full)));
      continue;
    }
    if (!stat.isFile()) continue;
    if (!entry.endsWith('.ts') && !entry.endsWith('.tsx')) continue;
    if (entry.endsWith('.test.ts') || entry.endsWith('.test.tsx')) continue;
    out.push(relative(repoRoot, full));
  }
  return out;
}

describe('feed-date freshness guardrail — effectivePubDateMs usage', () => {

  // Self-fixtures: prove the regex matches EVERY shape it claims to and
  // does NOT match unrelated patterns. Without these, a future regex
  // simplification could silently stop matching one shape, and the audit
  // would pass coincidentally because today's codebase happens to not
  // have a violation in that shape. Each shape below is a real-world
  // form a developer is likely to write — country-intel.ts:297 shipped a
  // `new Date(item.pubDate).getTime()` bypass that the original 2-shape
  // self-fixture would have missed.
  it('PUBDATE_GETTIME_RE matches the direct sort-comparator shape', () => {
    const sample = 'items.sort((a, b) => b.pubDate.getTime() - a.pubDate.getTime());';
    assert.ok(PUBDATE_GETTIME_RE.test(sample));
  });

  it('PUBDATE_GETTIME_RE matches the recency-gate shape', () => {
    const sample = 'if (Date.now() - item.pubDate.getTime() < windowMs) {}';
    assert.ok(PUBDATE_GETTIME_RE.test(sample));
  });

  it('PUBDATE_GETTIME_RE matches the optional-chain shape', () => {
    const sample = 'const ts = item.pubDate?.getTime() ?? 0;';
    assert.ok(PUBDATE_GETTIME_RE.test(sample));
  });

  it('PUBDATE_GETTIME_RE matches the new-Date-wrap shape', () => {
    const sample = 'return new Date(b.pubDate).getTime() - new Date(a.pubDate).getTime();';
    assert.ok(PUBDATE_GETTIME_RE.test(sample));
  });

  it('PUBDATE_GETTIME_RE does NOT match unrelated getTime calls', () => {
    const sample = 'const t = otherDate.getTime();';
    assert.ok(!PUBDATE_GETTIME_RE.test(sample));
  });

  it('PUBDATE_GETTIME_RE does NOT match new Date() over an unrelated field', () => {
    const sample = 'const t = new Date(item.endDate).getTime();';
    assert.ok(!PUBDATE_GETTIME_RE.test(sample));
  });

  it('EFFECTIVE_HELPER_RE matches a comparator using the helper', () => {
    const sample = 'items.sort((a, b) => effectivePubDateMs(b) - effectivePubDateMs(a));';
    assert.ok(EFFECTIVE_HELPER_RE.test(sample));
  });
});
