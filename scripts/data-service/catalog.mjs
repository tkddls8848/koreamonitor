// Local catalog of contracts, not a claim about provider availability.
import { globSync, readFileSync } from 'node:fs';
import { basename, join } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { __testing__ as registry } from '../../api/health.js';
import { DEFAULT_COLLECTORS, STANDALONE_INTERVAL_MIN, collectorScript } from '../personal-collect.mjs';

const root = fileURLToPath(new URL('../../', import.meta.url));

export function buildCatalog() {
  // The generated route definitions can be ahead of public/openapi.json.
  const rpc = [];
  for (const file of globSync('src/generated/server/**/service_server.ts', { cwd: root }).sort()) {
    const source = readFileSync(join(root, file), 'utf8');
    const routes = source.matchAll(/method: "([A-Z]+)",\s*path: "(\/api\/[^"]+)"/g);
    for (const [, method, path] of routes) rpc.push({ method, path });
  }
  const collectors = DEFAULT_COLLECTORS.map(name => ({
    name, script: 'scripts/' + basename(collectorScript(name)),
    intervalMinutes: STANDALONE_INTERVAL_MIN[name] ?? null,
  }));
  const datasets = Object.entries({ ...registry.BOOTSTRAP_KEYS, ...registry.STANDALONE_KEYS })
    .map(([name, key]) => ({
      name, key, metadataKey: registry.SEED_META[name]?.key ?? null,
      maxStaleMinutes: registry.SEED_META[name]?.maxStaleMin ?? null,
    }));
  const terms = readFileSync(join(root, 'docs/source-terms.md'), 'utf8');
  const providers = [...terms.matchAll(/^\| ([a-z0-9.-]+\.[a-z]+) \| ([^|]+) \|/gmi)]
    .map(([, host, decision]) => ({ host, decision, reference: 'docs/source-terms.md' }));
  // Source templates also cover the standalone routes that have no RPC declaration.
  const templates = new Set();
  for (const file of globSync('api/**/*.{js,ts}', { cwd: root })) {
    const path = file.replaceAll('\\', '/');
    if (path.includes('/_') || path.endsWith('.d.ts') || path.includes('[rpc]')) continue;
    if (path.endsWith('.js') || /export default\b/.test(readFileSync(join(root, file), 'utf8'))) {
      templates.add('/' + path.replace(/\.[jt]s$/, '').replace(/\/index$/, ''));
    }
  }
  return { version: 1, rpc, routeTemplates: [...templates].sort(), collectors, datasets, providers };
}

if (process.argv[1] && pathToFileURL(process.argv[1]).href === import.meta.url) {
  console.log(JSON.stringify(buildCatalog(), null, 2));
}
