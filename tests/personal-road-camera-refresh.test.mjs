import assert from 'node:assert/strict';
import { EventEmitter } from 'node:events';
import test from 'node:test';

import {
  ROAD_CAMERA_MAX_AGE_MS,
  roadCameraFailurePause,
  startRoadCameraRefresher,
} from '../scripts/personal-road-camera-refresh.mjs';

const HOUR = 3_600_000;

function harness({ fetchedAt = 0, env = { ITS_API_KEY: 'its-key-0123456789', UTIC_API_KEY: 'utic-key-0123456789', LOCAL_API_TOKEN: 'secret', PATH: 'x' }, readFails = false } = {}) {
  const spawned = [];
  const clock = { now: 1_800_000_000_000 };
  const logs = { log: [], warn: [] };
  const state = { fetchedAt };
  const spawnImpl = (command, args, options) => {
    const child = new EventEmitter();
    child.signals = [];
    child.kill = (signal = 'SIGTERM') => { child.signals.push(signal); setImmediate(() => child.emit('exit', null, signal)); return true; };
    spawned.push({ command, args, options, child });
    return child;
  };
  const refresher = startRoadCameraRefresher({
    env, spawnImpl, schedule: false, now: () => clock.now,
    readFetchedAt: async () => { if (readFails) throw new Error('store down'); return state.fetchedAt; },
    log: { log: (m) => logs.log.push(m), warn: (m) => logs.warn.push(m) },
  });
  return { refresher, spawned, clock, logs, state };
}

const settle = () => new Promise((resolve) => setImmediate(resolve));

test('a list older than a day is refreshed by the existing collector, once', async () => {
  const { refresher, spawned, clock, state } = harness({ fetchedAt: 1_800_000_000_000 - 25 * HOUR });
  const first = refresher.check();
  await settle();
  assert.equal(spawned.length, 1);
  assert.match(spawned[0].args[0], /scripts[\\/]seed-road-cctv\.mjs$/);
  assert.equal(spawned[0].command, process.execPath);
  assert.equal(spawned[0].options.env.LOCAL_API_TOKEN, undefined, 'the API transport token stays in the server');
  assert.equal(spawned[0].options.env.ITS_API_KEY, 'its-key-0123456789');
  // A second look while the collector runs starts nothing.
  assert.equal(await refresher.check(), 'running');
  assert.equal(spawned.length, 1);
  spawned[0].child.emit('exit', 0, null);
  assert.equal(await first, 'refreshed');
  state.fetchedAt = clock.now;
  assert.equal(await refresher.check(), 'fresh');
  assert.equal(spawned.length, 1);
});

test('a list under a day old is left alone, and the age limit is 24 hours', async () => {
  assert.equal(ROAD_CAMERA_MAX_AGE_MS, 24 * HOUR);
  const { refresher, spawned } = harness({ fetchedAt: 1_800_000_000_000 - 23 * HOUR });
  assert.equal(await refresher.check(), 'fresh');
  assert.equal(spawned.length, 0);
});

test('a list that was never collected is collected', async () => {
  const { refresher, spawned } = harness({ fetchedAt: 0 });
  const result = refresher.check();
  await settle();
  assert.equal(spawned.length, 1);
  spawned[0].child.emit('exit', 0, null);
  assert.equal(await result, 'refreshed');
});

test('nothing is asked without a key, and an unreadable store starts nothing', async () => {
  const noKeys = harness({ env: { PATH: 'x', ITS_API_KEY: '  ' } });
  assert.equal(await noKeys.refresher.check(), 'no keys');
  assert.equal(noKeys.spawned.length, 0);
  const downStore = harness({ readFails: true });
  assert.equal(await downStore.refresher.check(), 'store unreadable');
  assert.equal(downStore.spawned.length, 0);
  const oneKey = harness({ env: { UTIC_API_KEY: 'u-0123456789', PATH: 'x' } });
  const pending = oneKey.refresher.check();
  await settle();
  assert.equal(oneKey.spawned.length, 1);
  oneKey.spawned[0].child.emit('exit', 0, null);
  await pending;
});

test('after a failure it pauses 1 h, then 2 h, then 4 h, and never more than 12 h', async () => {
  assert.deepEqual([1, 2, 3, 4, 5, 9].map(roadCameraFailurePause), [1, 2, 4, 8, 12, 12].map((h) => h * HOUR));
  const { refresher, spawned, clock, logs } = harness();
  for (const [index, pause] of [1, 2, 4].entries()) {
    const attempt = refresher.check();
    await settle();
    assert.equal(spawned.length, index + 1);
    spawned[index].child.emit('exit', 1, null);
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
  const { refresher, spawned, clock } = harness();
  let attempt = refresher.check();
  await settle();
  spawned[0].child.emit('exit', 1, null);
  await attempt;
  clock.now += HOUR;
  attempt = refresher.check();
  await settle();
  spawned[1].child.emit('exit', 0, null);
  assert.equal(await attempt, 'refreshed');
  clock.now += 25 * HOUR;
  attempt = refresher.check();
  await settle();
  spawned[2].child.emit('exit', 1, null);
  await attempt;
  clock.now += HOUR - 1;
  assert.equal(await refresher.check(), 'paused');
  clock.now += 1;
  attempt = refresher.check();
  await settle();
  assert.equal(spawned.length, 4, 'the pause started again at one hour, not two');
  spawned[3].child.emit('exit', 0, null);
  await attempt;
});

test('a collector that cannot start is a failure, and close stops a running one', async () => {
  const clock = { now: 1_800_000_000_000 };
  const refresher = startRoadCameraRefresher({
    env: { ITS_API_KEY: 'k-0123456789' }, schedule: false, now: () => clock.now, readFetchedAt: async () => 0,
    spawnImpl: () => { throw new Error('EPERM'); }, log: { log() {}, warn() {} },
  });
  assert.equal(await refresher.check(), 'failed');
  assert.equal(await refresher.check(), 'paused');

  const { refresher: live, spawned } = harness();
  const attempt = live.check();
  await settle();
  await live.close();
  assert.deepEqual(spawned[0].child.signals, ['SIGTERM']);
  assert.equal(await attempt, 'failed');
  assert.equal(await live.check(), 'closed');
});
