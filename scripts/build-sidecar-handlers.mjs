/** Bundle the API handlers (api/<domain>/v1/[rpc].ts) for the personal server. */

import { build } from 'esbuild';
import { readdir, stat } from 'node:fs/promises';
import { fileURLToPath } from 'node:url';
import path from 'node:path';
import { existsSync, rmSync } from 'node:fs';
import { findStaleHandlerBundles } from './lib/stale-handler-bundles.mjs';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const ROOT = path.resolve(__dirname, '..');
const apiDir = path.join(ROOT, 'api');

const entries = [];
for (const d of await readdir(apiDir, { withFileTypes: true })) {
  if (!d.isDirectory()) continue;
  const tsFile = path.join(apiDir, d.name, 'v1', '[rpc].ts');
  if (existsSync(tsFile)) entries.push(tsFile);
}

// A deleted domain leaves its gitignored [rpc].js bundle behind, and the local
// API server routes every .js under api/: remove bundles whose source is gone.
for (const file of findStaleHandlerBundles(apiDir)) {
  rmSync(file);
  console.log(`build:sidecar-handlers  removed stale bundle ${path.relative(ROOT, file)} (no [rpc].ts)`);
}

if (entries.length === 0) {
  console.log('build:sidecar-handlers  no domain handlers found, skipping');
  process.exit(0);
}

try {
  await build({
    entryPoints: entries,
    outdir: ROOT,
    outbase: ROOT,
    bundle: true,
    format: 'esm',
    platform: 'node',
    target: 'node20',
    treeShaking: true,
  });

  // Report results
  let totalKB = 0;
  for (const entry of entries) {
    const jsFile = entry.replace(/\.ts$/, '.js');
    if (existsSync(jsFile)) {
      const { size } = await stat(jsFile);
      totalKB += size / 1024;
    }
  }
  console.log(`build:sidecar-handlers  ${entries.length} domains  ${totalKB.toFixed(0)} KB total`);
} catch (err) {
  console.error('build:sidecar-handlers failed:', err.message);
  process.exit(1);
}
