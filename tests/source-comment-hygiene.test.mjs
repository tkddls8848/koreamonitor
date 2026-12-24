// These text checks prevent retired ESLint suppressions, claims, and manual totals
// from returning to the named source comments (#8690, section 2).
// Runtime tests cannot observe comments, so their text is the contract.
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { test } from 'node:test';
import { fileURLToPath } from 'node:url';

const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..');
const source = (path) => readFileSync(join(ROOT, path), 'utf8');

test('source comments do not repeat retired claims or hand-maintained totals', () => {
  assert.doesNotMatch(
    source('tests/seed-ttl-outlives-staleness-fleet.test.mjs'),
    /The REAL defect is underneath and is tracked separately/,
  );
  assert.doesNotMatch(
    source('scripts/enforce-panel-content-writes.mjs'),
    /\d+ entries \/ \d+ call sites across \d+ files/,
  );
  assert.doesNotMatch(
    source('server/worldmonitor/intelligence/v1/get-risk-scores.ts'),
    /military activity, gathered, not yet scored/,
  );
  assert.doesNotMatch(
    source('src/components/Map.ts'),
    /SVG fallback: news locations rendered as simple circles/,
  );
});
