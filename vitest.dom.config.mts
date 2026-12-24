import { fileURLToPath } from 'node:url';
import { defineConfig } from 'vitest/config';

function optionalPositiveInteger(name: string): number | undefined {
  const raw = process.env[name];
  if (raw === undefined || raw === '') return undefined;
  const value = Number(raw);
  if (!/^[1-9]\d*$/.test(raw) || !Number.isSafeInteger(value)) {
    throw new Error(`${name} must be a positive integer`);
  }
  return value;
}

const prepushMaxWorkers = optionalPositiveInteger('VITEST_MAX_THREADS');

/**
 * DOM-behavioral test project (#5634).
 *
 * Deliberately SEPARATE from the `tsx --test` unit profile (`npm run
 * test:data`): these files need a DOM (the KoreaMonitor screen's camera player and view,
 * the shared live-video session and the safe-storage helper) or Vite's `@` alias (a few
 * server-handler suites import through it), and `test:data` already runs hundreds of
 * files in one tsx process.
 *
 * happy-dom over jsdom: 6 transitive packages instead of ~30, and it boots per
 * file fast enough that the extra CI job stays under a few seconds.
 */
export default defineConfig({
  resolve: {
    alias: {
      '@': fileURLToPath(new URL('./src', import.meta.url)),
    },
  },
  test: {
    environment: 'happy-dom',
    // Async console RPCs can outlive worker teardown. Keep logs on stdout/stderr.
    disableConsoleIntercept: true,
    // Local pre-push exports this cap so several worktrees cannot each fan out
    // to every core. CI leaves it unset and retains Vitest's full-width default.
    ...(prepushMaxWorkers === undefined ? {} : { maxWorkers: prepushMaxWorkers }),
    // Both extensions on purpose: `tests/` is 573 `.test.mjs` to 416
    // `.test.mts`, so an `.mts`-only glob would silently never run a file a
    // contributor named after the repo's more common convention — the exact
    // never-reported-test failure this directory exists to prevent.
    include: ['tests/dom/**/*.test.{mts,mjs}'],
    // #6984: vitest's 5000ms default is not a budget anyone chose. Several
    // DOM files pay a large module-graph transform to the first test
    // (`@/app/data-loader`, story-data, economic), and under load that lands
    // a few milliseconds over 5000 — a false red on a green tree that can
    // fail the pre-push hook. 15000ms is a load margin for the suite; it is
    // not a license for a test to sit on a real timer. Files that still take
    // ~5s should move the transform into the import phase (see #6677).
    testTimeout: 15_000,
    // Every test file installs its own listeners on a shared `document`;
    // isolate so a leaked listener cannot reach across files.
    isolate: true,
    // Single mechanism for spy cleanup — test files must NOT also call
    // vi.restoreAllMocks() or the two can drift.
    restoreMocks: true,
  },
});
