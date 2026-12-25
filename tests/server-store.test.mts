import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, utimesSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { after, describe, it } from 'node:test';

import { createCache } from '../server/cache.ts';
import { isTestRuntime, loadEnv } from '../server/env.ts';
import { fileNameForKey, keyForFileName, openStore } from '../server/store.ts';

const directories: string[] = [];
after(() => directories.forEach((directory) => rmSync(directory, { recursive: true, force: true })));
function scratch(): string {
  const directory = mkdtempSync(join(tmpdir(), 'wm-store-'));
  directories.push(directory);
  return directory;
}
function setup() {
  const directory = scratch();
  const clock = { now: 1_800_000_000_000 };
  const logs: string[] = [];
  const open = () => openStore(directory, { now: () => clock.now, log: (line) => logs.push(line) });
  return { directory, clock, logs, open, store: open() };
}

describe('file names of keys', () => {
  it('are safe on Windows, distinct without regard to case, and lead back to the key', () => {
    const keys = ['road:cctv:v1', 'korea:src:its:v1', 'infra:place-weather:v1:37.50,127.00', 'A:b', 'a:B', 'con', 'nul.x:1', '.hidden', 'x/y\\z*?"<>|', '한글:키', 'a~b=c'];
    const names = keys.map(fileNameForKey);
    assert.equal(new Set(names.map((name) => name.toLowerCase())).size, keys.length);
    for (const name of names) {
      assert.doesNotMatch(name, /[<>:"/\\|?*]/, name);
      assert.doesNotMatch(name, /^(?:con|nul)\b|^\./, name);
    }
    assert.deepEqual(names.map(keyForFileName), keys);
    assert.equal(fileNameForKey('road:cctv:v1'), 'road~cctv~v1.json');
    assert.equal(keyForFileName('road~cctv~v1.json.12.ab.tmp'), null);
    assert.throws(() => fileNameForKey(''));
  });
});

describe('the file store', () => {
  it('keeps values, and another opening of the same folder reads them at once', () => {
    const { store, open } = setup();
    const other = open();
    assert.equal(other.get('road:cctv:v1'), null);
    store.set('road:cctv:v1', { cameras: [1] });
    assert.deepEqual(other.get('road:cctv:v1'), { cameras: [1] });
    other.set('road:cctv:v1', { cameras: [2] });
    assert.deepEqual(store.get('road:cctv:v1'), { cameras: [2] });
    store.delete('road:cctv:v1');
    assert.equal(other.get('road:cctv:v1'), null);
    store.delete('road:cctv:v1');
  });

  it('removes what has expired, when it is read and in a sweep', () => {
    const { store, clock, directory } = setup();
    store.set('a:1', 1, 10);
    store.set('a:2', 2, 10);
    store.set('a:3', 3);
    clock.now += 9_999;
    assert.equal(store.get('a:1'), 1);
    clock.now += 1;
    assert.equal(store.get('a:1'), null);
    assert.ok(!existsSync(join(directory, 'a~1.json')));
    writeFileSync(join(directory, 'a~9.json.1.abc.tmp'), 'half');
    utimesSync(join(directory, 'a~9.json.1.abc.tmp'), 0, 0);
    store.sweep();
    assert.deepEqual(readdirSync(directory), ['a~3.json']);
    assert.deepEqual(store.keys(), ['a:3']);
  });

  it('gives an entry a new lifetime', () => {
    const { store, clock } = setup();
    store.set('k', 'v', 10);
    clock.now += 9_000;
    store.expire('k', 10);
    store.expire('missing', 10);
    clock.now += 9_000;
    assert.equal(store.get('k'), 'v');
    assert.deepEqual(store.keys(), ['k']);
  });

  it('creates a key for one caller only, until it expires', () => {
    const { store, open, clock, directory } = setup();
    assert.equal(store.setIfAbsent('lock:a', '1', 1800), true);
    assert.equal(open().setIfAbsent('lock:a', '2', 1800), false);
    assert.equal(store.get('lock:a'), '1');
    clock.now += 1_800_000;
    assert.equal(open().setIfAbsent('lock:a', '3', 1800), true);
    assert.equal(store.get('lock:a'), '3');
    assert.deepEqual(readdirSync(directory), ['lock~a.json']);
  });

  it('reports a file it cannot read and moves it aside instead of overwriting it', () => {
    const { store, directory, logs } = setup();
    for (const [index, content] of ['', '{"expiresAt":null,"val', '[1]', '{"value":1}'].entries()) {
      writeFileSync(join(directory, `k~${index}.json`), content);
      assert.equal(store.get(`k:${index}`), null, content);
      const aside = readdirSync(directory).find((name) => name.startsWith(`k~${index}.json.unreadable-`));
      assert.ok(aside, content);
      assert.equal(readFileSync(join(directory, aside), 'utf8'), content);
    }
    assert.equal(logs.length, 4);
    writeFileSync(join(directory, 'lock~x.json'), 'broken');
    assert.equal(store.setIfAbsent('lock:x', '1', 10), true);
    assert.equal(logs.length, 5);
    store.sweep();
    assert.equal(readdirSync(directory).filter((name) => name.includes('.unreadable-')).length, 5, 'kept');
  });

  it('throws for a file it cannot open, never answering "no data"', () => {
    const { store, directory } = setup();
    mkdirSync(join(directory, 'k.json'));
    assert.throws(() => store.get('k'), /cannot be opened/);
  });

  it('is never left broken or empty by a killed process', { timeout: 120_000 }, async () => {
    const { directory, logs, store } = setup();
    const script = join(scratch(), 'writer.mjs');
    writeFileSync(script, `
      import { openStore } from ${JSON.stringify(new URL('../server/store.ts', import.meta.url).href)};
      const store = openStore(process.argv[2]);
      const big = 'x'.repeat(2_000_000);
      store.set('road:cctv:v1', { n: 0, big });
      process.stdout.write('ready');
      for (let n = 1; ; n += 1) store.set('road:cctv:v1', { n, big });
    `);
    for (let round = 0; round < 25; round += 1) {
      const child = spawn(process.execPath, [script, directory], { stdio: ['ignore', 'pipe', 'inherit'] });
      await new Promise<void>((resolve, reject) => {
        child.stdout.once('data', () => resolve());
        child.once('exit', (status) => reject(new Error(`writer ended with ${status}`)));
      });
      await new Promise((resolve) => setTimeout(resolve, Math.random() * 60));
      const exited = new Promise((resolve) => child.once('exit', resolve));
      child.kill('SIGKILL');
      await exited;
      const value = store.get('road:cctv:v1') as { n: number; big: string } | null;
      assert.equal(value?.big.length, 2_000_000, `round ${round}`);
    }
    assert.deepEqual(logs, []);
    assert.deepEqual(store.keys(), ['road:cctv:v1']);
  });
});

describe('the cache over the store', () => {
  it('runs once for everyone asking and keeps the answer for its lifetime', async () => {
    const { store, clock } = setup();
    const cached = createCache(store, () => clock.now);
    let runs = 0;
    const run = async () => { runs += 1; return { runs }; };
    assert.deepEqual(await Promise.all([cached('k', 10, run), cached('k', 10, run)]), [{ runs: 1 }, { runs: 1 }]);
    assert.deepEqual(await createCache(store, () => clock.now)('k', 10, run), { runs: 1 }, 'kept across restarts');
    clock.now += 10_000;
    assert.deepEqual(await cached('k', 10, run), { runs: 2 });
  });

  it('keeps a failure and a thrown run only as long as told', async () => {
    const { store, clock } = setup();
    const cached = createCache(store, () => clock.now);
    let runs = 0;
    const none = async () => { runs += 1; return null; };
    const boom = async () => { runs += 1; throw new Error('boom'); };
    const options = { failureTtlSeconds: 120, errorTtlSeconds: 30 };
    assert.equal(await cached('a', 600, none, options), null);
    clock.now += 119_000;
    assert.equal(await cached('a', 600, none, options), null);
    assert.equal(runs, 1);
    clock.now += 1_000;
    await cached('a', 600, none, options);
    assert.equal(runs, 2);
    await assert.rejects(cached('b', 600, boom, options), /boom/);
    assert.equal(await cached('b', 600, boom, options), null);
    clock.now += 30_000;
    await assert.rejects(cached('b', 600, boom, options), /boom/);
    assert.equal(runs, 4);
    await assert.rejects(cached('c', 600, boom), /boom/);
    await assert.rejects(cached('c', 600, boom), /boom/);
    assert.equal(runs, 6, 'not kept without errorTtlSeconds');
  });

  it('gives up on a run that hangs', async () => {
    const { store } = setup();
    const alive = setTimeout(() => {}, 1_000);
    await assert.rejects(createCache(store)('k', 10, () => new Promise<null>(() => {}), { timeoutMs: 5 }), /timed out/);
    clearTimeout(alive);
  });

  it('holds an answer in memory when the store cannot keep it', async () => {
    let runs = 0;
    let now = 0;
    const broken = { get: () => { throw new Error('EPERM'); }, set: () => { throw new Error('EPERM'); } };
    const cached = createCache(broken, () => now, () => {});
    const run = async () => (runs += 1);
    assert.equal(await cached('k', 10, run), 1);
    assert.equal(await cached('k', 10, run), 1);
    now += 10_000;
    assert.equal(await cached('k', 10, run), 2);
  });
});

describe('settings from .env.local', () => {
  const file = () => {
    const path = join(scratch(), 'env');
    writeFileSync(path, [
      '# a comment', 'WM_PERSONAL_HOST=', 'WM_PERSONAL_PORT=3100', 'ITS_API_KEY="quoted=key"', "KOSIS_API_KEY='k'", 'UTIC_API_KEY=from-file',
      'WM_PERSONAL_STORE_DIR=/elsewhere', 'UPSTASH_REDIS_REST_URL=http://example.test', 'not a setting',
    ].join('\r\n'));
    return path;
  };

  it('reads only the listed names, and what is already set wins, also when it is empty', () => {
    const env: NodeJS.ProcessEnv = { UTIC_API_KEY: 'already', KOSIS_API_KEY: '' };
    loadEnv(file(), env);
    assert.deepEqual(env, { UTIC_API_KEY: 'already', WM_PERSONAL_HOST: '', WM_PERSONAL_PORT: '3100', ITS_API_KEY: 'quoted=key', KOSIS_API_KEY: '' });
  });

  it('is never loaded in a test run, and a missing file is nothing', () => {
    assert.equal(isTestRuntime(), true);
    for (const env of [{ NODE_ENV: 'test' }, { NODE_TEST_CONTEXT: 'x' }, { VITEST: '1' }] as NodeJS.ProcessEnv[]) {
      const before = { ...env };
      loadEnv(file(), env);
      assert.deepEqual(env, before);
    }
    const env: NodeJS.ProcessEnv = {};
    loadEnv(join(scratch(), 'absent'), env);
    assert.deepEqual(env, {});
  });
});
