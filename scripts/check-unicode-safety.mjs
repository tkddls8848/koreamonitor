#!/usr/bin/env node
/**
 * Refuses invisible Unicode that can make code read differently from what it does: bidirectional controls
 * ("Trojan Source"), zero-width characters, and variation selectors used to hide data.
 *
 *   node scripts/check-unicode-safety.mjs            every tracked file
 *   node scripts/check-unicode-safety.mjs --staged   what is about to be committed (pre-commit hook)
 */
import { execFileSync } from 'node:child_process';
import { readFileSync } from 'node:fs';

import { isMainModule } from './lib/main-module.mjs';

const ZERO_WIDTH = new Set([0x200b, 0x200c, 0x200d, 0x2060, 0xfeff]);
/** Generated code is checked by regenerating it; the rest are not text. */
const SKIPPED = /^src\/generated\/|\.(?:woff2|png|webp|ico)$/;

function kindOf(code) {
  if ((code >= 0x202a && code <= 0x202e) || (code >= 0x2066 && code <= 0x2069)) return 'bidi-control';
  if (ZERO_WIDTH.has(code)) return 'zero-width';
  // U+FE0F, the emoji form, is ordinary text.
  if ((code >= 0xfe00 && code <= 0xfe0e) || (code >= 0xe0100 && code <= 0xe01ef)) return 'variation-selector';
  return null;
}

export const shouldScan = (file) => !SKIPPED.test(file);

/** Every suspicious character of a text as { line, kind, code }. */
export function scanText(text) {
  const found = [];
  let line = 1;
  for (const character of text) {
    const code = character.codePointAt(0);
    const kind = kindOf(code);
    if (kind) found.push({ line, kind, code: `U+${code.toString(16).toUpperCase().padStart(4, '0')}` });
    if (character === '\n') line += 1;
  }
  return found;
}

if (isMainModule(import.meta.url, process.argv[1])) {
  const staged = process.argv.includes('--staged');
  const command = staged ? ['diff', '--cached', '--name-only', '-z', '--diff-filter=ACMR'] : ['ls-files', '-z'];
  const files = execFileSync('git', command, { encoding: 'utf8' }).split('\0').filter((file) => file && shouldScan(file));
  const problems = files.flatMap((file) => {
    let text;
    try {
      // The staged text, which can differ from the file on disk.
      text = staged ? execFileSync('git', ['show', `:${file}`], { encoding: 'utf8', maxBuffer: 64 * 1024 * 1024 }) : readFileSync(file, 'utf8');
    } catch (error) {
      if (error.code === 'ENOENT') return [];
      throw error;
    }
    return scanText(text).map(({ line, kind, code }) => `${file}:${line} ${code} ${kind}`);
  });
  if (!staged && files.length === 0) problems.push('no file was found to scan');
  if (problems.length > 0) {
    console.error(`Unicode safety: ${problems.length} problem(s)\n${problems.slice(0, 200).join('\n')}`);
    process.exit(1);
  }
  console.log(`Unicode safety: ${files.length} files, no hidden characters.`);
}
