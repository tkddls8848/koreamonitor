// Local catalog of contracts, not a claim about provider availability.
// Everything below is read from the code; a link the code does not show is left empty.
import { globSync, readFileSync } from 'node:fs';
import { basename, join } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import ts from 'typescript';
import { __testing__ as registry } from '../../api/health.js';
import { BOOTSTRAP_CACHE_KEYS } from '../../shared/bootstrap-tier-keys.js';
import { DEFAULT_COLLECTORS, STANDALONE_INTERVAL_MIN, collectorScript } from '../personal-collect.mjs';
import { PERSONAL_TASKS } from '../seed-personal-task.mjs';
import { namesKey, reach, writtenKeys } from './links.mjs';

const root = fileURLToPath(new URL('../../', import.meta.url));
const read = file => readFileSync(join(root, file), 'utf8').replaceAll('\r\n', '\n');
const files = pattern => globSync(pattern, { cwd: root }).map(file => file.replaceAll('\\', '/')).sort();
const sorted = values => [...new Set(values)].sort();

const KOREA_SOURCE_FILE = 'server/koreamonitor/infrastructure/v1/korea-incident-sources.ts';
const KOREA_PATH = '/api/infrastructure/v1/list-korea-incidents';

/** Credential names: the ones .env.example lists, and any other name read like one. */
function keyNames({ words, env, strings }) {
  const listed = new Set([...read('.env.example').matchAll(/^([A-Z][A-Z0-9_]+)=/gm)].map(([, name]) => name));
  const shaped = /^[A-Z0-9_]+_(API_KEYS?|ACCESS_TOKEN|SERVICE_KEY|TOKEN|CLIENT_ID|CLIENT_SECRET|PASSWORD|APP_ID)$/;
  const credential = /(KEYS?|TOKEN|EMAIL|PASSWORD|SECRET|CLIENT_ID|AUTH|PROXY_URL|API_URL)$/;
  const names = [...[...words].filter(name => listed.has(name) && credential.test(name)),
    ...[...env, ...strings].filter(name => shaped.test(name))];
  return sorted(names.filter(name => !/^(WM_|UPSTASH_|LOCAL_API_|RELAY_|CONVEX_|VERCEL_|CLERK_|DODO_|RESEND_)/.test(name)));
}

