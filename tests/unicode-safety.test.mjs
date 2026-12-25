import assert from 'node:assert/strict';
import { execFileSync, spawnSync } from 'node:child_process';
import { writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { test } from 'node:test';
import { fileURLToPath } from 'node:url';

import { scanText, shouldScan } from '../scripts/check-unicode-safety.mjs';
import { createTempDir } from './helpers/temp-dir.mjs';

const SCRIPT = fileURLToPath(new URL('../scripts/check-unicode-safety.mjs', import.meta.url));
// Built from numbers, so this file is clean itself.
const hidden = (code) => String.fromCodePoint(code);

test('hidden characters are found with their line, ordinary Korean and emoji are not', () => {
  const kinds = (code) => scanText(`a\n${hidden(code)}`).map(({ line, kind }) => `${line} ${kind}`);
  assert.deepEqual(kinds(0x202e), ['2 bidi-control']);
  assert.deepEqual(kinds(0x2066), ['2 bidi-control']);
  assert.deepEqual(kinds(0x200b), ['2 zero-width']);
  assert.deepEqual(kinds(0xfe01), ['2 variation-selector']);
  assert.deepEqual(kinds(0xe0101), ['2 variation-selector']);
  assert.deepEqual(scanText(`사고·재난 ☀${hidden(0xfe0f)}`), []);
});

test('every kind of source file is scanned, generated code and fonts are not', () => {
  for (const file of ['src/korea/app.ts', 'shared/road-cctv.ts', 'korea.html', '.husky/pre-commit', '.github/workflows/test.yml', 'docs/screen.md', 'public/data/korea-sgg.json']) {
    assert.equal(shouldScan(file), true, file);
  }
  for (const file of ['src/generated/server/a.ts', 'public/fonts/a.woff2']) assert.equal(shouldScan(file), false, file);
});

test('the staged text is what is checked, and an empty tree is an error', () => {
  const root = createTempDir('unicode-safety-');
  const git = (...args) => execFileSync('git', args, { cwd: root });
  const run = (...args) => spawnSync(process.execPath, [SCRIPT, ...args], { cwd: root, encoding: 'utf8' });
  git('init', '-q');
  assert.equal(run().status, 1);
  assert.equal(run('--staged').status, 0);
  writeFileSync(join(root, 'a.ts'), `const a = 1;\n// ${hidden(0x202e)}\n`);
  git('add', '.');
  writeFileSync(join(root, 'a.ts'), 'const a = 1;\n');
  const staged = run('--staged');
  assert.equal(staged.status, 1);
  assert.match(staged.stderr, /a\.ts:2 U\+202E bidi-control/);
  assert.equal(run().status, 0);
});
