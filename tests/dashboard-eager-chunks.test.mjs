import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { existsSync, readFileSync, readdirSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { guardBuiltOutput, shouldSkipBuiltOutput } from './_lib/built-output-guard.mjs';

const __dirname = dirname(fileURLToPath(import.meta.url));
const repoRoot = resolve(__dirname, '..');
const distDir = resolve(repoRoot, 'dist');
const dashboardHtml = resolve(distDir, 'dashboard.html');

function shouldSkipDashboard() {
  return shouldSkipBuiltOutput(dashboardHtml);
}

// Large static config DATA TABLES intentionally kept OFF the eager dashboard
// critical path (#4404 — main.js diet round 2). Each must (a) build as its own
// chunk and (b) NOT appear in dashboard.html modulepreload or be statically
// imported by the main entry chunk. A re-added @/config barrel value re-export
// or a new eager consumer would re-eagerise the table and fail this guard.
//
// Dist-gated: skips when dist/dashboard.html is absent (unless
// WM_EXPECT_BUILT_OUTPUT=1 is set, which makes it fail instead so CI cannot
// silently skip). CI exports WM_EXPECT_BUILT_OUTPUT=1 before `npm run test:data`
// and builds the dashboard first (the step added in #4393).
const DEFERRED_TABLE_CHUNKS = ['tech-geo-data', 'airports-data', 'ai-datacenters-data', 'geo-map-data', 'military-bases-data'];
// agent-bus-applier + shared/agent-bus-actions pull in zod (~69KB raw). They are
// only reachable through the lazy chat-analyst panel's action handler, so they
// must ship in the chat-analyst graph (agent-bus-actions chunk), NOT eager main.
// Re-adding a static `import { applyAgentBusAction }` to panel-layout would inline
// the subtree (and zod) into main — collapsing this chunk and failing the guard.
const DEFERRED_AGENT_BUS_CHUNKS = ['agent-bus-actions'];
// npm libs only needed by opt-in/non-boot features, lazy-loaded off the eager entry:
// (satellite.es went away with the 3D globe's live satellite layer.)
// Re-adding a static `import` would re-eagerise it into main and fail this.
const DEFERRED_NPM_LIB_CHUNKS = [];
// Widget HTML sanitization is needed only after a custom-widget action. Keep it
// out of the dashboard's static graph; otherwise its shared dependencies rejoin
// the post-hydration long-task wave. (The checkout catalog chunk is retired.)
const DEFERRED_CHECKOUT_CHUNKS = ['widget-sanitizer'];
// Enrichment SERVICE tail deferred off the eager boot graph (#4486 — service-graph
// split, Phase A). Each runs only AFTER first paint — correlation-engine.run() is
// post-loadAllData fire-and-forget; story-renderer fires on story-modal open — so its
// bytes belong in a lazy chunk, NOT eager main. A re-added static import (App.ts for
// correlation-engine; country-intel/StoryModal for story-renderer) would re-eagerise
// it and fail this guard. correlation-engine gets its name from a manualChunks naming
// rule (dir-index would otherwise emit an ambiguous `index-*.js`); story-renderer
// (single file) names itself.
const DEFERRED_SERVICE_CHUNKS = [
  'correlation-engine',
  'story-renderer',
  'rss',
  'trending-keywords',
  'daily-market-brief',
  'signal-aggregator',
  'military-vessels',
  'cross-module-integration',
];
const DEFERRED_RPC_CLIENT_CHUNKS = [
  'rpc-client-aviation-v1',
  'rpc-client-climate-v1',
  'rpc-client-conflict-v1',
  'rpc-client-cyber-v1',
  'rpc-client-displacement-v1',
  'rpc-client-economic-v1',
  'rpc-client-forecast-v1',
  'rpc-client-health-v1',
  'rpc-client-infrastructure-v1',
  'rpc-client-intelligence-v1',
  'rpc-client-market-v1',
  'rpc-client-maritime-v1',
  'rpc-client-military-v1',
  'rpc-client-natural-v1',
  'rpc-client-news-v1',
  'rpc-client-orbital-v1',
  'rpc-client-prediction-v1',
  'rpc-client-radiation-v1',
  'rpc-client-research-v1',
  'rpc-client-sanctions-v1',
  'rpc-client-scenario-v1',
  'rpc-client-seismology-v1',
  'rpc-client-supply-chain-v1',
  'rpc-client-thermal-v1',
  'rpc-client-trade-v1',
  'rpc-client-unrest-v1',
  'rpc-client-wildfire-v1',
];
const GENERATED_RPC_ENDPOINT_MARKERS = [
  '/api/market/v1/list-market-quotes',
  '/api/economic/v1/get-economic-stress',
  '/api/intelligence/v1/get-country-facts',
  '/api/news/v1/summarize-article',
  '/api/research/v1/list-arxiv-papers',
  '/api/conflict/v1/list-acled-events',
];

function escapeRegExp(value) {
  return value.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
}

function loadDashboardBuild() {
  const html = readFileSync(dashboardHtml, 'utf-8');
  const assetsDir = resolve(distDir, 'assets');
  const assets = existsSync(assetsDir) ? readdirSync(assetsDir) : [];
  const mainFile = assets.find((f) => /^main-[A-Za-z0-9_-]+\.js$/.test(f));
  const mainJs = mainFile ? readFileSync(resolve(assetsDir, mainFile), 'utf-8') : '';
  const modulepreloadHrefs = [...html.matchAll(/<link\b[^>]*>/g)]
    .map((match) => match[0])
    .filter((tag) => /\brel=["']modulepreload["']/.test(tag))
    .map((tag) => tag.match(/\bhref=["']([^"']+)["']/)?.[1])
    .filter(Boolean);
  return { html, assets, mainFile, mainJs, modulepreloadHrefs };
}

function hasModulepreloadForChunk(modulepreloadHrefs, chunk) {
  const escaped = escapeRegExp(chunk);
  const hrefRe = new RegExp(`(?:^|/)assets/${escaped}-[A-Za-z0-9_-]+\\.js$`);
  return modulepreloadHrefs.some((href) => hrefRe.test(href));
}

function getStaticChunkImports(assetsDir, chunkFile) {
  const js = readFileSync(resolve(assetsDir, chunkFile), 'utf-8');
  const imports = new Set();
  for (const match of js.matchAll(/\bfrom\s*"\.\/([^"]+\.js)"/g)) imports.add(match[1]);
  for (const match of js.matchAll(/\bimport\s*"\.\/([^"]+\.js)"/g)) imports.add(match[1]);
  return [...imports];
}

function collectStaticChunkGraph(entryFile) {
  const assetsDir = resolve(distDir, 'assets');
  const seen = new Set();
  const queue = [entryFile];
  while (queue.length > 0) {
    const chunkFile = queue.shift();
    if (!chunkFile || seen.has(chunkFile) || !existsSync(resolve(assetsDir, chunkFile))) continue;
    seen.add(chunkFile);
    for (const imported of getStaticChunkImports(assetsDir, chunkFile)) {
      if (!seen.has(imported)) queue.push(imported);
    }
  }
  return [...seen];
}

function registerDeferredChunkAssertions(chunks, options) {
  const { assets, mainFile, mainJs, modulepreloadHrefs } = loadDashboardBuild();

  for (const chunk of chunks) {
    const escaped = escapeRegExp(chunk);

    it(`${chunk}: built as its own isolated chunk`, () => {
      assert.ok(
        assets.some((f) => f.startsWith(`${chunk}-`) && f.endsWith('.js')),
        options.missingMessage(chunk),
      );
    });

    it(`${chunk}: absent from dashboard.html modulepreload`, () => {
      assert.ok(
        !hasModulepreloadForChunk(modulepreloadHrefs, chunk),
        options.preloadMessage(chunk),
      );
    });

    it(`${chunk}: not statically imported by the main entry chunk`, () => {
      assert.ok(mainFile, 'main-*.js entry chunk should exist in dist/assets');
      const staticImportRe = new RegExp(`(?:from|import)"\\./${escaped}-[A-Za-z0-9_-]+\\.js"`);
      assert.ok(
        !staticImportRe.test(mainJs),
        `${chunk} must not be statically imported by ${mainFile} (dynamic preload-manifest references are fine)`,
      );
    });
  }
}

function guardDashboardBuild() {
  guardBuiltOutput(dashboardHtml);
}

describe('eager chunk budget: lazy-only config data tables stay off the entry', { skip: shouldSkipDashboard() }, () => {
  guardDashboardBuild();
  const html = readFileSync(dashboardHtml, 'utf-8');
  const assetsDir = resolve(distDir, 'assets');
  const assets = existsSync(assetsDir) ? readdirSync(assetsDir) : [];
  const mainFile = assets.find((f) => /^main-[A-Za-z0-9_-]+\.js$/.test(f));
  const mainJs = mainFile ? readFileSync(resolve(assetsDir, mainFile), 'utf-8') : '';

  for (const chunk of DEFERRED_TABLE_CHUNKS) {
    it(`${chunk}: built as its own isolated chunk`, () => {
      assert.ok(
        assets.some((f) => f.startsWith(`${chunk}-`) && f.endsWith('.js')),
        `${chunk}-*.js chunk should exist (manualChunks rule present)`,
      );
    });

    it(`${chunk}: absent from dashboard.html modulepreload`, () => {
      assert.ok(
        !html.includes(chunk),
        `${chunk} must not be eagerly modulepreloaded in dashboard.html — a barrel value re-export or eager consumer re-eagerised it`,
      );
    });

    it(`${chunk}: not statically imported by the main entry chunk`, () => {
      assert.ok(mainFile, 'main-*.js entry chunk should exist in dist/assets');
      // A STATIC import is `from"./<chunk>-hash.js"` / `import"./<chunk>-hash.js"`.
      // The bare filename also appears in Vite's dynamic-import preload manifest
      // (`"assets/<chunk>-hash.js"` inside an array) — that's expected for a lazy
      // chunk and must NOT fail the guard, so match the static-import form only.
      const staticImportRe = new RegExp(`(?:from|import)"\\./${chunk}-[A-Za-z0-9_-]+\\.js"`);
      assert.ok(
        !staticImportRe.test(mainJs),
        `${chunk} must not be statically imported by ${mainFile} (dynamic preload-manifest references are fine)`,
      );
    });
  }
});

describe('eager chunk budget: generated RPC clients stay lazy', { skip: shouldSkipDashboard() }, () => {
  guardDashboardBuild();
  registerDeferredChunkAssertions(DEFERRED_RPC_CLIENT_CHUNKS, {
    missingMessage: (chunk) => `${chunk}-*.js chunk should exist — generated RPC constructors must load through the lazy runtime shim`,
    preloadMessage: (chunk) => `${chunk} must not be eagerly modulepreloaded — RPC constructors load on first RPC call`,
  });

  it('keeps generated RPC client chunks outside the main static dependency graph', () => {
    const { mainFile } = loadDashboardBuild();
    assert.ok(mainFile, 'main-*.js entry chunk should exist in dist/assets');
    const reachableRpcChunks = collectStaticChunkGraph(mainFile).filter((chunk) => /^rpc-client-.*\.js$/.test(chunk));
    assert.deepEqual(
      reachableRpcChunks,
      [],
      'generated RPC chunks must not be reachable through main static imports',
    );
  });

  it('does not eagerly preload or statically import any generated RPC client chunk', () => {
    const { mainFile, mainJs, modulepreloadHrefs } = loadDashboardBuild();
    assert.ok(mainFile, 'main-*.js entry chunk should exist in dist/assets');
    assert.ok(
      !modulepreloadHrefs.some((href) => /(?:^|\/)assets\/rpc-client-[A-Za-z0-9_-]+-[A-Za-z0-9_-]+\.js$/.test(href)),
      'no rpc-client-*.js chunk should be eagerly modulepreloaded by dashboard.html',
    );
    assert.ok(
      !/(?:from|import)"\.\/rpc-client-[A-Za-z0-9_-]+-[A-Za-z0-9_-]+\.js"/.test(mainJs),
      mainFile + ' must not statically import any rpc-client-*.js chunk',
    );
  });

  it('does not inline representative generated RPC method bodies into main', () => {
    const { mainFile, mainJs } = loadDashboardBuild();
    assert.ok(mainFile, 'main-*.js entry chunk should exist in dist/assets');
    for (const endpoint of GENERATED_RPC_ENDPOINT_MARKERS) {
      assert.ok(
        !mainJs.includes(endpoint),
        `${endpoint} generated RPC method body must stay out of ${mainFile}`,
      );
    }
  });
});

describe('country-qualified observations stay outside the dashboard App graph', { skip: shouldSkipDashboard() }, () => {
  guardDashboardBuild();
  it('loads qualified validation and military IO only for the country feature', () => {
    const { assets } = loadDashboardBuild();
    const appFile = assets.find(file => /^App-[A-Za-z0-9_-]+\.js$/.test(file));
    assert.ok(appFile, 'dashboard App chunk must exist');
    const graph = collectStaticChunkGraph(appFile);
    for (const name of ['country-signal-observations', 'country-signal-projection', 'country-qualified-military']) {
      const file = assets.find(asset => asset.startsWith(`${name}-`) && asset.endsWith('.js'));
      assert.ok(file, `${name} must remain an on-demand chunk`);
      assert.ok(!graph.includes(file), `${name} must not be statically reachable from App`);
    }
  });
});
