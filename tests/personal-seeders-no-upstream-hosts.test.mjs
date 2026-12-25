// This project runs its collectors and its API on its own personal server. A
// seeder or server-side module that targets the previous operator's hosts sends
// our traffic to a third party and leaves our store empty. This guard:
//   - follows every seed-*.mjs (bundles included) through the relative
//     .js/.mjs/.cjs/.json modules it imports in scripts/, shared/, server/ and
//     api/ (TypeScript resolution is out of scope), and
//   - scans the server-side config of fetch targets and the server runtime:
//     every JSON file under shared/ (the news catalog and
//     its mirror), the server/ TypeScript and JavaScript sources, the
//     scripts/local/ personal-server modules, and the api/ handlers (tracked
//     sources; tests and gitignored build outputs are skipped),
// and fails on any host under that domain. The domain is someone else's, so it is
// held as the SHA-256 of its registrable name. It matches hosts, not file names.
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { existsSync, readdirSync, readFileSync, statSync } from 'node:fs';
import path from 'node:path';
import test from 'node:test';
import { fileURLToPath } from 'node:url';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const SCRIPTS = path.join(ROOT, 'scripts');
const CLOSURE_ROOTS = ['scripts', 'shared', 'server', 'api'].map((dir) => path.join(ROOT, dir) + path.sep);

// Any host under the previous operator's domain: apex and every subdomain.
const UPSTREAM_DIGEST = '36d7c0a5280b20c119c6994558706ff5217fef8f2001a261cf37b0e6fceb263b';
const HOSTNAME = /\b(?:[a-z0-9-]+\.)+[a-z]{2,}\b/gi;
const digestOf = (domain) => createHash('sha256').update(domain).digest('hex');
const targetsUpstream = (code, digest = UPSTREAM_DIGEST) =>
  (code.match(HOSTNAME) ?? []).some((host) => digestOf(host.toLowerCase().split('.').slice(-2).join('.')) === digest);

// Server-side JSON that names hosts without fetching them, skipped whole.
// Documentation-only: each must still exist (checked below).
const ATTRIBUTION_LEDGERS = new Map([
  // Generated product facts (scripts/generate-derived.mjs): the upstream
  // site's page and pricing links as marketing copy. No code fetches them.
]);

const IMPORT_PATTERNS = [
  /\bfrom\s*['"](\.{1,2}\/[^'"]+)['"]/g,
  /\bimport\s*['"](\.{1,2}\/[^'"]+)['"]/g,
  /\bimport\s*\(\s*['"](\.{1,2}\/[^'"]+)['"]\s*\)/g,
  /\brequire\s*\(\s*['"](\.{1,2}\/[^'"]+)['"]\s*\)/g,
];
const EXTENSIONS = ['', '.mjs', '.cjs', '.js', '.json'];
const FOLLOWED = /\.(?:mjs|cjs|js|json)$/;

const rel = (file) => path.relative(ROOT, file).split(path.sep).join('/');

function resolveImport(fromFile, specifier) {
  const base = path.resolve(path.dirname(fromFile), specifier);
  for (const ext of EXTENSIONS) {
    const candidate = base + ext;
    if (FOLLOWED.test(candidate) && existsSync(candidate) && statSync(candidate).isFile()) return candidate;
  }
  return null;
}

// Comments may name the upstream hosts (history, rationale); code may not.
function codeLines(source) {
  return source.split('\n').map((line, index) => {
    const trimmed = line.trim();
    if (trimmed.startsWith('//') || trimmed.startsWith('*') || trimmed.startsWith('/*')) return [index + 1, ''];
    return [index + 1, line.replace(/(^|\s)\/\/.*$/, '$1')];
  });
}

function seederClosure() {
  const roots = readdirSync(SCRIPTS).filter((name) => /^seed-.*\.mjs$/.test(name)).map((name) => path.join(SCRIPTS, name));
  return importClosure(roots);
}

// The AIS relay (a long-running collector) and every module it requires.
function relayClosure() {
  return importClosure([path.join(SCRIPTS, 'personal-providers.cjs')]);
}

function importClosure(roots) {
  const seen = new Set();
  const queue = [...roots];
  while (queue.length) {
    const file = queue.pop();
    if (seen.has(file)) continue;
    seen.add(file);
    if (file.endsWith('.json')) continue;
    const source = readFileSync(file, 'utf8');
    for (const pattern of IMPORT_PATTERNS) {
      for (const match of source.matchAll(pattern)) {
        const target = resolveImport(file, match[1]);
        if (target && CLOSURE_ROOTS.some((dir) => target.startsWith(dir))) queue.push(target);
      }
    }
  }
  return { roots, files: [...seen] };
}

