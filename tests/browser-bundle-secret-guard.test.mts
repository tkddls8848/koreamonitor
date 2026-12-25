/** The agency keys stay in the server: the screen reads no setting, and the build puts none into the page. */
import assert from 'node:assert/strict';
import { existsSync, readdirSync, readFileSync } from 'node:fs';
import path from 'node:path';
import { test } from 'node:test';
import { fileURLToPath } from 'node:url';

import { SETTINGS } from '../server/env.ts';

const ROOT = fileURLToPath(new URL('..', import.meta.url));
const KEYS = SETTINGS.filter((name) => name.endsWith('_KEY'));
const read = (file: string): string => readFileSync(path.join(ROOT, file), 'utf8');
const filesIn = (folder: string, extension: RegExp): string[] =>
  readdirSync(path.join(ROOT, folder), { recursive: true, encoding: 'utf8' }).map((name) => path.join(folder, name)).filter((name) => extension.test(name));

test('there are keys to guard, each named in .env.example', () => {
  assert.equal(KEYS.length, 5);
  for (const name of SETTINGS) assert.match(read('.env.example'), new RegExp(`^${name}=`, 'm'), name);
});

test('the screen reads no environment value', () => {
  const files = filesIn('src', /\.ts$/);
  assert.ok(files.length > 20);
  for (const file of files) assert.doesNotMatch(read(file), /import\.meta\.env|process\.env/, file);
});

test('the build neither defines values nor widens which settings reach the page', () => {
  assert.doesNotMatch(read('vite.config.ts'), /\bdefine\s*:|\benvPrefix\b/);
});

test('a built page carries no key that is set here', { skip: !existsSync(path.join(ROOT, 'dist')) }, () => {
  const values = KEYS.map((name) => process.env[name] ?? '').filter((value) => value.length >= 8);
  for (const file of filesIn('dist', /\.(?:html|js|css|json)$/)) {
    const text = read(file);
    for (const value of values) assert.ok(!text.includes(value), `${file} carries a key`);
  }
});
