import assert from 'node:assert/strict';
import test from 'node:test';

import {
  ROAD_CAMERA_MAX_AGE_MS,
  roadCameraFailurePause,
  startRoadCameraRefresher,
} from '../server/sources/camera-refresh.ts';

const HOUR = 3_600_000;

interface Run { signal: AbortSignal; done: () => void; fail: () => void }

function harness({ fetchedAt = 0, env = { ITS_API_KEY: 'its-key-0123456789', UTIC_API_KEY: 'utic-key-0123456789' } as Record<string, string>, readFails = false } = {}) {
  const runs: Run[] = [];
  const clock = { now: 1_800_000_000_000 };
  const logs = { log: [] as unknown[], warn: [] as unknown[] };
  const state = { fetchedAt };
  const refresher = startRoadCameraRefresher({
    env, schedule: false, now: () => clock.now,
    run: (signal) => new Promise<void>((resolve, reject) => {
      runs.push({ signal, done: resolve, fail: () => reject(new Error('no camera list could be collected')) });
    }),
    readFetchedAt: () => { if (readFails) throw new Error('store down'); return state.fetchedAt; },
    log: { log: (m: unknown) => logs.log.push(m), warn: (m: unknown) => logs.warn.push(m) },
  });
  return { refresher, runs, clock, logs, state };
}

test('a list older than a day is refreshed, once', async () => {
  const { refresher, runs, clock, state } = harness({ fetchedAt: 1_800_000_000_000 - 25 * HOUR });
  const first = refresher.check();
  assert.equal(runs.length, 1);
  // A second look while the collection runs starts nothing.
  assert.equal(await refresher.check(), 'running');
  assert.equal(runs.length, 1);
  runs[0]!.done();
  assert.equal(await first, 'refreshed');
  state.fetchedAt = clock.now;
  assert.equal(await refresher.check(), 'fresh');
  assert.equal(runs.length, 1);
});

test('a list under a day old is left alone, and the age limit is 24 hours', async () => {
  assert.equal(ROAD_CAMERA_MAX_AGE_MS, 24 * HOUR);
  const { refresher, runs } = harness({ fetchedAt: 1_800_000_000_000 - 23 * HOUR });
  assert.equal(await refresher.check(), 'fresh');
  assert.equal(runs.length, 0);
});

test('a list that was never collected is collected', async () => {
  const { refresher, runs } = harness({ fetchedAt: 0 });
  const result = refresher.check();
  assert.equal(runs.length, 1);
  runs[0]!.done();
  assert.equal(await result, 'refreshed');
});

test('nothing is asked without a key, and an unreadable store starts nothing', async () => {
  const noKeys = harness({ env: { ITS_API_KEY: '  ' } });
  assert.equal(await noKeys.refresher.check(), 'no keys');
  assert.equal(noKeys.runs.length, 0);
  const downStore = harness({ readFails: true });
  assert.equal(await downStore.refresher.check(), 'store unreadable');
  assert.equal(downStore.runs.length, 0);
  const oneKey = harness({ env: { UTIC_API_KEY: 'u-0123456789' } });
  const pending = oneKey.refresher.check();
  assert.equal(oneKey.runs.length, 1);
  oneKey.runs[0]!.done();
  await pending;
});

test('after a failure it pauses 1 h, then 2 h, then 4 h, and never more than 12 h', async () => {
  assert.deepEqual([1, 2, 3, 4, 5, 9].map(roadCameraFailurePause), [1, 2, 4, 8, 12, 12].map((h) => h * HOUR));
  const { refresher, runs, clock, logs } = harness();
  for (const [index, pause] of [1, 2, 4].entries()) {
    const attempt = refresher.check();
    assert.equal(runs.length, index + 1);
    runs[index]!.fail();
    assert.equal(await attempt, 'failed');
    assert.equal(await refresher.check(), 'paused');
    clock.now += pause * HOUR - 1;
    assert.equal(await refresher.check(), 'paused');
    clock.now += 1;
  }
  assert.equal(logs.warn.length, 3);
  assert.ok(!logs.warn.join('\n').includes('its-key'), 'no key in the log');
});

test('a success clears the failure count', async () => {
  const { refresher, runs, clock } = harness();
  let attempt = refresher.check();
  runs[0]!.fail();
  await attempt;
  clock.now += HOUR;
  attempt = refresher.check();
  runs[1]!.done();
  assert.equal(await attempt, 'refreshed');
  clock.now += 25 * HOUR;
  attempt = refresher.check();
  runs[2]!.fail();
  await attempt;
  clock.now += HOUR - 1;
  assert.equal(await refresher.check(), 'paused');
  clock.now += 1;
  attempt = refresher.check();
  assert.equal(runs.length, 4, 'the pause started again at one hour, not two');
  runs[3]!.done();
  await attempt;
});

test('a collection that throws at once is a failure, and close abandons a running one', async () => {
  const refresher = startRoadCameraRefresher({
    env: { ITS_API_KEY: 'k-0123456789' }, schedule: false, readFetchedAt: () => 0,
    run: () => { throw new Error('EPERM'); }, log: { log() {}, warn() {} },
  });
  assert.equal(await refresher.check(), 'failed');
  assert.equal(await refresher.check(), 'paused');

  const { refresher: live, runs } = harness();
  const attempt = live.check();
  await live.close();
  assert.equal(runs[0]!.signal.aborted, true);
  assert.equal(await attempt, 'failed');
  assert.equal(await live.check(), 'closed');
});

test('a run that takes too long is abandoned', async () => {
  let signal: AbortSignal | undefined;
  const refresher = startRoadCameraRefresher({
    env: { ITS_API_KEY: 'k-0123456789' }, schedule: false, readFetchedAt: () => 0, runTimeoutMs: 10,
    run: (given) => { signal = given; return new Promise(() => {}); }, log: { log() {}, warn() {} },
  });
  const alive = setTimeout(() => {}, 1_000);
  assert.equal(await refresher.check(), 'failed');
  assert.equal(signal?.aborted, true);
  clearTimeout(alive);
});
