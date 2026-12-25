import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { describe, it } from 'node:test';

describe('installed dependency backports', () => {
  for (const [lockfile, name, version, resolved] of [
    ['package-lock.json', 'stream-json', '1.9.2-koreamonitor.2', 'file:vendor/stream-json'],
    ['package-lock.json', 'deepmerge', '4.3.1-koreamonitor.2', 'file:vendor/deepmerge'],
  ]) {
    it(`${lockfile} selects only the source backport for ${name}`, () => {
      const lock = JSON.parse(readFileSync(new URL(`../${lockfile}`, import.meta.url), 'utf8'));
      const copies = Object.entries(lock.packages).filter(([path]) => path.endsWith(`/${name}`));
      assert.equal(copies.length, 1);
      for (const [, entry] of copies) {
        assert.equal(entry.version, version);
        assert.equal(entry.resolved, resolved);
        assert.equal(entry.link, undefined);
      }
    });
  }

});

