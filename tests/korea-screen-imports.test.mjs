import assert from 'node:assert/strict';
import { existsSync, readFileSync } from 'node:fs';
import path from 'node:path';
import { describe, it } from 'node:test';
import { fileURLToPath } from 'node:url';

// The KoreaMonitor screen (korea.html, src/korea/) must stand without the older World Monitor screen, which is removed in
// the next step. This walks what the screen imports, however deep, and fails if any of it is that screen's.

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const SRC = path.join(ROOT, 'src');

/** What the new screen may take from outside src/korea: the shared modules step 3 has to keep. */
const SHARED_SRC = [
  // The region codes and names of the 지역 통계 tab, shared with its server side.
  'shared/korea-regions.ts',
  'src/bootstrap/abort-signal-fallbacks.ts',
  'src/bootstrap/dom-fallbacks.ts',
  'src/generated/client/worldmonitor/infrastructure/v1/service_client.ts',
  'src/services/ai-flow-settings.ts',
  'src/services/live-video/model.ts',
  'src/services/live-video/session.ts',
  'src/services/live-video/youtube-iframe-api.ts',
  'src/services/timeout-signal.ts',
  'src/utils/safe-storage.ts',
];

const IMPORT = /(?:^|[\n;])\s*(?:import|export)\s+(?:type\s+)?(?:[^'"()]*?\s+from\s+)?['"]([^'"]+)['"]|\bimport\(\s*['"]([^'"]+)['"]\s*\)/g;

function resolve(from, specifier) {
  let base;
  if (specifier.startsWith('@/')) base = path.join(SRC, specifier.slice(2));
  else if (specifier.startsWith('.')) base = path.resolve(path.dirname(from), specifier);
  else return null; // a package
  for (const candidate of [base, `${base}.ts`, `${base}.js`, `${base}.mjs`, path.join(base, 'index.ts')]) {
    if (existsSync(candidate) && /\.(?:ts|js|mjs)$/.test(candidate)) return candidate;
  }
  return null;
}

function closure(entry) {
  const seen = new Set();
  const queue = [entry];
  while (queue.length > 0) {
    const file = queue.pop();
    if (seen.has(file)) continue;
    seen.add(file);
    const code = readFileSync(file, 'utf8');
    for (const match of code.matchAll(IMPORT)) {
      const next = resolve(file, match[1] ?? match[2] ?? '');
      if (next) queue.push(next);
    }
  }
  return [...seen].map((file) => path.relative(ROOT, file).split(path.sep).join('/')).sort();
}

const files = closure(path.join(SRC, 'korea', 'main.ts'));

describe('the KoreaMonitor screen stands on its own', () => {
  it('reaches the app, its model, its map and its camera player', () => {
    for (const name of ['main', 'app', 'model', 'map', 'basemap', 'camera', 'api', 'view', 'tour', 'tour-map', 'tour-player', 'tour-places', 'stats', 'stats-model', 'stats-map', 'stats-chart']) assert.ok(files.includes(`src/korea/${name}.ts`), name);
  });

  it('imports from outside src/korea only the shared modules listed here', () => {
    const outside = files.filter((file) => !file.startsWith('src/korea/'));
    assert.deepEqual(outside, SHARED_SRC);
  });

  it('imports nothing of the older screen, its panels, variants, styles or strings', () => {
    const older = /^src\/(?:components|app|config|locales|styles|features|workers|e2e)\/|^src\/bootstrap\/(?!abort-signal-fallbacks|dom-fallbacks)|^src\/(?:App|main|settings-window|live-channels-window)\.ts$/;
    assert.deepEqual(files.filter((file) => older.test(file)), []);
  });

  it('uses no service that pulls the older runtime in (i18n, runtime, bootstrap, panels)', () => {
    const services = files.filter((file) => file.startsWith('src/services/'));
    for (const file of services) assert.doesNotMatch(file, /i18n|runtime|bootstrap|rpc-client|generated-rpc-clients|road-cctv/, file);
  });

  it('has its own page that loads only its own script', () => {
    const html = readFileSync(path.join(ROOT, 'korea.html'), 'utf8');
    assert.deepEqual([...html.matchAll(/<script[^>]*\ssrc="([^"]+)"/g)].map((match) => match[1]), ['/src/korea/main.ts']);
    assert.doesNotMatch(html, /index\.html|dashboard\.html|\/src\/main\.ts/);
  });
});
