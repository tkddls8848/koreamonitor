---
name: add-data-source
description: Add an outside data source to the app - terms and limits, fetch code in server/sources, caching and pacing, keys, screen wording, tests. Use when integrating a new API or dataset.
metadata:
  internal: true
---

# Add a data source

1. Read the provider's terms and call limits first. Record them in [docs/source-terms.md](../../../docs/source-terms.md) and show the credit on the screen when required. Do not use sources that need circumventing blocks.
2. Fetch in `server/sources/`, only when the screen asks, through `cached()`. Set the interval, timeout and `User-Agent`. Keep a last good copy and stop for a while after a quota answer.
3. Keys: read through `server/env.ts`, add the name to `.env.example`, never log keys or URLs that carry them.
4. Return failed, key missing and empty as different states, and give the screen a sentence for each.
5. Incidents go into the model in `shared/korea-incidents.ts`. A new screen element replaces something or waits for the owner.
6. Add the key to the table in [docs/SELF_HOSTING.md](../../../docs/SELF_HOSTING.md) and the source to [docs/screen.md](../../../docs/screen.md).
7. Tests use fake responses only. Never call the real service from a test or a test server.
