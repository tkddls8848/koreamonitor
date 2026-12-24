import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { readdirSync, readFileSync, statSync } from 'node:fs';
import { dirname, join, relative } from 'node:path';
import { fileURLToPath } from 'node:url';

import {
  EXCLUDED_PREFIXES,
  LOCALE_DATA_PREFIXES,
  SCAN_ROOTS,
  isLocaleData,
  scanText,
  shouldScanFile,
} from '../scripts/check-unicode-safety.mjs';

const __dirname = dirname(fileURLToPath(import.meta.url));
const ROOT = join(__dirname, '..');

// Written as escapes so this file stays clean under the scanner it exercises.
const ZWNJ = String.fromCodePoint(0x200c);
const ZWJ = String.fromCodePoint(0x200d);
const RLO = String.fromCodePoint(0x202e); // RIGHT-TO-LEFT OVERRIDE — Trojan Source
const ZWSP = String.fromCodePoint(0x200b);

describe('unicode safety scan scope', () => {
  // Both lists are pinned by value, not by spot checks. A scope guard that only
  // asserts what is EXCLUDED stays green when someone empties SCAN_ROOTS or adds
  // a blanket 'api/' exclusion — the scanner then covers nothing and the tests
  // still pass. Changing either list should be a deliberate, reviewed edit.
  it('pins the scanned roots', () => {
    assert.deepEqual(SCAN_ROOTS, [
      'src',
      'server',
      'api',
      'scripts',
      'tests',
      'e2e',
      '.github',
      '.husky',
    ]);
  });

  it('pins the excluded prefixes', () => {
    assert.deepEqual(EXCLUDED_PREFIXES, [
      '.git/',
      'node_modules/',
      'src/generated/',
      'docs/',
      'public/blog/',
      'public/pro/',
      'scripts/data/',
      'scripts/node_modules/',
    ]);
  });

  it('scans a representative file under every scan root', () => {
    // The positive direction, pinned as hard as the negative one: if any root is
    // later blanket-excluded, exactly one of these flips.
    for (const path of [
      'src/services/i18n.ts',
      'server/handler.js',
      'api/product-catalog.js',
      'scripts/translate-locales.mjs',
      'tests/locale-staleness.test.mjs',
      'e2e/pricing.spec.ts',
      '.github/workflows/ci.yml',
      '.husky/pre-commit',
    ]) {
      assert.equal(shouldScanFile(path), true, path + ' must stay in scope');
    }
  });

  it('never scans dependencies, at any depth', () => {
    assert.equal(shouldScanFile('node_modules/pkg/index.js'), false);
    assert.equal(shouldScanFile('scripts/node_modules/pkg/index.js'), false);
    assert.equal(shouldScanFile('pro-test/node_modules/pkg/dist/app.js'), false);
    // Segment match, not substring — a first-party dir merely containing the
    // word stays covered.
    assert.equal(shouldScanFile('src/node_modules_helper/a.ts'), true);
  });

  it('does not scan the built /pro bundle', () => {
    // pro-test/ compiles into public/pro/ and every locale becomes its own hashed
    // chunk, so the joiners allowed in locale data reappear verbatim in the
    // output. Asserted on a .js path: '.html' is not a scanned extension, so an
    // index.html assertion would pass with the exclusion removed and pin nothing.
    assert.equal(shouldScanFile('public/pro/assets/fa-DbM9A4cI.js'), false);
    assert.equal(shouldScanFile('public/pro/assets/index-Dg2LO6WS.js'), false);
    assert.equal(shouldScanFile('public/blog/whatever.js'), false);
  });
});

describe('unicode safety real tree', () => {
  it('accepts every locale file currently committed', () => {
    for (const dir of LOCALE_DATA_PREFIXES) {
      const abs = join(ROOT, dir);
      if (!statSync(abs).isDirectory()) continue;
      for (const name of readdirSync(abs)) {
        if (!name.endsWith('.json')) continue;
        const rel = dir + name;
        assert.deepEqual(scanText(rel, readFileSync(join(ROOT, rel), 'utf8')), [], rel + ' must pass the scan as committed');
      }
    }
  });

  it('keeps every locale data directory in the repo covered by the allowance', () => {
    // Guard against the next locale root. Matches BCP-47 filenames (zh-CN.json,
    // pt-BR.json) and the usual directory names, so a widget or TV package
    // adding one is caught rather than silently blocking its translators.
    const localeDirs = [];
    const walk = (abs) => {
      let entries;
      try {
        entries = readdirSync(abs, { withFileTypes: true });
      } catch {
        return;
      }
      for (const entry of entries) {
        if (!entry.isDirectory()) continue;
        if (entry.name === 'node_modules' || entry.name.startsWith('.')) continue;
        const child = join(abs, entry.name);
        const rel = relative(ROOT, child).replace(/\\/g, '/') + '/';
        if (['locales', 'locale', 'i18n', 'lang', 'translations'].includes(entry.name)) {
          const hasLocaleJson = readdirSync(child).some((name) =>
            /^[a-z]{2}(-[A-Za-z0-9]{2,8})*\.json$/.test(name),
          );
          if (hasLocaleJson) localeDirs.push(rel);
          continue;
        }
        walk(child);
      }
    };
    walk(ROOT);

    assert.ok(localeDirs.length >= 1, 'expected to find the app locale directory');
    for (const dir of localeDirs) {
      assert.ok(
        LOCALE_DATA_PREFIXES.includes(dir) || EXCLUDED_PREFIXES.includes(dir),
        dir + ' holds locale data but gets no joiner allowance — pre-commit will reject valid ZWNJ/ZWJ translations',
      );
    }
  });
});
