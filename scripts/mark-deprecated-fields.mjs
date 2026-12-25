#!/usr/bin/env node
// sebuf v0.11.1 drops field `[deprecated = true]` metadata, so this marks the
// matching generated client/server interface fields with `/** @deprecated */`.
// Run by `make generate`; idempotent.

import { readFileSync, writeFileSync, readdirSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const root = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const protoDir = resolve(root, 'proto/koreamonitor');

function walkFiles(dir, predicate) {
  const out = [];
  for (const entry of readdirSync(dir, { withFileTypes: true })) {
    const full = resolve(dir, entry.name);
    if (entry.isDirectory()) out.push(...walkFiles(full, predicate));
    else if (predicate(entry.name)) out.push(full);
  }
  return out;
}

function lowerCamel(name) {
  return name.replace(/_([a-z0-9])/g, (_match, char) => char.toUpperCase());
}

function readDeprecatedFields() {
  const deprecatedFields = new Map();

  for (const file of walkFiles(protoDir, name => name.endsWith('.proto'))) {
    const src = readFileSync(file, 'utf8');

    // Top-level message bodies end at a column-zero brace in this corpus. An
    // empty `message X {}` closes on its own line; without that branch its body
    // ran to the next message's brace and took that message's fields.
    const messages = [...src.matchAll(/^message\s+(\w+)\s*\{(?:\s*\}|([\s\S]*?)^\})/gm)];
    // A message shape this parser does not know (a one-line message with
    // fields, a nested message) would move a deprecation onto the wrong
    // schema silently, so a count mismatch stops the generator instead.
    const declared = (src.match(/^message\s+\w+/gm) ?? []).length;
    if (messages.length !== declared || /^[ \t]+message\s+\w+\s*\{/m.test(src)) {
      throw new Error(`mark-deprecated-fields: ${file} has a message shape this parser cannot attribute fields in (parsed ${messages.length} of ${declared} top-level messages, or a nested message); teach readDeprecatedFields that shape`);
    }
    for (const message of messages) {
      const [, messageName, body = ''] = message;
      const fields = new Set();
      for (const field of body.matchAll(
        /^\s*(?:repeated\s+)?(?:map<[^>]+>|[\w.]+)\s+(\w+)\s*=\s*\d+\s*\[[^\]]*\bdeprecated\s*=\s*true[^\]]*\]\s*;/gm,
      )) {
        fields.add(lowerCamel(field[1]));
      }
      if (fields.size > 0) deprecatedFields.set(messageName, fields);
    }
  }

  return deprecatedFields;
}

function injectTypeScript(text) {
  const lines = text.split('\n');
  let changed = false;
  let currentInterface = '';
  for (let i = 0; i < lines.length; i++) {
    const interfaceMatch = lines[i].match(/^export interface (\w+) \{$/);
    if (interfaceMatch) {
      currentInterface = interfaceMatch[1];
      continue;
    }
    if (currentInterface && lines[i] === '}') {
      currentInterface = '';
      continue;
    }
    const fieldMatch = lines[i].match(/^ {2}(\w+)\??:/);
    if (!fieldMatch || !deprecatedFields.get(currentInterface)?.has(fieldMatch[1])) continue;
    if (lines[i - 1] !== '  /** @deprecated */') {
      lines.splice(i, 0, '  /** @deprecated */');
      changed = true;
      i++;
    }
  }
  return { text: lines.join('\n'), changed };
}

const deprecatedFields = readDeprecatedFields();
let updated = 0;
for (const path of [
  ...walkFiles(resolve(root, 'src/generated/client'), (name) => name.endsWith('.ts')),
  ...walkFiles(resolve(root, 'src/generated/server'), (name) => name.endsWith('.ts')),
]) {
  const result = injectTypeScript(readFileSync(path, 'utf8'));
  if (!result.changed) continue;
  updated++;
  writeFileSync(path, result.text);
}
console.log(`mark-deprecated-fields: updated ${updated} file(s)`);
