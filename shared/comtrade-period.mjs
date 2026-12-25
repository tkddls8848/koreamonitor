// Shared UN Comtrade annual-period helpers. Single source of truth imported by:
//   - scripts/seed-trade-flows.mjs                              (strategic commodity flows)
//   - scripts/seed-comtrade-bilateral-hs4.mjs                   (bulk per-country seeder)
//   - server/koreamonitor/supply-chain/v1/_bilateral-hs4-lazy.ts (on-demand fallback)
//
// Before PR #5641's review these three carried three byte-identical copies of
// recentPeriod(). The copies mattered: seed-trade-flows.mjs already had a
// year-boundary fallback the other two silently lacked, so a fix landing in
// one did not reach the others.
//
// Runtime constraint: Web-Platform APIs only.

/**
 * Newest annual period that is reliably final across reporters.
 *
 * Comtrade annual data lags, and it lags unevenly: the fastest reporters are a
 * full year ahead of the slowest. `lag = 2` is the repo-wide default because
 * (y-2) is old enough that the major reporters have all filed.
 */
export function recentPeriod(now = new Date(), lag = 2) {
  return String(now.getUTCFullYear() - lag);
}

/**
 * Sequential fallback periods, freshest first, for endpoints that accept only
 * ONE period per request.
 *
 * Needed because (y-2) rolls forward the instant the UTC year turns, to a year
 * the slower reporters have not filed yet; without a fallback a seed goes empty
 * every January until they catch up.
 */
export function candidatePeriods(now = new Date()) {
  return [recentPeriod(now, 2), recentPeriod(now, 3)];
}

/**
 * Comma-joined multi-year window for endpoints that accept a period LIST.
 *
 * It starts at y-1, not recentPeriod's y-2: by mid-year most major reporters
 * have filed the previous year (99 reporters had 2025 HS 2709 imports in
 * October 2026), and consumers keep each reporter's newest filed year, so a
 * late filer still resolves to an older year in the same request.
 *
 * Costs the same single request as one period but still lands a row for a
 * reporter that files late — the failure mode documented in
 * scripts/seed-recovery-import-hhi.mjs (UAE, Oman, Bahrain publish 1-2y behind
 * the G7). Consumers must resolve one row per (product, partner) afterwards,
 * newest year first, or a multi-year response silently mixes years.
 *
 * ONLY the authenticated `data/v1/get` route accepts a list. The public
 * `public/v1/preview` route returns HTTP 400 for a comma-separated period —
 * verified by live probe 2026-07-26: `period=2024` -> 200 (31 rows),
 * `period=2024,2023` -> 400. Use recentPeriod()/candidatePeriods() there.
 */
export function periodWindow(now = new Date(), { from = 1, to = 5 } = {}) {
  const years = [];
  for (let lag = from; lag <= to; lag++) years.push(recentPeriod(now, lag));
  return years.join(',');
}
