import { test } from 'node:test';
import assert from 'node:assert/strict';
import {
  backoffDelayMs, readRegionalEnergyBackoffs, regionalEnergyBackoffKey, withRegionalEnergyBackoff,
} from '../scripts/_regional-energy-backoff.mjs';

const MIN = 60_000;
function store() {
  const values = new Map();
  return {
    values,
    command: async ([verb, key, value]) => {
      if (verb === 'SET') values.set(key, value);
      if (verb === 'DEL') values.delete(key);
      return verb === 'GET' ? values.get(key) ?? null : 'OK';
    },
  };
}

test('retry delay doubles from one collector pass up to four hours', () => {
  assert.deepEqual([1, 2, 3, 4, 5, 6, 40].map(n => backoffDelayMs(n) / MIN), [15, 30, 60, 120, 240, 240, 240]);
});

test('each failed run logs one line, stops in-run retries and pushes the next attempt back', async () => {
  const { command } = store();
  const lines = [];
  let nowMs = Date.parse('2026-12-08T10:00:00Z');
  const fetch = withRegionalEnergyBackoff('niso', async () => { throw new Error('niso provider HTTP 403'); }, { command, now: () => nowMs, log: line => lines.push(line) });

  await assert.rejects(fetch(), err => err.nonRetryable === true);
  nowMs += 15 * MIN;
  await assert.rejects(fetch());

  assert.deepEqual(lines, [
    '[regional-energy:niso] attempt 1 failed: niso provider HTTP 403; next try after 2026-12-08T10:15:00.000Z',
    '[regional-energy:niso] attempt 2 failed: niso provider HTTP 403; next try after 2026-12-08T10:45:00.000Z',
  ]);
  const waiting = await readRegionalEnergyBackoffs(['niso', 'pgcb'], { command, now: () => nowMs });
  assert.deepEqual([...waiting.keys()], ['niso']);
  assert.equal((await readRegionalEnergyBackoffs(['niso'], { command, now: () => nowMs + 31 * MIN })).size, 0);
});

test('the transport cause is part of the log line', async () => {
  const lines = [];
  const error = new TypeError('fetch failed', { cause: Object.assign(new Error('Connect Timeout Error'), { code: 'UND_ERR_CONNECT_TIMEOUT' }) });
  const fetch = withRegionalEnergyBackoff('coes', async () => { throw error; }, { command: store().command, log: line => lines.push(line) });
  await assert.rejects(fetch());
  assert.match(lines[0], /fetch failed \(UND_ERR_CONNECT_TIMEOUT\)/);
});

test('a run killed mid-fetch still backs off, and success clears the state', async () => {
  const { command, values } = store();
  let during;
  const fetch = withRegionalEnergyBackoff('doe', async () => { during = values.get(regionalEnergyBackoffKey('doe')); return 'data'; }, { command });
  assert.equal(await fetch(), 'data');
  assert.equal(JSON.parse(during).failures, 1);
  assert.equal(values.size, 0);
});

test('an unavailable store never blocks the fetch', async () => {
  const command = async () => { throw new Error('store down'); };
  assert.equal(await withRegionalEnergyBackoff('pgcb', async () => 'data', { command })(), 'data');
  assert.equal((await readRegionalEnergyBackoffs(['pgcb'], { command })).size, 0);
});
