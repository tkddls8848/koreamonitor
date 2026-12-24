import assert from 'node:assert/strict';
import { describe, it } from 'node:test';

import { createMinimalPanelHarness } from './helpers/minimal-panel-harness.mjs';

const PANEL_COUNT = 86;

function wrapGetItemCounter(storage: Storage) {
  const originalGetItem = storage.getItem.bind(storage);
  const counts = new Map<string, number>();
  storage.getItem = ((key: string) => {
    counts.set(key, (counts.get(key) ?? 0) + 1);
    return originalGetItem(key);
  }) as Storage['getItem'];

  return {
    count(key: string): number {
      return counts.get(key) ?? 0;
    },
  };
}

async function withHarness<T>(callback: (harness: Awaited<ReturnType<typeof createMinimalPanelHarness>>) => T | Promise<T>): Promise<T> {
  const harness = await createMinimalPanelHarness();
  try {
    return await callback(harness);
  } finally {
    harness.cleanup();
  }
}

function click(element: Element): void {
  element.dispatchEvent(new Event('click', { bubbles: true, cancelable: true }));
}

describe('Panel storage cache', () => {
  it('schedules no connection timer for an unmounted panel', async () => {
    // The mini DOM has no MutationObserver, so a queued connected callback arms
    // a 50ms fallback that re-arms until the panel mounts. Constructing a panel
    // that is never mounted must not queue one, or it keeps the process alive.
    await withHarness((harness) => {
      const timers = () => process.getActiveResourcesInfo().filter((kind) => kind === 'Timeout').length;
      const before = timers();
      harness.createPanel({ id: 'threat-timeline' });
      assert.equal(timers(), before);
    });
  });
});