function walk(dir, keep) {
  const out = [];
  for (const entry of readdirSync(dir, { withFileTypes: true })) {
    const full = path.join(dir, entry.name);
    if (entry.isDirectory()) {
      if (entry.name !== 'node_modules' && entry.name !== '__tests__') out.push(...walk(full, keep));
    } else if (keep(entry.name)) {
      out.push(full);
    }
  }
  return out;
}

// Gitignored api/ build outputs (see .gitignore): the sebuf gateway and domain
// handler bundles, the personal edge bundles written next to their .ts source,
// and the generated inventory facts. Their sources are scanned instead.
function isApiBuildOutput(file) {
  const name = path.basename(file);
  if (name === '[rpc].js' || name.startsWith('[[')) return true;
  if (rel(file) === 'api/_inventory-facts.generated.js') return true;
  return name.endsWith('.js') && existsSync(file.replace(/\.js$/, '.ts'));
}

function apiHandlers() {
  return walk(path.join(ROOT, 'api'), (name) => /\.(?:ts|js|mjs|cjs)$/.test(name)
    && !/\.(?:test|spec)\.[cm]?[jt]s$/.test(name) && !name.endsWith('.d.ts'))
    .filter((file) => !isApiBuildOutput(file));
}

const isSource = (name) => /\.(?:ts|js|mjs|cjs)$/.test(name) && !/\.(?:test|spec)\.[cm]?[jt]s$/.test(name) && !name.endsWith('.d.ts');

// The personal server's own modules (the API host, the embedded store and its
// REST proxy, the handler builder): top level of scripts/local/ only.
function personalServerModules() {
  const dir = path.join(ROOT, 'scripts', 'local');
  return readdirSync(dir, { withFileTypes: true })
    .filter((entry) => entry.isFile() && entry.name.endsWith('.mjs') && isSource(entry.name))
    .map((entry) => path.join(dir, entry.name));
}

function serverSideConfig() {
  return [
    ...walk(path.join(ROOT, 'shared'), (name) => name.endsWith('.json')),
    ...walk(path.join(ROOT, 'server'), (name) => /\.(?:ts|js)$/.test(name) && isSource(name)),
    ...personalServerModules(),
    ...apiHandlers(),
  ];
}

function offendersIn(files) {
  const offenders = [];
  for (const file of files) {
    for (const [lineNo, code] of codeLines(readFileSync(file, 'utf8'))) {
      if (targetsUpstream(code)) offenders.push(`${rel(file)}:${lineNo}: ${code.trim().slice(0, 160)}`);
    }
  }
  return offenders;
}

function scannedFiles() {
  return [...new Set([...seederClosure().files, ...relayClosure().files, ...serverSideConfig()])]
    .filter((file) => !ATTRIBUTION_LEDGERS.has(rel(file)));
}

test('the guard reaches every seeder and the modules they import, across the repo', () => {
  const { roots, files } = seederClosure();
  assert.ok(roots.length > 200, `expected the full seeder set, found ${roots.length}`);
  const names = new Set(files.map(rel));
  for (const expected of ['scripts/_seed-utils.mjs', 'scripts/lib/news-digest-warm.cjs', 'scripts/seed-bundle-derived-signals.mjs']) {
    assert.ok(names.has(expected), `${expected} is part of the scanned closure`);
  }
  const outsideScripts = files.map(rel).filter((name) => !name.startsWith('scripts/'));
  assert.ok(outsideScripts.length > 0, 'the closure follows imports out of scripts/');
  assert.ok(!files.some((file) => /\.(?:ts|mts|tsx)$/.test(file)), 'TypeScript resolution stays out of scope');
});

test('no seeder, or module a seeder imports, targets the upstream operator hosts', () => {
  const offenders = offendersIn(seederClosure().files);
  assert.deepEqual(offenders, [], `Seeders must call the personal server (personalOrigin) or a direct source, not the upstream cloud:\n${offenders.join('\n')}`);
});

test('the AIS relay, and every module it requires, targets no upstream operator host', () => {
  const { files } = relayClosure();
  const names = new Set(files.map(rel));
  for (const expected of ['scripts/personal-providers.cjs']) {
    assert.ok(names.has(expected), `${expected} is part of the relay closure`);
  }
  const offenders = offendersIn(files.filter((file) => !ATTRIBUTION_LEDGERS.has(rel(file))));
  assert.deepEqual(offenders, [], `The relay must call the personal server or a direct source, never the previous operator's hosts:\n${offenders.join('\n')}`);
});

