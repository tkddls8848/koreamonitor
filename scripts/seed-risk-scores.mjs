#!/usr/bin/env node
// Country risk scores (CII) are built by the RPC handler on request and cached
// for ten minutes. In the hosted product a relay warm-ping asked for them every
// eight minutes; the personal setup has no relay, so with the dashboard closed
// nobody asked, the stale copy expired after an hour and /api/health.riskScores
// read EMPTY. This collector is that warm-ping, aimed at the local server.
import { pathToFileURL } from 'node:url';

export const RISK_SCORES_PATH = '/api/intelligence/v1/get-risk-scores';
export const MIN_SCORED_COUNTRIES = 30;

export async function warmRiskScores({ fetchFn = globalThis.fetch, port = Number(process.env.WM_PERSONAL_PORT || 3000), log = console } = {}) {
  const response = await fetchFn(`http://127.0.0.1:${port}${RISK_SCORES_PATH}`, {
    headers: { Accept: 'application/json', 'User-Agent': 'personal-data-client/1.0' },
    signal: AbortSignal.timeout(90_000),
  });
  if (!response.ok) throw new Error(`Risk scores returned HTTP ${response.status}`);
  const body = await response.json();
  const count = Array.isArray(body?.ciiScores) ? body.ciiScores.length : 0;
  // `degraded` or `stale` means the build was rejected and static baselines or an old copy were served.
  if (body?.degraded === true || body?.stale === true || count < MIN_SCORED_COUNTRIES) {
    throw new Error(`Risk scores not rebuilt: ${count} countries, degraded=${body?.degraded}, stale=${body?.stale}`);
  }
  log.log(`risk-scores: ${count} countries scored`);
  return count;
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  warmRiskScores().then(() => { console.log('=== Done ==='); }).catch((error) => {
    console.error(error.message);
    process.exitCode = 1;
  });
}
