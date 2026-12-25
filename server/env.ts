/**
 * The one place that reads `.env.local`, and only for the settings named here. A value already in the environment
 * wins, also an empty one, so `ITS_API_KEY= npm run start:personal` runs without that key. A test run never loads
 * the file.
 */
import { existsSync, readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';

export const SETTINGS = [
  'WM_PERSONAL_HOST', 'WM_PERSONAL_PORT', 'WM_PERSONAL_ALLOWED_HOSTS',
  'ITS_API_KEY', 'UTIC_API_KEY', 'DATA_GO_KR_SERVICE_KEY', 'SAFETYDATA_API_KEY', 'KOSIS_API_KEY',
] as const;

/** The repository folder, which `.env.local`, `dist/` and `.personal/` are found in. */
export const ROOT = fileURLToPath(new URL('..', import.meta.url));

/** Set by the test runners; `node --experimental-test-isolation=none` sets none of them. */
const TEST_MARKERS = ['NODE_TEST_CONTEXT', 'VITEST', 'VITEST_WORKER_ID', 'JEST_WORKER_ID', 'PLAYWRIGHT_TEST_BASE_URL', 'PW_TEST_SOURCE_LOCATION'];

export const isTestRuntime = (env: NodeJS.ProcessEnv = process.env): boolean =>
  env.NODE_ENV === 'test' || TEST_MARKERS.some((name) => Boolean(env[name]));

export function loadEnv(file = fileURLToPath(new URL('../.env.local', import.meta.url)), env: NodeJS.ProcessEnv = process.env): void {
  if (isTestRuntime(env) || !existsSync(file)) return;
  for (const line of readFileSync(file, 'utf8').split('\n')) {
    const at = line.indexOf('=');
    if (at === -1 || line.trim().startsWith('#')) continue;
    const name = line.slice(0, at).trim();
    if (!(SETTINGS as readonly string[]).includes(name) || env[name] !== undefined) continue;
    let value = line.slice(at + 1).trim();
    if ((value.startsWith('"') && value.endsWith('"')) || (value.startsWith("'") && value.endsWith("'"))) value = value.slice(1, -1);
    env[name] = value;
  }
}