function terms() {
  const text = read('docs/source-terms.md');
  const providers = [...text.matchAll(/^\| ([a-z0-9.-]+\.[a-z]+) \| ([^|]+) \|/gmi)]
    .map(([, host, decision]) => ({ host, decision, reference: 'docs/source-terms.md' }));
  // Decision rows name some hosts in brackets after the service name.
  const decided = [];
  for (const [, source, decision] of text.matchAll(/^\| ([^|]*\([^|]*) \| ([^|]+) \|/gm)) {
    for (const [host] of source.matchAll(/[a-z0-9-]+(?:\.[a-z0-9-]+)*\.[a-z]{2,}/g)) {
      if (!host.endsWith('.geojson')) decided.push({ host, decision });
    }
  }
  const unconfirmed = [...text.matchAll(/^- `([a-z0-9.-]+\.[a-z]+)`$/gmi)].map(([, host]) => host);
  return { providers, decided, unconfirmed };
}

const described = found => ({
  hosts: sorted([...found.hosts.keys()]),
  keyNames: keyNames(found),
});

/** The scripts one collector runs: a bundle's sections, a personal task or a single seeder. */
function collectorJobs(name) {
  const script = 'scripts/' + basename(collectorScript(name));
  const interval = STANDALONE_INTERVAL_MIN[name] ?? null;
  const job = (entry, extra, options) => {
    const found = reach(join(root, entry), options);
    return { section: null, script: entry, intervalMinutes: interval, ...extra, ...described(found), writes: writtenKeys(found) };
  };
  if (PERSONAL_TASKS[name]) {
    const [task, key] = PERSONAL_TASKS[name];
    const result = job('scripts/personal-collector-tasks.cjs', {}, { only: task });
    result.writes.add(key);
    result.writes.add('seed-meta:' + key.replace(/:v\d+$/, ''));
    return [result];
  }
  if (!name.startsWith('bundle-')) return [job(script)];
  const source = ts.createSourceFile(script, read(script), ts.ScriptTarget.Latest, true);
  const sections = [];
  const visit = node => {
    if (ts.isObjectLiteralExpression(node)) {
      const property = Object.fromEntries(node.properties.filter(ts.isPropertyAssignment)
        .map(entry => [entry.name.getText(), entry.initializer]));
      if (property.label && property.script) {
        const text = value => (value && ts.isStringLiteralLike(value) ? value.text : null);
        // Intervals are plain products of the runner's units, such as `3 * HOUR`.
        const factors = property.intervalMs?.getText().split('*').map(factor => factor.trim());
        const units = { MIN: 1, HOUR: 60, DAY: 1440, WEEK: 10080 };
        // A product without a unit is already in milliseconds.
        const minutes = factors?.reduce((total, factor) => total * (units[factor] ?? Number(factor.replaceAll('_', ''))), 1)
          / (factors?.some(factor => factor in units) ? 1 : 60_000);
        const section = job('scripts/' + text(property.script), {
          section: text(property.label), intervalMinutes: Number.isFinite(minutes) ? minutes : null,
        });
        if (text(property.canonicalKey)) section.writes.add(text(property.canonicalKey));
        if (text(property.seedMetaKey)) section.writes.add('seed-meta:' + text(property.seedMetaKey));
        sections.push(section);
      }
    }
    ts.forEachChild(node, visit);
  };
  visit(source);
  // Several sections ending at one long host list means a shared source table: which host is whose is not readable.
  const uses = new Map();
  for (const { hosts } of sections) uses.set(String(hosts), (uses.get(String(hosts)) ?? 0) + 1);
  for (const section of sections) section.hostsShared = section.hosts.length > 3 && uses.get(String(section.hosts)) > 2;
  return sections;
}

/** Sources the screen's incident list asks on request; no collector runs them. */
function onDemandSources() {
  const file = join(root, KOREA_SOURCE_FILE);
  const source = ts.createSourceFile(file, read(KOREA_SOURCE_FILE), ts.ScriptTarget.Latest, true);
  const list = source.statements.filter(ts.isVariableStatement)
    .flatMap(statement => [...statement.declarationList.declarations])
    .find(declaration => declaration.name.getText() === 'KOREA_SOURCES');
  return list.initializer.elements.map(element => {
    const property = Object.fromEntries(element.properties.map(entry => [entry.name.getText(), entry.initializer]));
    const load = property.load ? property.load.getText() : '';
    const endpoints = [];
    for (const [, constantName, path] of load.matchAll(/url\((?:'https:\/\/|`\$\{(\w+)\})([^'`]*)['`]/g)) {
      // `${DATA_GO_KR}/...` names a base address declared in the same file.
      const base = constantName && new RegExp(`const ${constantName} = 'https://([^']+)'`).exec(source.text)?.[1];
      if (!constantName || base) endpoints.push((base ?? '') + path);
    }
    return {
      id: property.id.text, label: property.label.text, path: KOREA_PATH, keyName: property.keyEnv.text,
      cacheSeconds: Number(property.ttlSeconds.getText()), connected: Boolean(property.load), endpoints,
    };
  });
}

/** An operation whose file has another name is found through the service's handler object. */
function registeredHandler(service, version, operation) {
  const file = `server/koreamonitor/${service}/${version}/handler.ts`;
  if (!files(file).length) return null;
  const wanted = operation.replace(/-(\w)/g, (_, letter) => letter.toUpperCase());
  let target = null;
  const visit = node => {
    if (ts.isPropertyAssignment(node) && node.name.getText() === wanted) target = node.initializer;
    else if (ts.isShorthandPropertyAssignment(node) && node.name.getText() === wanted) target = node.name;
    ts.forEachChild(node, visit);
  };
  visit(ts.createSourceFile(file, read(file), ts.ScriptTarget.Latest, true));
  return target ? reach(join(root, file), { node: target }) : null;
}

/** The store keys and providers each RPC handler and standalone route refers to. */
function routes() {
  // The generated route definitions can be ahead of public/openapi.json.
  const rpc = [];
  for (const file of files('src/generated/server/**/service_server.ts')) {
    for (const [, method, path] of read(file).matchAll(/method: "([A-Z]+)",\s*path: "(\/api\/[^"]+)"/g)) {
      const [, , service, version, operation] = path.split('/');
      const handler = `server/koreamonitor/${service}/${version}/${operation}.ts`;
      const direct = files(handler).length > 0;
      const found = direct ? reach(join(root, handler)) : registeredHandler(service, version, operation);
      rpc.push({
        method, path, handler: direct ? handler : found ? `server/koreamonitor/${service}/${version}/handler.ts` : null,
        ...(found ? described(found) : { hosts: [], keyNames: [] }),
        strings: found?.strings ?? new Set(),
      });
    }
  }
  // Source templates also cover the standalone routes that have no RPC declaration.
  const templates = new Map();
  for (const path of files('api/**/*.{js,ts}')) {
    if (path.includes('/_') || path.endsWith('.d.ts') || path.includes('[rpc]') || /\.test\./.test(path)) continue;
    if (path.endsWith('.js') || /export default\b/.test(read(path))) {
      templates.set('/' + path.replace(/\.[jt]s$/, '').replace(/\/index$/, ''), path);
    }
  }
  return { rpc, templates };
}

export function buildCatalog() {
  const { rpc, templates } = routes();
  const onDemand = onDemandSources();
  const jobsByCollector = DEFAULT_COLLECTORS.map(name => [name, collectorJobs(name)]);
  const collectors = DEFAULT_COLLECTORS.map((name, index) => ({
    name, script: 'scripts/' + basename(collectorScript(name)),
    intervalMinutes: STANDALONE_INTERVAL_MIN[name] ?? null,
    jobs: jobsByCollector[index][1].map(({ writes, ...job }) => job),
  }));
  // The registry, the health document and the health endpoint itself name every key, so they are not readers.
  const readers = [...templates].filter(([path]) => !['/api/health', '/api/seed-health', '/api/bootstrap', '/api/infrastructure/v1/get-bootstrap-data'].includes(path))
    .map(([path, file]) => [path, reach(join(root, file)).strings]);
  readers.push(...rpc.filter(route => route.path !== '/api/infrastructure/v1/get-bootstrap-data')
    .map(route => [route.path, route.strings]));

  const datasets = Object.entries({ ...registry.BOOTSTRAP_KEYS, ...registry.STANDALONE_KEYS })
    .map(([name, key]) => {
      const metadataKey = registry.SEED_META[name]?.key ?? null;
      const writers = [];
      for (const [collector, jobs] of jobsByCollector) {
        for (const job of jobs) {
          if (!namesKey(job.writes, key) && !(metadataKey && job.writes.has(metadataKey))) continue;
          writers.push({
            collector, section: job.section, script: job.script, intervalMinutes: job.intervalMinutes,
            hosts: job.hosts, hostsShared: job.hostsShared === true, keyNames: job.keyNames,
          });
        }
      }
      const apiPaths = readers.filter(([, strings]) => namesKey(strings, key)).map(([path]) => path);
      if (BOOTSTRAP_CACHE_KEYS[name] === key) apiPaths.push('/api/bootstrap?keys=' + name);
      return {
        name, key, metadataKey,
        maxStaleMinutes: registry.SEED_META[name]?.maxStaleMin ?? null,
        apiPaths: sorted(apiPaths), writers,
        // The incident service caches each source it asks under its own id.
        onDemandSource: onDemand.find(source => key === `korea:src:${source.id}:v1`)?.id ?? null,
      };
    });
  const { providers, decided, unconfirmed } = terms();
  return {
    version: 1,
    rpc: rpc.map(({ method, path, handler, hosts, keyNames: names }) => ({ method, path, handler, hosts, keyNames: names })),
    routeTemplates: [...templates.keys()].sort(), collectors, datasets, providers,
    decidedHosts: decided, unconfirmedHosts: unconfirmed, onDemandSources: onDemand,
  };
}

if (process.argv[1] && pathToFileURL(process.argv[1]).href === import.meta.url) {
  console.log(JSON.stringify(buildCatalog(), null, 2));
}
