import assert from 'node:assert/strict';
import { execFileSync, spawnSync } from 'node:child_process';
import { mkdirSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { test } from 'node:test';
import { fileURLToPath } from 'node:url';

import { createTempDir } from './helpers/temp-dir.mjs';

const SCRIPT = fileURLToPath(new URL('../scripts/audit-outbound-calls.mjs', import.meta.url));

function check(code) {
  const root = createTempDir('audit-outbound-');
  execFileSync('git', ['init', '-q'], { cwd: root });
  mkdirSync(join(root, 'server'));
  writeFileSync(join(root, 'server', 'a.ts'), code);
  return spawnSync(process.execPath, [SCRIPT], { cwd: root, encoding: 'utf8' });
}

test('a request without a time limit fails and is named', () => {
  for (const code of ["\nawait fetch('https://example.test');", "\nawait fetchImpl(url, { headers: {} });", '\nglobalThis.fetch(url);']) {
    const run = check(code);
    assert.equal(run.status, 1, code);
    assert.match(run.stderr, /server\/a\.ts:2/);
  }
});

test('a signal, or options passed on from the caller, is enough; nothing to check is an error', () => {
  for (const code of ["await fetch('https://example.test', { signal: AbortSignal.timeout(5) });", 'globalThis.fetch(input, init);', 'globalThis.fetch(...args);']) {
    assert.equal(check(code).status, 0, code);
  }
  assert.equal(check('const a = 1;').status, 1);
});
