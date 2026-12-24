import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { existsSync, readFileSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { transformSync } from 'esbuild';

// ── The tile source carries the fields this table names ─────────────

describe('Protomaps field names', () => {
  // The Chinese rows are only correct while the default basemap spells the
  // fields this way. @protomaps/basemaps ships that list, so the assertion
  // reads the source of truth rather than a copy of it: if upstream renames or
  // drops a script variant, this reds instead of the labels silently going
  // English.
  it('declares zh-Hant and zh-Hans as separate languages', async () => {
    const { language_script_pairs } = await import('@protomaps/basemaps');
    const langs = new Set(language_script_pairs.map((p: { lang: string }) => p.lang));

    assert.ok(langs.has('zh-Hant'), 'Protomaps no longer declares zh-Hant');
    assert.ok(langs.has('zh-Hans'), 'Protomaps no longer declares zh-Hans');
    assert.ok(!langs.has('zh'), 'Protomaps now declares a plain zh — the second hop can be reconsidered');
  });
});

// ── RTL text: built into MapLibre 6, no plugin ─────────────────────
//
// MapLibre 6 shapes Arabic and reorders bidirectional text itself (bidi-js is
// bundled into its worker) and deprecates `setRTLTextPlugin`. Keeping the call
// after the #8209 upgrade did worse than nothing: MapLibre 6's worker loads a
// non-`.mjs` plugin URL with `globalThis.eval`, which the dashboard CSP has no
// `'unsafe-eval'` for, so every RTL-bearing tile rejected with `call to eval()
// blocked by CSP` (WORLDMONITOR-12T: 354 Firefox events in the first six hours
// after deploy; Chromium's `unsafe-eval … Content Security Policy` wording was
// silently dropped by `ignoreErrors`) and the self-hosted plugin replaced the
// built-in shaping with nothing at all.

describe('RTL text plugin', () => {
  const __dirname = dirname(fileURLToPath(import.meta.url));

  it('the self-hosted plugin file is gone from public/', () => {
    assert.ok(!existsSync(resolve(__dirname, '..', 'public', 'mapbox-gl-rtl-text.min.js')),
      'public/mapbox-gl-rtl-text.min.js is dead weight once nothing registers it');
  });
});
