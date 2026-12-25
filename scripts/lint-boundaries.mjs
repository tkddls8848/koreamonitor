#!/usr/bin/env node
/**
 * Import boundaries. Every relative and `@/` import of the folders below is resolved to a repository path and
 * checked against the rules; a line with "boundary-ignore" on it or above it is skipped.
 *
 *   src/korea/ (the screen)   may use the other src/ folders and shared/, never server/, api/ or scripts/
 *   src/ outside src/korea/   may not use src/korea/, server/, api/ or scripts/
 *   api/                      may use server/, shared/ and src/generated/, nothing else of src/
 *   server/                   may use shared/ and src/generated/; only main.ts may use api/
 *   shared/                   uses nothing outside shared/
 *
 * Exits 1 on a violation, and when it finds no file or no import to check.
 */
import { existsSync, readdirSync, readFileSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

import { isMainModule } from './lib/main-module.mjs';

const FOLDERS = ['src', 'api', 'server', 'shared'];
const IMPORT = /(?:\bfrom\s*|\bimport\s*\(\s*|\bimport\s+)(['"])((?:\.{1,2}|@)\/[^'"]+)\1/g;

/** Why `file` may not import `target` (both repository paths with `/`), or null when it may. */
export function violation(file, target) {
  const top = target.split('/')[0];
  const generated = target.startsWith('src/generated/');
  if (file.startsWith('src/')) {
    if (['server', 'api', 'scripts'].includes(top)) return 'the screen reaches the server through its HTTP API (src/korea/api.ts), never by importing it';
    if (!file.startsWith('src/korea/') && target.startsWith('src/korea/')) return 'only the screen uses src/korea/; move what is shared to another src/ folder or shared/';
    return null;
  }
  if (file.startsWith('shared/')) return top === 'shared' ? null : 'shared/ holds rules both sides use and depends on nothing else';
  if (top === 'src' && !generated) return 'the server may use src/generated/ only; move what is shared to shared/';
  if (top === 'scripts') return 'commands use the server, not the other way round';
  if (file.startsWith('server/') && top === 'api' && file !== 'server/main.ts') return 'api/ uses server/, not the other way round; only server/main.ts puts them together';
  return null;
}

/** Every import of a source text as { line, target }, resolved from `file`. */
export function importsOf(file, text) {
  const lines = text.split('\n');
  return [...text.matchAll(IMPORT)].flatMap((match) => {
    const line = text.slice(0, match.index).split('\n').length;
    if (lines[line - 1].includes('boundary-ignore') || lines[line - 2]?.includes('boundary-ignore')) return [];
    const spec = match[2];
    return [{ line, target: spec.startsWith('@/') ? `src/${spec.slice(2)}` : path.posix.join(path.posix.dirname(file), spec) }];
  });
}

if (isMainModule(import.meta.url, process.argv[1])) {
  const root = fileURLToPath(new URL('..', import.meta.url));
  const files = FOLDERS.filter((folder) => existsSync(path.join(root, folder)))
    .flatMap((folder) => readdirSync(path.join(root, folder), { recursive: true }).map((name) => `${folder}/${name.replaceAll('\\', '/')}`))
    .filter((file) => /\.(?:[cm]?[jt]s)$/.test(file) && !file.startsWith('src/generated/'));
  let checked = 0;
  const found = [];
  for (const file of files) {
    for (const { line, target } of importsOf(file, readFileSync(path.join(root, file), 'utf8'))) {
      checked += 1;
      const reason = violation(file, target);
      if (reason) found.push(`  ${file}:${line} imports ${target}\n    ${reason}`);
    }
  }
  if (checked === 0) found.push('  no import was found to check');
  if (found.length > 0) {
    console.error(`Import boundaries: ${found.length} problem(s)\n${found.join('\n')}`);
    process.exit(1);
  }
  console.log(`Import boundaries: ${checked} imports in ${files.length} files are fine.`);
}
