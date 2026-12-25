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

/** `npm run test:dom`: the tests that need a DOM (happy-dom) or Vite's `@` alias. `npm test` runs all others in Node. */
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
    // Both extensions on purpose: `tests/` holds `.test.mjs` and `.test.mts`, so an `.mts`-only glob would silently
    // never run a file named after the other convention, the never-reported-test failure this directory exists to prevent.
    include: ['tests/dom/**/*.test.{mts,mjs}'],
    // A margin for a loaded machine: the first test of a file pays for loading its modules.
    testTimeout: 15_000,
    // Every test file installs its own listeners on a shared `document`;
    // isolate so a leaked listener cannot reach across files.
    isolate: true,
    // Single mechanism for spy cleanup — test files must NOT also call
    // vi.restoreAllMocks() or the two can drift.
    restoreMocks: true,
  },
});
