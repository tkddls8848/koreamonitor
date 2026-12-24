// Keeps the stored road camera list (road:cctv:v1) no older than a day while the personal server runs, without
// `npm run collect:personal --watch`. It runs the daily collector itself, scripts/seed-road-cctv.mjs, as a child
// process: three requests to the agencies (two ITS lists, one UTIC spreadsheet), which UTIC allows once a day.
//
// One attempt at a time. After a failure it waits 1 h, then 2 h, 4 h ... up to 12 h, so a rejected key or a down
// agency is not asked again every half hour. Nothing runs without at least one of the two keys.
import { spawn } from 'node:child_process';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const HOUR = 60 * 60_000;

export const ROAD_CAMERA_KEY = 'road:cctv:v1';
export const ROAD_CAMERA_MAX_AGE_MS = 24 * HOUR;
export const ROAD_CAMERA_CHECK_EVERY_MS = 30 * 60_000;
export const ROAD_CAMERA_FIRST_PAUSE_MS = HOUR;
export const ROAD_CAMERA_MAX_PAUSE_MS = 12 * HOUR;
/** Three requests of at most 45 s each, a lock and the store writes: far longer than a healthy run. */
export const ROAD_CAMERA_RUN_TIMEOUT_MS = 6 * 60_000;

export const roadCameraFailurePause = (failures) =>
  Math.min(ROAD_CAMERA_MAX_PAUSE_MS, ROAD_CAMERA_FIRST_PAUSE_MS * 2 ** Math.max(0, failures - 1));

const hasKey = (env, name) => String(env[name] ?? '').trim() !== '';

async function readStoredFetchedAt() {
  const { readCanonicalValue } = await import('./_seed-utils.mjs');
  const stored = await readCanonicalValue(ROAD_CAMERA_KEY);
  return typeof stored?.fetchedAt === 'number' ? stored.fetchedAt : 0;
}

export function startRoadCameraRefresher({
  env = process.env,
  spawnImpl = spawn,
  // Resolves to when the stored list was collected (epoch ms, 0 when never); rejects when the store cannot be read.
  readFetchedAt = readStoredFetchedAt,
  now = Date.now,
  log = console,
  schedule = true,
  checkEveryMs = ROAD_CAMERA_CHECK_EVERY_MS,
  firstCheckDelayMs = 60_000,
  runTimeoutMs = ROAD_CAMERA_RUN_TIMEOUT_MS,
} = {}) {
  const childEnv = { ...env };
  delete childEnv.LOCAL_API_TOKEN; // authenticates ingress -> API only
  let child = null;
  let running = null;
  let failures = 0;
  let pausedUntil = 0;
  let closed = false;
  const timers = [];

  function runCollector() {
    return new Promise((resolve) => {
      let settled = false;
      const done = (ok, why) => {
        if (settled) return;
        settled = true;
        clearTimeout(killTimer);
        child = null;
        resolve({ ok, why });
      };
      let killTimer;
      try {
        child = spawnImpl(process.execPath, [path.join(ROOT, 'scripts', 'seed-road-cctv.mjs')], { env: childEnv, stdio: ['ignore', 'inherit', 'inherit'] });
      } catch {
        done(false, 'spawn failed');
        return;
      }
      killTimer = setTimeout(() => { child?.kill('SIGKILL'); done(false, 'timed out'); }, runTimeoutMs);
      killTimer.unref?.();
      child.once('error', () => done(false, 'spawn failed'));
      child.once('exit', (code, signal) => done(code === 0, code === 0 ? '' : `exit ${code ?? signal}`));
    });
  }

  /** One look at the list's age; starts the collector when it is due. Resolves to what happened. */
  async function check() {
    if (closed) return 'closed';
    if (running) return 'running';
    if (!hasKey(env, 'ITS_API_KEY') && !hasKey(env, 'UTIC_API_KEY')) return 'no keys';
    if (now() < pausedUntil) return 'paused';
    let fetchedAt;
    try {
      fetchedAt = await readFetchedAt();
    } catch {
      return 'store unreadable';
    }
    if (closed || running) return running ? 'running' : 'closed';
    if (fetchedAt > 0 && now() - fetchedAt <= ROAD_CAMERA_MAX_AGE_MS) return 'fresh';
    log.log('도로 CCTV 목록이 24시간이 지나 새로 받습니다.');
    running = runCollector();
    const { ok, why } = await running;
    running = null;
    if (ok) {
      failures = 0;
      return 'refreshed';
    }
    failures += 1;
    pausedUntil = now() + roadCameraFailurePause(failures);
    log.warn(`도로 CCTV 목록 갱신에 실패했습니다(${why}). ${roadCameraFailurePause(failures) / HOUR}시간 뒤에 다시 시도합니다.`);
    return 'failed';
  }

  if (schedule) {
    const first = setTimeout(() => { void check(); }, firstCheckDelayMs);
    const every = setInterval(() => { void check(); }, checkEveryMs);
    first.unref?.();
    every.unref?.();
    timers.push(first, every);
  }

  return {
    check,
    async close() {
      closed = true;
      for (const timer of timers) { clearTimeout(timer); clearInterval(timer); }
      const active = child;
      if (!active) return;
      const exited = new Promise((resolve) => active.once('exit', resolve));
      active.kill('SIGTERM');
      const forced = setTimeout(() => active.kill('SIGKILL'), 3_000);
      forced.unref?.();
      await exited;
      clearTimeout(forced);
    },
  };
}
