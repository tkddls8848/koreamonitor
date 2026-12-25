import { Agent, fetch as undiciFetch } from 'undici';
import { isMainModule } from './lib/main-module.mjs';
import { loadEnvFile, readCanonicalValue, runSeed, sleep } from './_seed-utils.mjs';
import { fetchYahooJson } from './_yahoo-fetch.mjs';
import { loadCountryStockIndexes } from './_country-stock-index-registry.mjs';
import { MOEX_SOURCE, moexHistoryUrl } from './_country-stock-index-moex.mjs';
import { moexFetch } from './_moex-fetch.mjs';
import {
  LENS_ONLY_INDEXES, TSETMC_HISTORY_URL, moexReading, stockReading, tsetmcReading, yahooReading,
} from './_world-lens-stock-sources.mjs';
import { markActivated } from './_world-overview-io.mjs';
import { WORLD_LENS_STOCKS_KEY } from '../shared/world-lenses.ts';

export { stockReading };

/** Payload key holding our own daily closes for indexes whose Yahoo history is missing. Not a country code. */
export const LEDGER_FIELD = '_closes';
const LENS_HISTORY_DAYS = 75; // 30-day return plus the 30-day comparison baseline and non-trading slack
const PROVIDER_TIMEOUT_MS = 20_000;
// Only one of cdn.tsetmc.com's three addresses answers from here, and the other two
// hang until the OS gives up (~21 s). Moving on to the next address after 2 s instead
// of undici's default 250 ms lets the working one finish (about 4 s in total).
const TSETMC_TIMEOUT_MS = 60_000;
const tsetmcAgent = new Agent({ connect: { timeout: TSETMC_TIMEOUT_MS, autoSelectFamilyAttemptTimeout: 2_000 } });
const tsetmcFetch = (url, init) => undiciFetch(url, { ...init, dispatcher: tsetmcAgent });
const LENS_USER_AGENT = 'personal-data-client/1.0';

async function fetchProviderJson(url, headers, fetchImpl, timeoutMs = PROVIDER_TIMEOUT_MS) {
  const response = await fetchImpl(url, { headers: { Accept: 'application/json', ...headers }, signal: AbortSignal.timeout(timeoutMs) });
  if (!response.ok) throw new Error(`HTTP ${response.status}`);
  return response.json();
}

/** Benchmarks the lens covers: the public country enum (Yahoo and MOEX) plus lens-only providers. */
export function loadLensStockIndexes() {
  return [...loadCountryStockIndexes(), ...LENS_ONLY_INDEXES];
}

export async function fetchWorldLensStocks(now = Date.now(), fetchJson = fetchYahooJson, previous = {}, providers = {}) {
  const { delayMs = 150, moexJson = url => fetchProviderJson(url, { 'User-Agent': LENS_USER_AGENT }, moexFetch),
    tsetmcJson = url => fetchProviderJson(url, { 'User-Agent': LENS_USER_AGENT }, tsetmcFetch, TSETMC_TIMEOUT_MS) } = providers;
  const readings = {};
  const ledger = {};
  const priorLedger = previous?.[LEDGER_FIELD] ?? {};
  for (const index of loadLensStockIndexes()) {
    try {
      if (index.source === MOEX_SOURCE) {
        const reading = moexReading(await moexJson(moexHistoryUrl(index.symbol, new Date(now), LENS_HISTORY_DAYS)), index, now);
        if (reading) readings[index.code] = reading;
      } else if (index.source === 'tsetmc') {
        const reading = tsetmcReading(await tsetmcJson(TSETMC_HISTORY_URL), index, now);
        if (reading) readings[index.code] = reading;
      } else {
        await sleep(delayMs);
        const chart = await fetchJson(
          `https://query1.finance.yahoo.com/v8/finance/chart/${encodeURIComponent(index.symbol)}?range=3mo&interval=1d`,
          { label: `${index.code} monthly lens`, maxRetries: 0, timeoutMs: 4_000 },
        );
        const { reading, closes } = yahooReading(chart, index, now, priorLedger[index.code]);
        if (reading) readings[index.code] = reading;
        if (closes) ledger[index.code] = closes;
      }
    } catch (error) {
      console.warn(`  ${index.code} benchmark unavailable: ${error.message}`);
      // A failed provider must not erase the closes accumulated so far.
      if (priorLedger[index.code]) ledger[index.code] = priorLedger[index.code];
    }
  }
  if (Object.keys(ledger).length) readings[LEDGER_FIELD] = ledger;
  return readings;
}

const countryCount = rows => Object.keys(rows).filter(key => key !== LEDGER_FIELD).length;

if (isMainModule(import.meta.url, process.argv[1])) {
  loadEnvFile(import.meta.url);
  const previous = await readCanonicalValue(WORLD_LENS_STOCKS_KEY).catch(() => null);
  await runSeed('world', 'lens-stocks', WORLD_LENS_STOCKS_KEY, () => fetchWorldLensStocks(Date.now(), fetchYahooJson, previous ?? {}), {
    // The payload carries the closes ledger, so keep it well past one missed run.
    ttlSeconds: 14 * 86_400,
    validateFn: rows => countryCount(rows) >= 15,
    declareRecords: countryCount,
    maxStaleMin: 2 * 1440,
    sourceVersion: 'yahoo-moex-tsetmc-country-index-daily-close',
    afterFreshness: () => markActivated('seed-activated:world:lens-stocks'),
  });
}
