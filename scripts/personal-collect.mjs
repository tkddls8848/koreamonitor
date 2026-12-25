// Runs a collector against the personal store: `npm run collect:personal` for the road camera list,
// `-- --watch 15` to repeat every 15 minutes, or name one (`-- region-stats`).
import { spawn } from 'node:child_process';
import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { SOURCE_SKIPPED_EXIT_CODE } from './_seed-utils.mjs';

const SCRIPTS = path.dirname(fileURLToPath(import.meta.url));
const STATE_FILE = path.resolve(SCRIPTS, '..', '.personal', 'collect-state.json');
const MIN = 60_000;
// Minutes a successful run stays good for, so a pass skips a list that is still fresh.
// Two agency lists and one spreadsheet of camera positions; UTIC blocks addresses that ask often.
export const STANDALONE_INTERVAL_MIN = { 'road-cctv': 1440 };

// A first fill of region-stats is about 40 downloads, 5 s apart; it is run by name only.
export const PERSONAL_COLLECTOR_TIMEOUT_MIN = Object.freeze({ 'region-stats': 15 });

export function collectorTimeoutMs(name) {
  return (PERSONAL_COLLECTOR_TIMEOUT_MIN[name] ?? 6) * MIN;
}

export const DEFAULT_COLLECTORS = ['road-cctv'];

export function collectorScript(name) {
  if (!/^[a-z0-9-]+$/.test(name)) throw new Error(`Invalid collector name: ${name}`);
  const file = path.join(SCRIPTS, `seed-${name}.mjs`);
  if (!existsSync(file)) throw new Error(`Unknown collector: ${name} (no scripts/seed-${name}.mjs)`);
  return file;
}

// The collectors of `names` that are due at `now`, given the last successful
// run times in `state` ({ name: epochMs }).
export function dueCollectors(names, state, now = Date.now()) {
  return names.filter((name) => {
    const every = STANDALONE_INTERVAL_MIN[name];
    const last = state[name];
    return !every || !Number.isFinite(last) || now - last >= every * MIN;
  });
}

function readState() {
  try { return JSON.parse(readFileSync(STATE_FILE, 'utf8')); } catch { return {}; }
}

function writeState(state) {
  try {
    mkdirSync(path.dirname(STATE_FILE), { recursive: true });
    writeFileSync(STATE_FILE, JSON.stringify(state, null, 1));
  } catch (error) {
    console.warn(`수집 기록을 저장하지 못했습니다: ${error.message}`);
  }
}

function runOne(name, timeoutMs) {
  return new Promise((resolve) => {
    const started = Date.now();
    const child = spawn(process.execPath, [collectorScript(name)], { stdio: ['ignore', 'pipe', 'pipe'], env: process.env });
    let tail = '';
    const keep = (chunk) => { tail = (tail + chunk).slice(-2000); };
    child.stdout.on('data', keep);
    child.stderr.on('data', keep);
    const timer = setTimeout(() => child.kill(), timeoutMs);
    child.on('close', (code) => {
      clearTimeout(timer);
      resolve({ name, ok: code === 0, code, seconds: Math.round((Date.now() - started) / 1000), tail });
    });
  });
}

export async function collectOnce(names, { log = console.log, force = false } = {}) {
  const state = readState();
  const due = force ? names : dueCollectors(names, state);
  if (due.length < names.length) log(`아직 신선한 수집기 ${names.length - due.length}개는 건너뜁니다.`);
  const results = [];
  for (const name of due) {
    const result = await runOne(name, collectorTimeoutMs(name));
    results.push(result);
    if (result.code === SOURCE_SKIPPED_EXIT_CODE) {
      result.ok = true;
      result.skipped = true;
      const reason = result.tail.split(/\r?\n/).findLast((line) => line.startsWith('NO SOURCE: '));
      log(`SKIP ${name} (${reason?.slice('NO SOURCE: '.length) || 'no source data'})`);
      continue;
    }
    log(`${result.ok ? ' OK ' : 'FAIL'} ${name} (${result.seconds}s)`);
    if (result.ok) {
      writeState({ ...readState(), [name]: Date.now() });
    } else {
      const reason = result.tail.trim().split('\n').filter(Boolean).slice(-2).join(' | ');
      log(`      ${reason.slice(0, 300) || `exit ${result.code}`}`);
    }
  }
  const failed = results.filter((r) => !r.ok).length;
  const skipped = results.filter((r) => r.skipped).length;
  log(`완료: 성공 ${results.length - failed - skipped}개, 실패 ${failed}개${skipped ? `, 건너뜀 ${skipped}개` : ''}`);
  return results;
}

async function watchCollectors(names, every, force) {
  for (;;) {
    await collectOnce(names, { force });
    await new Promise((resolve) => setTimeout(resolve, every * MIN));
  }
}

async function main(argv) {
  let watchMinutes = 0;
  const names = [];
  for (let i = 0; i < argv.length; i += 1) {
    if (argv[i] === '--watch') watchMinutes = Math.max(1, Number(argv[++i]) || 15);
    else names.push(argv[i]);
  }
  const selected = names.length ? names : DEFAULT_COLLECTORS;
  selected.forEach(collectorScript); // reject a typo before the first run
  // Naming collectors explicitly runs them even when they are still fresh.
  const force = names.length > 0;
  if (!watchMinutes) return collectOnce(selected, { force });
  return watchCollectors(selected, watchMinutes, force);
}

if (process.argv[1] && pathToFileURL(path.resolve(process.argv[1])).href === import.meta.url) {
  main(process.argv.slice(2)).catch((error) => { console.error(error.message); process.exitCode = 1; });
}
