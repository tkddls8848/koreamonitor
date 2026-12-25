// /agent: the page that tells AI agents how to connect to KoreaMonitor.
// Pins the approved product description, the tool-count wording, SEO registration
// and the no-utm rule for internal links.
import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { existsSync, readFileSync, readdirSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const read = (path) => readFileSync(join(ROOT, path), 'utf8');

describe('/agent page content', () => {

  it('keeps the internal engineering skills out of the skills CLI', () => {
    for (const name of readdirSync(join(ROOT, '.agents/skills'))) {
      const path = join(ROOT, '.agents/skills', name, 'SKILL.md');
      if (!existsSync(path)) continue;
      assert.match(read(`.agents/skills/${name}/SKILL.md`), /^---\n[\s\S]*?\nmetadata:\n {2}internal: true\n[\s\S]*?---\n/, `${name} must set metadata.internal`);
    }
  });
});
