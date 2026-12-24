#!/usr/bin/env node
// Copies the personal store and what is needed to read it into a new dated folder under
// .personal/data-service/backups, then proves the copy can be read. The server keeps running:
// it rewrites the store file while we copy, so a copy that is cut short is taken again.
import { execFile } from 'node:child_process';
import { createHash } from 'node:crypto';
import { createReadStream, existsSync } from 'node:fs';
import { copyFile, mkdir, readFile, rename, rm, stat, writeFile } from 'node:fs/promises';
import { dirname, join, resolve } from 'node:path';
import { DatabaseSync, backup as backupDatabase } from 'node:sqlite';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { promisify } from 'node:util';
import { loadEnvFile } from '../_env-file.mjs';
import { buildCatalog } from './catalog.mjs';

const ROOT = fileURLToPath(new URL('../../', import.meta.url));
const STORE = 'store.ndjson';
const sleep = ms => new Promise(done => setTimeout(done, ms));

/** Calls `onEntry` for every line. Throws on a line that does not parse or a missing final newline. */
export async function scanStore(file, onEntry = () => {}) {
  let pending = '';
  let lines = 0;
  // Split only on LF: stored strings can contain unicode line separators.
  for await (const chunk of createReadStream(file, 'utf8')) {
    const parts = (pending + chunk).split('\n');
    pending = parts.pop();
    for (const line of parts) {
      lines += 1;
      let entry;
      try { entry = JSON.parse(line); }
      catch { throw new Error(`store line ${lines} does not parse`); }
      onEntry(entry);
    }
  }
  if (pending) throw new Error('store ends in a partial line');
  if (!lines) throw new Error('store is empty');
  return lines;
}

/** A compaction or a write in progress shows as a copy error or a broken line: take it again. */
async function retried(label, attempt, { attempts, delayMs }) {
  for (let number = 1; ; number += 1) {
    try { return await attempt(); }
    catch (error) {
      if (number >= attempts) throw new Error(`${label}: ${error.message} (after ${number} attempts)`);
      await sleep(delayMs);
    }
  }
}

async function digest(file) {
  const hash = createHash('sha256');
  for await (const chunk of createReadStream(file)) hash.update(chunk);
  return { size: (await stat(file)).size, sha256: hash.digest('hex') };
}

/** Checks hashes, every store line and that the copied reader reads the copied data. */
export async function verifyBackup(folder, { sample = 5, now = Date.now() } = {}) {
  const manifest = JSON.parse(await readFile(join(folder, 'manifest.json'), 'utf8'));
  for (const [name, expected] of Object.entries(manifest)) {
    const actual = await digest(join(folder, name));
    if (actual.size !== expected.size || actual.sha256 !== expected.sha256) throw new Error(`hash mismatch: ${name}`);
  }
  const catalog = JSON.parse(await readFile(join(folder, 'catalog.json'), 'utf8'));
  const exact = catalog.datasets.filter(({ key }) => key && !key.endsWith(':'));
  const wanted = new Set(exact.map(({ key }) => key));
  const expiry = new Map();
  const lines = await scanStore(join(folder, STORE), ({ k, e }) => { if (wanted.has(k)) expiry.set(k, e); });

  const present = exact.filter(({ key }) => expiry.has(key));
  const expired = present.filter(({ key }) => expiry.get(key) !== null && expiry.get(key) <= now);
  const names = present.slice(0, sample).map(({ name }) => name);
  if (!names.length) throw new Error('no catalog dataset is in the copied store');
  const { stdout } = await promisify(execFile)(process.execPath, ['read.mjs', 'catalog.json', STORE, ...names],
    { cwd: folder, maxBuffer: 512 * 1024 * 1024 });
  const read = stdout.split('\n').filter(Boolean).map(line => JSON.parse(line).name);
  if (names.some(name => !read.includes(name))) throw new Error('read.mjs did not return every sampled dataset');

  return {
    files: Object.keys(manifest).length, lines, datasets: catalog.datasets.length,
    readable: present.length, expired: expired.length,
    missing: exact.length - present.length, familyKeys: catalog.datasets.length - exact.length,
    sampled: names,
  };
}

export async function createBackup({
  root = ROOT,
  storeFile = resolve(root, process.env.WM_PERSONAL_STORE_FILE || '.personal/store.ndjson'),
  personalDir = resolve(root, '.personal'),
  historyFile = resolve(root, process.env.WM_INTEL_HISTORY_DB || join(personalDir, 'intel-history.sqlite')),
  backupsDir = join(personalDir, 'data-service/backups'),
  now = new Date(),
  catalog = buildCatalog(),
  copy = copyFile,
  attempts = 5,
  delayMs = 3000,
} = {}) {
  const retry = { attempts, delayMs };
  const folder = join(backupsDir, now.toISOString().replaceAll(':', '-'));
  if (existsSync(folder)) throw new Error('backup folder already exists');
  const partial = folder + '.partial';
  await mkdir(partial, { recursive: true });
  try {
    const files = [];
    const add = name => { files.push(name); return join(partial, name); };

    const store = add(STORE);
    await retried(STORE, async () => {
      await copy(storeFile, store);
      await scanStore(store);
    }, retry);

    for (const [name, source] of [['intel-history.sqlite', historyFile],
      ['openrouter-quota.sqlite', join(personalDir, 'openrouter-quota.sqlite')]]) {
      if (!existsSync(source)) continue;
      const target = add(name);
      await retried(name, async () => {
        await rm(target, { force: true });
        const database = new DatabaseSync(source, { readOnly: true });
        try { await backupDatabase(database, target); }
        finally { database.close(); }
      }, retry);
    }

    // The collector rewrites its state in place, so a JSON copy must parse.
    for (const name of ['climate-zone-normals.json', 'collect-state.json']) {
      const source = join(personalDir, name);
      if (!existsSync(source)) continue;
      const target = add(name);
      await retried(name, async () => {
        await copyFile(source, target);
        JSON.parse(await readFile(target, 'utf8'));
      }, retry);
    }

    for (const source of ['LICENSE', 'public/openapi.json', 'shared/rss-allowed-domains.json', 'docs/source-terms.md',
      'docs/api-catalog.md', 'scripts/data-service/README.md', 'scripts/data-service/read.mjs',
      'scripts/_seed-payload-codec.mjs']) {
      // public/openapi.json is the old, untracked spec: a fresh checkout does not have it.
      if (source === 'public/openapi.json' && !existsSync(join(root, source))) continue;
      await copyFile(join(root, source), add(source.split('/').at(-1)));
    }
    await writeFile(add('catalog.json'), JSON.stringify(catalog, null, 2) + '\n');

    const manifest = {};
    for (const name of files) manifest[name] = await digest(join(partial, name));
    await writeFile(join(partial, 'manifest.json'), JSON.stringify(manifest, null, 2) + '\n');

    const report = await verifyBackup(partial, { now: now.getTime() });
    await mkdir(dirname(folder), { recursive: true });
    await rename(partial, folder);
    return { folder, bytes: Object.values(manifest).reduce((total, file) => total + file.size, 0), ...report };
  } catch (error) {
    await rm(partial, { recursive: true, force: true });
    throw error;
  }
}

if (process.argv[1] && pathToFileURL(process.argv[1]).href === import.meta.url) {
  loadEnvFile(import.meta.url, { only: ['WM_PERSONAL_STORE_FILE', 'WM_INTEL_HISTORY_DB'] });
  console.log(JSON.stringify(await createBackup(), null, 2));
}
