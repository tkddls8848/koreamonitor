// Standalone offline reader. Copy this file and catalog.json alongside a private snapshot.
// Never restore archived keys into the running store or drop rows because a TTL elapsed.
import { createReadStream } from 'node:fs';
import { readFile } from 'node:fs/promises';
import { pathToFileURL } from 'node:url';

export async function* readDatasets(file, catalog, names) {
  if (catalog.version !== 1) throw new Error('Unsupported data catalog');
  const requested = new Set(names);
  if (!requested.size) throw new Error('Select at least one dataset');
  const keys = new Map();
  for (const { name, key } of catalog.datasets) {
    if (!requested.delete(name)) continue;
    if (!key || key.endsWith(':')) throw new Error('Expected an exact dataset key');
    keys.set(key, [...(keys.get(key) ?? []), name]);
  }
  if (requested.size) throw new Error('Unknown dataset name');
  // Split only on LF. JSON strings in the store can contain unicode line separators.
  let pending = '';
  for await (const chunk of createReadStream(file, 'utf8')) {
    const lines = (pending + chunk).split('\n');
    pending = lines.pop();
    for (const line of lines) {
      if (!line) continue;
      let entry;
      try { entry = JSON.parse(line); }
      catch { throw new Error('Invalid snapshot record'); }
      const { k, t, v, e } = entry;
      if (!keys.has(k)) continue;
      for (const name of keys.get(k)) {
        yield { name, key: k, type: t, value: v, expiresAt: e };
      }
      keys.delete(k);
      if (!keys.size) return;
    }
  }
  if (pending) throw new Error('Incomplete snapshot: expected final LF');
  if (keys.size) throw new Error('Dataset missing from snapshot: ' + [...keys.values()].flat().join(', '));
}

if (process.argv[1] && pathToFileURL(process.argv[1]).href === import.meta.url) {
  const [catalogFile, snapshot, ...names] = process.argv.slice(2);
  if (!names.length) throw new Error('Usage: node read.mjs catalog.json store.ndjson dataset ...');
  const catalog = JSON.parse(await readFile(catalogFile, 'utf8'));
  for await (const row of readDatasets(snapshot, catalog, names)) {
    console.log(JSON.stringify(row));
  }
}
