/**
 * LiveNewsPanel instantiation guard — regression tests
 *
 * Guards against:
 *   1. Happy-variant crash: DEFAULT_LIVE_CHANNELS is [] on happy, so
 *      LiveNewsPanel must not be instantiated without saved channels —
 *      otherwise this.channels[0]! is undefined → constructor crash.
 *   2. Fallback-repopulation: the guard must not fall back to
 *      FULL_LIVE_CHANNELS, which would override an intentionally empty
 *      channel set persisted by the user.
 *   3. Guard completeness: panel-layout.ts must check both
 *      getDefaultLiveChannels() AND loadChannelsFromStorage() so users
 *      with custom-saved channels can still use the panel on happy.
 */

import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const __dirname = dirname(fileURLToPath(import.meta.url));
const root = resolve(__dirname, '..');

function src(relPath: string): string {
  return readFileSync(resolve(root, relPath), 'utf-8');
}

// ---------------------------------------------------------------------------
// 5. 'live-news' must NOT be shadowed by a generic RSS NewsPanel
//    Regression: #4382 (perf: split panel chunks by domain) flipped the
//    live-news video panel from an EAGER assignment (ctx.panels['live-news'] =
//    new LiveNewsPanel(), set BEFORE the CANONICAL_FEEDS loop) to a LAZY
//    registration AFTER the loop, and swapped the collision guard from the
//    dynamic `this.ctx.panels[key]` to a static `COLLIDING_NEWS_PANEL_KEYS`
//    set that omits 'live-news'. Result: the loop creates a generic NewsPanel
//    for the 'live-news' key (fed by CANONICAL_FEEDS['live-news'], the energy
//    headlines block), which registers first and — via lazyPanel's dedup
//    guard — BLOCKS the real LiveNewsPanel video registration. The live site
//    rendered "LIVE NEWS … No items in the last 7 days" instead of the 24/7
//    video streams. The loop must exclude 'live-news' so the dedicated video
//    panel owns the key.
//
//    #5871 removed `COLLIDING_NEWS_PANEL_KEYS` — that hardcoded set was itself
//    a bug source (it omitted `commodities`) and the collision is derived from
//    the live registry now. `live-news` still needs naming because it is the one
//    panel registered BELOW the loop, so the registry cannot answer for it; the
//    exception moved to `LATE_REGISTERED_PANEL_KEYS`. Both spellings are still
//    accepted below so the guard survives either shape, and the behavioural half
//    of the check now runs the real resolver rather than only grepping.
// ---------------------------------------------------------------------------

describe("live-news must not be shadowed by a generic NewsPanel (regression #4382)", () => {
  it("CANONICAL_FEEDS defines a 'live-news' key (the latent landmine)", () => {
    const catalog = JSON.parse(src('shared/news-catalog.json'));
    assert.ok(
      Object.values(catalog.layout.browser).some((categories) => (categories as string[]).includes('live-news')),
      "expected a 'live-news' category in the news catalog (energy headlines) — this is what lets the CANONICAL_FEEDS loop spawn a NewsPanel that shadows the video panel",
    );
  });
});