test('no server-side module or fetch-target config names the upstream operator hosts', () => {
  const files = serverSideConfig().filter((file) => !ATTRIBUTION_LEDGERS.has(rel(file)));
  const names = files.map(rel);
  assert.ok(names.includes('shared/news-catalog.json'), 'the news catalog is scanned');
  // The digest's feed fetcher (own-API path feeds, relay fallback) is scanned.
  assert.ok(names.includes('server/koreamonitor/news/v1/list-feed-digest.ts'), 'list-feed-digest.ts is scanned');
  // server/ JavaScript (the brief magazine renderer) and the personal server's
  // own modules are scanned.
  for (const expected of [
    'server/_shared/brief-render.js',
    'scripts/local/local-api-server.mjs',
    'scripts/local/embedded-store.mjs',
    'scripts/local/redis-rest-proxy.mjs',
  ]) {
    assert.ok(names.includes(expected), `${expected} is scanned`);
  }
  // The api/ handlers are scanned, including the Trip Assessment route and the
  // MCP travel-risk modules it still runs; tests and build outputs are not.
  for (const expected of [
    'api/travel-risk-assessment.ts',
    'api/mcp/registry/travel-risk-tool.ts',
    'api/mcp/registry/analysis-tools.ts',
    'api/bootstrap.js',
    'api/miit-news.js',
    'api/youtube/live.js',
  ]) {
    assert.ok(names.includes(expected), `${expected} is scanned`);
  }
  assert.ok(!names.some((name) => /\.test\./.test(name)), 'tests are not scanned');
  assert.ok(!names.some((name) => /\[rpc\]\.js$/.test(name)), 'api/ build outputs are not scanned');
  for (const file of ATTRIBUTION_LEDGERS.keys()) assert.ok(existsSync(path.join(ROOT, file)), `${file} is still on disk`);
  const offenders = offendersIn(files);
  assert.deepEqual(offenders, [], `Server-side code must call this fork's own routes or the real source, never the previous operator's hosts:\n${offenders.join('\n')}`);
});

test('the api/ build-output filter skips only generated bundles', () => {
  const at = (p) => path.join(ROOT, p);
  assert.ok(isApiBuildOutput(at('api/market/v1/[rpc].js')));
  assert.ok(isApiBuildOutput(at('api/[[...path]].js')));
  assert.ok(isApiBuildOutput(at('api/_inventory-facts.generated.js')));
  assert.ok(isApiBuildOutput(at('api/travel-risk-assessment.js')), 'a .js next to its .ts source is a personal edge bundle');
  assert.ok(!isApiBuildOutput(at('api/bootstrap.js')));
  assert.ok(!isApiBuildOutput(at('api/_cii-coverage-baseline.generated.js')), 'tracked generated modules stay scanned');
});

test('the host match catches every host under a domain, and nothing that only resembles it', () => {
  const SAMPLE = digestOf('koreamonitor.test');
  for (const line of [
    "const API_BASE = process.env.API_BASE_URL || 'https://api.koreamonitor.test';",
    "const RELAY_URL = process.env.RELAY_URL || 'https://proxy.koreamonitor.test';",
    "fetch('https://www.koreamonitor.test/api/bootstrap')",
    '"url": "https://api.koreamonitor.test/api/miit-news",',
    '<script async src="https://abacus.koreamonitor.test/script.js"></script>',
    "const TILES = 'https://maps.koreamonitor.test/{z}/{x}/{y}.pbf';",
    "await fetch('https://koreamonitor.test/api/youtube/live');",
    "const WEBHOOK_BASE = 'https://api.koreamonitor.test/api/v2/shipping';",
  ]) {
    assert.ok(targetsUpstream(line, SAMPLE), line);
    assert.ok(!targetsUpstream(line), `the real digest is not the reserved test domain: ${line}`);
  }
  assert.ok(targetsUpstream("const UA = 'x/1.0 (+https://www.koreamonitor.test)';", SAMPLE));
  assert.ok(!targetsUpstream("const UA = 'KoreaMonitor/1.0';", SAMPLE));
  assert.ok(!targetsUpstream("const HOST = 'koreamonitor.testlication.example';", SAMPLE));
});
