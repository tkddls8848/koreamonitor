// One-shot producers formerly coupled to the hosted relay. Scheduling belongs to personal-collect.
module.exports.createPersonalCollectorTasks = function createPersonalCollectorTasks() {
const https = require('https');

const { parseProxyConfig, resolveProxyString, resolveProxyStringForAttempt } = require('./_proxy-utils.cjs');

const {
  YahooQuoteSummaryClient,
  buildSectorSeedMeta,
  buildSectorValuationCoverage,
  buildSectorValuationPublication,
  collectSectorValuations,
} = require('./_yahoo-sector-valuations.cjs');

const { CHROME_UA, createPersonalRedisClient, createThrottledLogger, fetchViaProxy } = require('./_personal-provider-helpers.cjs');

const { recordPizzintHistory } = require('../shared/pizzint-history.cjs');

const { pizzintVenuePoint } = require('../shared/pizzint-location.cjs');

const { PREVIOUS_SESSION_CHART_QUERY, awaitsSessionOpen, previousSessionClose } = require('../shared/yahoo-closed-session.cjs');

const { CORRIDOR_RISK_NAME_MAP, deriveCorridorRiskLevel } = require('../shared/corridor-risk.js');

const parseProxyUrl = parseProxyConfig;

const PROXY_URL = process.env.PROXY_URL || '';

const { upstashGet, upstashSet, upstashExpire, upstashEval, envelopeWrite, envelopeRead } = createPersonalRedisClient();
const logThrottled = createThrottledLogger();

const SAT_SEED_TTL = 21_600;

 // 6h — survives 3 missed cycles before data expires
const SAT_RETRY_MS = 20 * 60 * 1000;

 // retry 20min after failure instead of waiting 120min
const SAT_GROUPS = ['military', 'resource'];

const SAT_NAME_FILTERS = [
  /^YAOGAN/i, /^GAOFEN/i, /^JILIN/i,
  /^COSMOS 2[4-9]\d{2}/i,
  /^COSMO-SKYMED/i, /^TERRASAR/i, /^PAZ$/i, /^SAR-LUPE/i,
  /^WORLDVIEW/i, /^SKYSAT/i, /^PLEIADES/i, /^KOMPSAT/i,
  /^SAPPHIRE/i, /^PRAETORIAN/i,
  /^SENTINEL/i,
  /^CARTOSAT/i,
  /^GOKTURK/i, /^RASAT/i,
  /^USA[ -]?\d/i,
  /^ZIYUAN/i,
];

function satClassify(name) {
  const n = name.toUpperCase();
  let type = 'military';
  if (/COSMO-SKYMED|TERRASAR|PAZ|SAR-LUPE|YAOGAN/i.test(n)) type = 'sar';
  else if (/WORLDVIEW|SKYSAT|PLEIADES|KOMPSAT|GAOFEN|JILIN|CARTOSAT|ZIYUAN/i.test(n)) type = 'optical';
  else if (/SAPPHIRE|PRAETORIAN|USA|GOKTURK/i.test(n)) type = 'military';

  let country = 'OTHER';
  if (/^YAOGAN|^GAOFEN|^JILIN|^ZIYUAN/i.test(n)) country = 'CN';
  else if (/^COSMOS/i.test(n)) country = 'RU';
  else if (/^WORLDVIEW|^SAPPHIRE|^PRAETORIAN|^USA|^SKYSAT/i.test(n)) country = 'US';
  else if (/^SENTINEL|^COSMO-SKYMED|^TERRASAR|^SAR-LUPE|^PAZ|^PLEIADES/i.test(n)) country = 'EU';
  else if (/^KOMPSAT/i.test(n)) country = 'KR';
  else if (/^CARTOSAT/i.test(n)) country = 'IN';
  else if (/^GOKTURK|^RASAT/i.test(n)) country = 'TR';

  return { type, country };
}

let satSeedInFlight = false;

let satRetryTimer = null;

async function seedSatelliteTLEs() {
  if (satSeedInFlight) return;
  satSeedInFlight = true;
  if (satRetryTimer) { clearTimeout(satRetryTimer); satRetryTimer = null; }
  const t0 = Date.now();
  try {
    const byNorad = new Map();

    for (const group of SAT_GROUPS) {
      let text;
      try {
        text = await new Promise((resolve, reject) => {
          const url = new URL(`https://celestrak.org/NORAD/elements/gp.php?GROUP=${group}&FORMAT=tle`);
          const req = https.request(url, { signal: AbortSignal.timeout(15000), method: 'GET', headers: { 'User-Agent': CHROME_UA }, timeout: 15000 }, (resp) => {
            if (resp.statusCode < 200 || resp.statusCode >= 300) {
              resp.resume();
              return reject(new Error(`CelesTrak ${group}: HTTP ${resp.statusCode}`));
            }
            let data = '';
            let size = 0;
            resp.on('data', (chunk) => {
              size += chunk.length;
              if (size > 2 * 1024 * 1024) { req.destroy(); return reject(new Error(`CelesTrak ${group}: payload > 2MB`)); }
              data += chunk;
            });
            resp.on('end', () => resolve(data));
          });
          req.on('error', reject);
          req.on('timeout', () => { req.destroy(); reject(new Error(`CelesTrak ${group}: timeout`)); });
          req.end();
        });
      } catch (e) {
        console.warn(`[Satellites] Skipping group ${group}:`, e?.message || e);
        continue;
      }

      const lines = text.split('\n').map(l => l.trimEnd());
      for (let i = 0; i < lines.length - 2; i++) {
        const l1 = lines[i + 1];
        const l2 = lines[i + 2];
        if (!l1.startsWith('1 ') || !l2.startsWith('2 ')) continue;
        if (l1.length !== 69 || l2.length !== 69) continue;
        const name = lines[i].trim();
        const noradId = l1.substring(2, 7).trim();
        if (!byNorad.has(noradId)) {
          byNorad.set(noradId, { noradId, name, line1: l1, line2: l2 });
        }
        i += 2;
      }
    }

    const satellites = [];
    for (const sat of byNorad.values()) {
      if (!SAT_NAME_FILTERS.some(rx => rx.test(sat.name))) continue;
      const { type, country } = satClassify(sat.name);
      satellites.push({ ...sat, type, country });
    }

    if (satellites.length === 0) {
      console.warn('[Satellites] No matching TLEs found — extending existing key TTL, retrying in 20min');
      try { await upstashExpire('intelligence:satellites:tle:v1', SAT_SEED_TTL); } catch {}

      return;
    }

    const payload = { satellites, fetchedAt: Date.now() };
    const ok = await envelopeWrite('intelligence:satellites:tle:v1', payload, SAT_SEED_TTL, { recordCount: satellites.length, sourceVersion: 'celestrak' });
    await upstashSet('seed-meta:intelligence:satellites', { fetchedAt: Date.now(), recordCount: satellites.length }, 604800);
    console.log(`[Satellites] Seeded ${satellites.length} TLEs (redis: ${ok ? 'OK' : 'FAIL'}) in ${((Date.now() - t0) / 1000).toFixed(1)}s`);
  } catch (e) {
    console.warn('[Satellites] Seed error:', e?.message || e, '— extending existing key TTL, retrying in 20min');
    try { await upstashExpire('intelligence:satellites:tle:v1', SAT_SEED_TTL); } catch {}

  } finally {
    satSeedInFlight = false;
  }
}

// ─────────────────────────────────────────────────────────────
// Market Data Seed — Railway fetches Yahoo/Finnhub → writes to Redis
// so Vercel handlers serve from cache (avoids Yahoo 429 from Vercel IPs)
// ─────────────────────────────────────────────────────────────
const FINNHUB_API_KEY = process.env.FINNHUB_API_KEY || '';

 // 5 min
const MARKET_SEED_TTL = 7200;

const SECTOR_SYMBOLS = ['XLK', 'XLF', 'XLE', 'XLV', 'XLY', 'XLI', 'XLP', 'XLU', 'XLB', 'XLRE', 'XLC', 'SMH'];

// CommonJS cannot import finiteObservation from _seed-utils.mjs. The relay test
// keeps this boundary guard aligned with the cron seeder.
function _finiteObservation(value) {
  if (typeof value !== 'number' && (typeof value !== 'string' || !value.trim())) return null;
  const n = Number(value);
  return Number.isFinite(n) ? n : null;
}

function _parseYahooChartJson(body) {
  try {
    const data = JSON.parse(body);
    const result = data?.chart?.result?.[0];
    const meta = result?.meta;
    if (!meta) return null;
    const price = _finiteObservation(meta.regularMarketPrice);
    if (price == null) return null;
    const prevClose = [meta.chartPreviousClose, meta.previousClose]
      .map(_finiteObservation)
      .find((value) => value != null && value !== 0) ?? price;
    const change = prevClose ? ((price - prevClose) / prevClose) * 100 : 0;
    const closes = result.indicators?.quote?.[0]?.close;
    const sparkline = Array.isArray(closes)
      ? closes
        .map(_finiteObservation)
        .filter((value) => value != null)
        .map((value) => (value !== 0 ? Number(value.toPrecision(7)) : value))
      : [];
    return {
      price,
      change,
      sparkline,
      awaitingSessionOpen: awaitsSessionOpen(data),
      lastTradeAt: meta.regularMarketTime,
      chart: data,
    };
  } catch { return null; }
}

// Two independent Decodo egress pools → two independent cooldowns. Yahoo may
// block one while the other is healthy (2026-04-16: CONNECT blocked, curl OK).
// Sharing state would let one route's outage suppress the working route.
const _YAHOO_PROXY_COOLDOWN_MS = 5 * 60 * 1000;

let _yahooConnectProxyFailCount = 0;

   // fetchYahooChartDirect via gate.decodo.com (CONNECT)
let _yahooConnectProxyCooldownUntil = 0;

function _fetchYahooChartNoProxy(symbol, query = '') {
  return new Promise((resolve) => {
    const url = `https://query1.finance.yahoo.com/v8/finance/chart/${encodeURIComponent(symbol)}${query}`;
    const req = https.get(url, {
      signal: AbortSignal.timeout(10000),
      headers: { 'User-Agent': CHROME_UA, Accept: 'application/json' },
      timeout: 10000,
    }, (resp) => {
      if (resp.statusCode !== 200) {
        resp.resume();
        logThrottled('warn', `market-yahoo-${resp.statusCode}:${symbol}`, `[Market] Yahoo ${symbol} HTTP ${resp.statusCode}`);
        return resolve(null);
      }
      let body = '';
      resp.on('data', (chunk) => { body += chunk; });
      resp.on('end', () => resolve(_parseYahooChartJson(body)));
    });
    req.on('error', (err) => { logThrottled('warn', `market-yahoo-err:${symbol}`, `[Market] Yahoo ${symbol} error: ${err.message}`); resolve(null); });
    req.on('timeout', () => { req.destroy(); logThrottled('warn', `market-yahoo-timeout:${symbol}`, `[Market] Yahoo ${symbol} timeout`); resolve(null); });
  });
}

// A rolled chart's previous close stays the same until the next trade, so one
// daily-chart request per symbol covers a whole weekend of 5-minute cycles.
const _previousSessionCloses = new Map();

async function _withPreviousSessionChange(symbol, quote) {
  let cached = _previousSessionCloses.get(symbol);
  if (cached?.lastTradeAt !== quote.lastTradeAt) {
    await sleep(150);
    const daily = await _fetchYahooChartOnce(symbol, PREVIOUS_SESSION_CHART_QUERY);
    const close = previousSessionClose(daily?.chart, quote.lastTradeAt);
    if (!close) return quote;
    cached = { lastTradeAt: quote.lastTradeAt, close };
    _previousSessionCloses.set(symbol, cached);
  }
  return { ...quote, change: ((quote.price - cached.close) / cached.close) * 100 };
}

function fetchYahooChartDirect(symbol, query = '') {
  return _fetchYahooChartOnce(symbol, query)
    .then((quote) => (!query && quote?.awaitingSessionOpen ? _withPreviousSessionChange(symbol, quote) : quote));
}

function _fetchYahooChartOnce(symbol, query = '') {
  return _fetchYahooChartNoProxy(symbol, query).then((result) => {
    if (result) return result;
    if (!PROXY_URL) return null;
    if (Date.now() < _yahooConnectProxyCooldownUntil) return null;
    const proxy = { ...parseProxyUrl(PROXY_URL), tls: true };
    const url = `https://query1.finance.yahoo.com/v8/finance/chart/${encodeURIComponent(symbol)}${query}`;
    return fetchViaProxy(url, proxy).then((resp) => {
      if (!resp?.ok) {
        _yahooConnectProxyFailCount++;
        if (_yahooConnectProxyFailCount >= 5) {
          _yahooConnectProxyCooldownUntil = Date.now() + _YAHOO_PROXY_COOLDOWN_MS;
          _yahooConnectProxyFailCount = 0;
          logThrottled('warn', 'market-yahoo-proxy-cooldown', '[Market] Yahoo CONNECT proxy cooldown 5min after 5 failures');
        }
        return null;
      }
      _yahooConnectProxyFailCount = 0;
      return _parseYahooChartJson(resp.body);
    }).catch(() => null);
  });
}

// Yahoo quoteSummary now requires a cookie + crumb session. The client caches
// that session, refreshes it once on 401, then cools the whole route down so a
// single auth failure cannot produce 12 direct + 12 proxy retries per cycle.
// The Decodo fallback performs the same authenticated handshake through curl;
// proxy credentials remain process-local and are never included in logs.
const _yahooQuoteSummaryClient = new YahooQuoteSummaryClient({
  userAgent: CHROME_UA,
  resolveProxyString,
  // Yahoo's quote fundamentals cache is populated per residential exit IP, so a
  // 200 response can omit trailingPE for a stable subset of ETFs no matter how
  // often the same exit is retried. Rotation is the only recovery.
  resolveProxyStringForAttempt,
  cooldownMs: _YAHOO_PROXY_COOLDOWN_MS,
  logger: {
    warn(message, { transport }) {
      logThrottled('warn', `sector-yahoo-auth-${transport}`, message);
    },
  },
});

function fetchYahooQuoteSummary(symbol) {
  return _yahooQuoteSummaryClient.fetch(symbol);
}

function parseSectorValuation(raw) {
  if (!raw) return null;
  const num = (v) => typeof v === 'number' && Number.isFinite(v) ? v : null;
  const tpe = num(typeof raw.trailingPE === 'string' ? parseFloat(raw.trailingPE) : raw.trailingPE);
  const fpe = num(typeof raw.forwardPE === 'string' ? parseFloat(raw.forwardPE) : raw.forwardPE);
  const beta = num(typeof raw.beta === 'string' ? parseFloat(raw.beta) : raw.beta);
  const ytd = num(typeof raw.ytdReturn === 'string' ? parseFloat(raw.ytdReturn) : raw.ytdReturn);
  const y3 = num(typeof raw.threeYearReturn === 'string' ? parseFloat(raw.threeYearReturn) : raw.threeYearReturn);
  const y5 = num(typeof raw.fiveYearReturn === 'string' ? parseFloat(raw.fiveYearReturn) : raw.fiveYearReturn);
  if (tpe === null && fpe === null) return null;
  return { trailingPE: tpe, forwardPE: fpe, beta, ytdReturn: ytd, threeYearReturn: y3, fiveYearReturn: y5 };
}

function fetchFinnhubQuoteDirect(symbol, apiKey) {
  return new Promise((resolve) => {
    const url = `https://finnhub.io/api/v1/quote?symbol=${encodeURIComponent(symbol)}`;
    const req = https.get(url, {
      signal: AbortSignal.timeout(10000),
      headers: { 'User-Agent': CHROME_UA, Accept: 'application/json', 'X-Finnhub-Token': apiKey },
      timeout: 10000,
    }, (resp) => {
      if (resp.statusCode !== 200) {
        resp.resume();
        return resolve(null);
      }
      let body = '';
      resp.on('data', (chunk) => { body += chunk; });
      resp.on('end', () => {
        try {
          const data = JSON.parse(body);
          if (data.c === 0 && data.h === 0 && data.l === 0) return resolve(null);
          resolve({ price: data.c, changePercent: data.dp });
        } catch { resolve(null); }
      });
    });
    req.on('error', () => resolve(null));
    req.on('timeout', () => { req.destroy(); resolve(null); });
  });
}

function sleep(ms) { return new Promise((r) => setTimeout(r, ms)); }

async function seedSectorSummary() {
  const sectors = [];

  if (FINNHUB_API_KEY) {
    const results = await Promise.all(SECTOR_SYMBOLS.map((s) => fetchFinnhubQuoteDirect(s, FINNHUB_API_KEY)));
    for (let i = 0; i < SECTOR_SYMBOLS.length; i++) {
      const r = results[i];
      if (r) sectors.push({ symbol: SECTOR_SYMBOLS[i], name: SECTOR_SYMBOLS[i], change: r.changePercent });
    }
  }

  if (sectors.length === 0) {
    for (const s of SECTOR_SYMBOLS) {
      const yahoo = await fetchYahooChartDirect(s);
      if (yahoo) sectors.push({ symbol: s, name: s, change: yahoo.change });
      await sleep(150);
    }
  }

  if (sectors.length === 0) {
    console.warn('[Market] No sector data fetched — skipping Redis write');
    return 0;
  }

  const {
    valuations,
    valuationSources,
    valuationCount: valCount,
    unavailableSymbols,
    valuationDiagnostics,
    currentValuationCount,
    lastGoodFetchedAt,
    lastGoodMetricsUsed,
    lastGoodValuationSymbols,
  } = await collectSectorValuations({
    symbols: SECTOR_SYMBOLS,
    fetchValue: fetchYahooQuoteSummary,
    fetchValueDetailed: (symbol, options) => _yahooQuoteSummaryClient.fetchDetailed(symbol, options),
    parseValue: parseSectorValuation,
    sleepFn: sleep,
    v7UserAgent: CHROME_UA,
    v7ResolveProxyString: resolveProxyString,
    v7Client: _yahooQuoteSummaryClient,
    upstashGet,
    upstashSet,
  });

  const valuationCoverage = buildSectorValuationCoverage({
    valuationCount: valCount,
    expectedCount: SECTOR_SYMBOLS.length,
    fetchedAt: Date.now(),
    sources: valuationSources,
    unavailableSymbols,
    valuationDiagnostics,
    currentValuationCount,
    lastGoodFetchedAt,
    lastGoodMetricsUsed,
    lastGoodValuationSymbols,
  });
  const { payload, meta: sectorMeta } = buildSectorValuationPublication({
    sectors,
    valuations,
    valuationCoverage,
  });
  const ok = await envelopeWrite('market:sectors:v2', payload, MARKET_SEED_TTL, { recordCount: sectors.length, sourceVersion: 'market-sectors' });
  const quotesKey = `market:quotes:v1:${[...SECTOR_SYMBOLS].sort().join(',')}`;
  const sectorQuotes = sectors.map((s) => ({
    symbol: s.symbol, name: s.name, display: s.name,
    price: 0, change: s.change, sparkline: [],
  }));
  const quotesPayload = { quotes: sectorQuotes, finnhubSkipped: false, skipReason: '', rateLimited: false };
  const ok2 = await envelopeWrite(quotesKey, quotesPayload, MARKET_SEED_TTL, { recordCount: sectorQuotes.length, sourceVersion: 'market-sectors' });
  const persistedSectorMeta = buildSectorSeedMeta(sectorMeta, ok);
  const ok3 = await upstashSet('seed-meta:market:sectors', persistedSectorMeta, 604800);
  // valCount includes records replayed from the last-good snapshot, so report
  // the live count alongside it: "12/12 (partial)" during a total upstream
  // outage reads as healthy coverage to anyone scanning the logs.
  const liveCount = currentValuationCount == null ? valCount : currentValuationCount;
  const valuationSummary = liveCount === valCount
    ? `${valCount}/${SECTOR_SYMBOLS.length} valuations`
    : `${valCount}/${SECTOR_SYMBOLS.length} valuations (${liveCount} live, ${valCount - liveCount} stale)`;
  console.log(`[Market] Seeded ${sectors.length}/${SECTOR_SYMBOLS.length} sectors, ${valuationSummary} (${valuationCoverage.sourceStatus}; redis: ${ok && ok2 && ok3 ? 'OK' : 'PARTIAL'})`);
  return sectors.length;
}

// ─────────────────────────────────────────────────────────────
// GSCPI seed — NY Fed Global Supply Chain Pressure Index
// CSV fetched from newyorkfed.org (no API key required).
// Published monthly; seeded daily to catch fresh releases.
// Stored in FRED-compatible format under economic:fred:v1:GSCPI:0
// so the existing GetFredSeriesBatch RPC serves it without changes.
// ─────────────────────────────────────────────────────────────

const GSCPI_SEED_TTL = 259200;

 // 72h — 3x 24h interval; survives 2 missed cycles
const GSCPI_RETRY_MS = 20 * 60 * 1000;

 // 24h
const GSCPI_REDIS_KEY = 'economic:fred:v1:GSCPI:0';

 // FRED-compatible key
const GSCPI_CSV_URL = 'https://www.newyorkfed.org/medialibrary/research/interactives/data/gscpi/gscpi_interactive_data.csv';

let gscpiSeedInFlight = false;

let gscpiRetryTimer = null;

function parseGscpiCsv(text) {
  const MONTH_MAP = {
    Jan: '01', Feb: '02', Mar: '03', Apr: '04', May: '05', Jun: '06',
    Jul: '07', Aug: '08', Sep: '09', Oct: '10', Nov: '11', Dec: '12',
  };
  const lines = text.trim().split('\n').filter(l => l.trim() && !l.startsWith(','));
  const observations = [];
  for (let i = 1; i < lines.length; i++) {
    const cols = lines[i].split(',');
    const dateStr = cols[0]?.trim();
    if (!dateStr) continue;
    // Find last non-empty, non-#N/A value (latest vintage estimate)
    let value = null;
    for (let j = cols.length - 1; j >= 1; j--) {
      const v = cols[j]?.trim();
      if (v && v !== '#N/A' && v !== '') {
        const num = parseFloat(v);
        if (!Number.isNaN(num)) { value = num; break; }
      }
    }
    if (value === null) continue;
    // Parse "31-Jan-2026" → "2026-01-01"
    const parts = dateStr.split('-');
    if (parts.length !== 3) continue;
    const mon = MONTH_MAP[parts[1]];
    const year = parts[2];
    if (!mon || !year) continue;
    observations.push({ date: `${year}-${mon}-01`, value });
  }
  // Return oldest-first (FRED convention)
  return observations.sort((a, b) => a.date.localeCompare(b.date));
}

async function seedGscpi() {
  if (gscpiSeedInFlight) return;
  gscpiSeedInFlight = true;
  if (gscpiRetryTimer) { clearTimeout(gscpiRetryTimer); gscpiRetryTimer = null; }
  try {
    let text;
    try {
      const resp = await fetch(GSCPI_CSV_URL, {
        headers: { 'User-Agent': CHROME_UA, Accept: 'text/csv,text/plain' },
        signal: AbortSignal.timeout(20000),
      });
      if (!resp.ok) throw new Error(`HTTP ${resp.status}`);
      text = await resp.text();
    } catch (directErr) {
      if (!PROXY_URL) throw directErr;
      console.warn(`[GSCPI] Direct failed (${directErr.message}) — retrying via proxy`);
      const { proxyFetch } = require('./_proxy-utils.cjs');
      const proxy = { ...parseProxyUrl(PROXY_URL), tls: true };
      const result = await proxyFetch(GSCPI_CSV_URL, proxy, {
        accept: 'text/csv,text/plain', headers: { 'User-Agent': CHROME_UA }, timeoutMs: 20_000,
      });
      if (!result.ok) throw new Error(`Proxy HTTP ${result.status}`);
      text = result.buffer.toString('utf8');
    }
    const observations = parseGscpiCsv(text);
    if (observations.length === 0) {
      console.warn('[GSCPI] No data parsed — extending TTL, retrying in 20min');
      try { await upstashExpire(GSCPI_REDIS_KEY, GSCPI_SEED_TTL); } catch {}

      return;
    }
    const latest = observations[observations.length - 1];
    const payload = {
      series: {
        series_id: 'GSCPI',
        title: 'Global Supply Chain Pressure Index',
        units: 'Standard Deviations',
        frequency: 'Monthly',
        observations,
      },
    };
    await envelopeWrite(GSCPI_REDIS_KEY, payload, GSCPI_SEED_TTL, { recordCount: observations.length, sourceVersion: 'nyfed-gscpi' });
    await upstashSet('seed-meta:economic:gscpi', { fetchedAt: Date.now(), recordCount: observations.length }, 604800);
    console.log(`[GSCPI] Seeded ${observations.length} months; latest ${latest.date} = ${latest.value.toFixed(2)}`);
  } catch (e) {
    console.warn('[GSCPI] Seed error:', e?.message, '— extending TTL, retrying in 20min');
    try { await upstashExpire(GSCPI_REDIS_KEY, GSCPI_SEED_TTL); } catch {}

  } finally {
    gscpiSeedInFlight = false;
  }
}

const CORRIDOR_RISK_BASE_URL = 'https://corridorrisk.io/api/corridors';

const CORRIDOR_RISK_REDIS_KEY = 'supply_chain:corridorrisk:v1';

const CORRIDOR_RISK_TTL = 14400;

let corridorRiskSeedInFlight = false;

let latestCorridorRiskData = null;

async function seedCorridorRisk() {
  if (corridorRiskSeedInFlight) { console.log('[CorridorRisk] Skipped (already in-flight)'); return; }
  corridorRiskSeedInFlight = true;
  console.log('[CorridorRisk] Fetching...');
  const t0 = Date.now();
  try {
    const resp = await fetch(CORRIDOR_RISK_BASE_URL, {
      headers: {
        Accept: 'application/json',
        'User-Agent': CHROME_UA,
        Referer: 'https://corridorrisk.io/dashboard.html',
      },
      signal: AbortSignal.timeout(15000),
    });
    if (!resp.ok) {
      const body = await resp.text().catch(() => '');
      console.warn(`[CorridorRisk] HTTP ${resp.status} (${resp.headers.get('content-type') || 'unknown'}) — ${body.slice(0, 200)}`);
      return;
    }
    const text = await resp.text();
    if (text.startsWith('<')) {
      console.warn(`[CorridorRisk] Got HTML instead of JSON (Cloudflare challenge?) — ${text.slice(0, 150)}`);
      return;
    }
    const corridors = JSON.parse(text);
    if (!Array.isArray(corridors) || !corridors.length) {
      console.warn('[CorridorRisk] No corridors returned — skipping');
      return;
    }
    const result = {};
    for (const corridor of corridors) {
      const name = (corridor.name || '').toLowerCase();
      const mapping = CORRIDOR_RISK_NAME_MAP.find(m => name.includes(m.pattern));
      if (!mapping) continue;
      const score = Number(corridor.score ?? 0);
      const riskLevel = deriveCorridorRiskLevel(score);
      result[mapping.id] = {
        riskLevel,
        riskScore: score,
        incidentCount7d: Number(corridor.incident_count_7d ?? 0),
        eventCount7d: Number(corridor.event_count_7d ?? 0),
        disruptionPct: Number(corridor.disruption_pct ?? 0),
        vesselCount: Number(corridor.vessel_count ?? 0),
        // Generated prose has no verified routing or cost basis.
        riskSummary: '',
        riskReportAction: '',
      };
    }
    if (Object.keys(result).length === 0) {
      console.warn('[CorridorRisk] No matching corridors — skipping');
      return;
    }
    latestCorridorRiskData = result;
    const ok = await envelopeWrite(CORRIDOR_RISK_REDIS_KEY, result, CORRIDOR_RISK_TTL, { recordCount: Object.keys(result).length, sourceVersion: 'corridor-risk' });
    await upstashSet('seed-meta:supply_chain:corridorrisk', { fetchedAt: Date.now(), recordCount: Object.keys(result).length }, 604800);
    console.log(`[CorridorRisk] Seeded ${Object.keys(result).length} corridors (redis: ${ok ? 'OK' : 'FAIL'}) in ${((Date.now() - t0) / 1000).toFixed(1)}s`);
  } catch (e) {
    console.warn('[CorridorRisk] Seed error:', e?.message || e);
  } finally {
    corridorRiskSeedInFlight = false;
  }
}

// ─────────────────────────────────────────────────────────────
// USNI Fleet Tracker — seeded via relay (fixed IP for Froxy proxy)
// ─────────────────────────────────────────────────────────────

const USNI_URL = 'https://news.usni.org/wp-json/wp/v2/posts?categories=4137&per_page=1';

const USNI_REDIS_KEY = 'usni-fleet:sebuf:v1';

const USNI_STALE_KEY = 'usni-fleet:sebuf:stale:v1';

const USNI_TTL = 43200;

 // 12h — must outlive the 6h seed interval (2x)
const USNI_STALE_TTL = 604800;

 // 6h
const {
  usniStripHtml,
  usniParseArticle,
} = require('./lib/usni-fleet-parser.cjs');

let usniSeedInFlight = false;

async function seedUsniFleet() {
  if (usniSeedInFlight) { console.log('[USNI] Skipped (already in-flight)'); return; }
  usniSeedInFlight = true;
  console.log('[USNI] Fetching fleet tracker...');
  const t0 = Date.now();
  try {
    // USNI (WordPress): try direct fetch first (Railway Virginia should work),
    // fall back to proxy if Cloudflare blocks the datacenter IP.
    let wpData;
    let fetched = false;
    try {
      const res = await fetch(USNI_URL, {
        headers: { 'User-Agent': CHROME_UA, 'Accept': 'application/json' },
        signal: AbortSignal.timeout(15000),
      });
      if (res.ok) { wpData = await res.json(); fetched = true; }
      else { console.warn(`[USNI] Direct fetch HTTP ${res.status}, trying proxy`); }
    } catch (directErr) { console.warn(`[USNI] Direct fetch failed: ${directErr?.message}, trying proxy`); }
    if (!fetched && PROXY_URL) {
      try {
        const proxy = { ...parseProxyUrl(PROXY_URL), tls: true };
        const result = await fetchViaProxy(USNI_URL, proxy);
        if (result?.ok) {
          wpData = JSON.parse(result.body);
          fetched = true;
        } else { console.warn(`[USNI] Proxy returned HTTP ${result?.status ?? 'unavailable'}`); }
      } catch (proxyErr) { console.warn(`[USNI] Proxy error: ${proxyErr?.message}`); }
    }
    if (!fetched) throw new Error('USNI fetch failed (direct + proxy)');
    if (!Array.isArray(wpData) || !wpData.length) throw new Error('No fleet tracker articles');

    const post = wpData[0];
    const articleUrl = post.link || `https://news.usni.org/?p=${post.id}`;
    const articleDate = post.date || new Date().toISOString();
    const articleTitle = usniStripHtml(post.title?.rendered || 'USNI Fleet Tracker');
    const htmlContent = post.content?.rendered || '';
    if (!htmlContent) throw new Error('Empty article content');

    const report = usniParseArticle(htmlContent, articleUrl, articleDate, articleTitle);
    if (!report.vessels.length) { console.warn('[USNI] No vessels parsed, skipping write'); return; }

    const ok = await envelopeWrite(USNI_REDIS_KEY, report, USNI_TTL, { recordCount: report.vessels.length, sourceVersion: 'usni-fleet' });
    await envelopeWrite(USNI_STALE_KEY, report, USNI_STALE_TTL, { recordCount: report.vessels.length, sourceVersion: 'usni-fleet' });
    await upstashSet('seed-meta:military:usni-fleet', { fetchedAt: Date.now(), recordCount: report.vessels.length }, 604800);

    console.log(`[USNI] ${report.vessels.length} vessels, ${report.strikeGroups.length} CSGs, ${report.regions.length} regions (redis: ${ok ? 'OK' : 'FAIL'}) in ${((Date.now() - t0) / 1000).toFixed(1)}s`);
    if (report.parsingWarnings.length > 0) console.warn('[USNI] Warnings:', report.parsingWarnings.join('; '));
  } catch (e) {
    console.warn('[USNI] Seed error:', e?.message || e);
  } finally {
    usniSeedInFlight = false;
  }
}

// PizzINT Seed — Pentagon Pizza Index + GDELT tensions → Redis
// Fetches from pizzint.watch on Railway (datacenter IPs blocked
// from Vercel Edge). Vercel handler reads from seed key only.
// ─────────────────────────────────────────────────────────────
// 15 min is the BestTime paid-plan budget: 96 polls/day per venue.
const PIZZINT_SEED_INTERVAL_MS = 15 * 60 * 1000;

const PIZZINT_SEED_TTL = 2700;

 // 45 min (3× interval)
const PIZZINT_SEED_META_KEY = 'seed-meta:intelligence:pizzint';

// Venues that answer cleanly without a live reading (closed, or not reporting
// yet) keep the heartbeat fresh, but only this long after the last live
// reading, so a venue that never comes back still surfaces as stale.
const PIZZINT_QUIET_MAX_MS = 24 * 60 * 60 * 1000;

const PIZZINT_REDIS_KEY = 'intelligence:pizzint:seed:v1';

const PIZZINT_API = 'https://www.pizzint.watch/api/dashboard-data';

// Fallback feed while PizzINT itself is down: BestTime live busyness for the
// Pentagon-area venues PizzINT tracks. Registered 2026-09-27 via BestTime's
// forecast endpoint; Papa Johns (2440 Wilson Blvd) on 2026-09-28, the branch
// PizzINT tracks (3400 Columbia Pike was a wrong address). Domino's
// (3535 S Ball St) has too little visitor volume to forecast; its id came from
// a live lookup by name and address on 2026-09-28, so it is liveOnly: no
// baseline, and without a forecast BestTime has no opening hours for it (the
// Columbia Pike branch reported Closed at lunchtime).
const PIZZINT_BESTTIME_LIVE_API = 'https://besttime.app/api/v1/forecasts/live';

const PIZZINT_BESTTIME_TIMEOUT_MS = 30_000;

const PIZZINT_BESTTIME_VENUES = [
  { venueId: 'ven_636a594762457274396434526b347433654365726959634a496843', name: 'Extreme Pizza', lat: 38.8602396, lng: -77.0559854 },
  { venueId: 'ven_41336f327a61637672416e526b34743375584c655132344a496843', name: 'District Pizza Palace', lat: 38.8527414, lng: -77.0531408 },
  { venueId: 'ven_636b324a746c7a45666534526b347432794e41455465374a496843', name: 'Nighthawk Brewery & Pizza', lat: 38.8631637, lng: -77.0624806 },
  { venueId: 'ven_67314d44325f7774795356526b3474336d515f6e6962724a496843', name: 'Pizzato Pizza', lat: 38.8806865, lng: -77.089827 },
  { venueId: 'ven_4d2d7454795a336a723962526b3474784b54634d7352694a496843', name: "Domino's Pizza", lat: 38.8430908, lng: -77.0507832, liveOnly: true },
  { venueId: 'ven_493038537a313933526546526b347432696f537a5538694a496843', name: 'Papa Johns Pizza', lat: 38.8903112, lng: -77.0883773 },
];

let pizzintSeedInFlight = false;

// KoreaMonitor index, identical for both providers; provider DEFCON is ignored.
// A candidate needs >=150% of hourly usual AND >=25 busyness points of excess.
// Require three consecutive fresh, distinct observations: each gap must be
// 0.9–1.5× the polling interval, so 1.8× elapsed means at least three readings.
// Missing/closed/stale readings or a provider change reset it.
// Each sustained venue contributes min(25, excess percent / 5) index points.
// Sum thresholds 25/50/70/85 map to DEFCON 4/3/2/1; otherwise DEFCON 5.
// See docs/algorithms.mdx. This is a venue-activity index, not military readiness.
function scorePizzintLocations(locations, previous, now) {
  const gap = now - (previous?.updatedAt || 0);
  const priorLocations = Array.isArray(previous?.locations) ? previous.locations : [];
  let score = 0;
  for (const location of locations) {
    const live = location.currentPopularity;
    const forecast = location.forecastPopularity;
    location.hasBaseline = Number.isFinite(forecast) && forecast > 0;
    location.noLiveSignal = !Number.isFinite(live) || live < 0
      || (!location.isClosedNow && live === 0 && (forecast >= 20 || !(forecast > 0)));
    const delta = location.hasBaseline ? Math.max(0, live - forecast) : 0;
    const observedAt = Date.parse(location.recordedAt);
    const candidate = !location.isClosedNow && !location.noLiveSignal
      && location.dataFreshness === 'DATA_FRESHNESS_FRESH'
      && Number.isFinite(observedAt) && observedAt <= now && now - observedAt <= PIZZINT_SEED_INTERVAL_MS
      && location.percentageOfUsual >= 150 && delta >= 25;
    const prior = priorLocations.find(l => l.placeId === location.placeId && l.dataSource === location.dataSource);
    const continues = candidate && gap >= 0.9 * PIZZINT_SEED_INTERVAL_MS && gap <= 1.5 * PIZZINT_SEED_INTERVAL_MS
      && prior?.anomalyStartedAt > 0 && prior.anomalyStartedAt <= previous.updatedAt
      && observedAt > Date.parse(prior.recordedAt);
    // Internal cache fields survive relay restarts. Old payloads have no start
    // time and start afresh.
    location.anomalyStartedAt = candidate ? (continues ? prior.anomalyStartedAt : now) : 0;
    location.isSpike = candidate && now - location.anomalyStartedAt >= 1.8 * PIZZINT_SEED_INTERVAL_MS;
    location.spikeMagnitude = location.isSpike ? delta : 0;
    if (location.isSpike) score += Math.min(25, (location.percentageOfUsual - 100) / 5);
  }
  return Math.min(100, score);
}

function pizzintLocationFromBestTime(venue, reply) {
  const analysis = reply?.analysis || {};
  const info = reply?.venue_info || {};
  const live = analysis.venue_live_busyness;
  if (analysis.venue_live_busyness_available !== true || typeof live !== 'number' || !Number.isFinite(live)) return null;
  const forecast = analysis.venue_forecasted_busyness;
  // A live-only venue never takes a baseline, even if BestTime starts sending one.
  const hasForecast = !venue.liveOnly && analysis.venue_forecast_busyness_available === true
    && typeof forecast === 'number' && Number.isFinite(forecast) && forecast > 0;
  return {
    placeId: venue.venueId,
    name: venue.name,
    address: typeof info.venue_address === 'string' ? info.venue_address : '',
    currentPopularity: live,
    percentageOfUsual: hasForecast ? Math.round((live / forecast) * 100) : 0,
    forecastPopularity: hasForecast ? forecast : 0,
    dataSource: 'besttime',
    recordedAt: new Date(Date.now()).toISOString(),
    dataFreshness: 'DATA_FRESHNESS_FRESH',
    isClosedNow: pizzintBestTimeClosed(venue, reply),
    lat: venue.lat,
    lng: venue.lng,
  };
}

function pizzintBestTimeClosed(venue, reply) {
  return !venue.liveOnly && reply?.venue_info?.venue_open === 'Closed';
}

// One venue's outcome. Never throws; every failure is a fixed category.
async function pollPizzintBestTimeVenue(apiKey, venue) {
  const url = `${PIZZINT_BESTTIME_LIVE_API}?api_key_private=${encodeURIComponent(apiKey)}&venue_id=${encodeURIComponent(venue.venueId)}`;
  try {
    const resp = await fetch(url, {
      method: 'POST',
      headers: { Accept: 'application/json', 'User-Agent': CHROME_UA },
      signal: AbortSignal.timeout(PIZZINT_BESTTIME_TIMEOUT_MS),
    });
    if (!resp.ok) {
      try { await resp.body?.cancel(); } catch { /* Keep the HTTP outcome if cleanup fails. */ }
      // The status is the only diagnostic worth keeping: a 400/401 means the
      // key is wrong, a 429 means the plan budget is spent, a 5xx is BestTime
      // itself. The body is dropped unread (it can echo the key).
      return { outcome: 'http', status: resp.status };
    }
    let reply;
    try {
      reply = await resp.json();
    } catch (error) {
      return { outcome: error?.name === 'SyntaxError' ? 'json' : error?.name === 'TimeoutError' ? 'timeout' : 'transport' };
    }
    const location = pizzintLocationFromBestTime(venue, reply);
    if (location) return { outcome: 'accepted', location, reply };
    return { outcome: reply?.analysis?.venue_live_busyness_available === false ? 'unavailable' : 'invalid', reply };
  } catch (error) {
    return { outcome: error?.name === 'TimeoutError' ? 'timeout' : 'transport' };
  }
}

// A registered venue without a live reading this poll. Zero live and zero
// forecast make the scorer mark it noLiveSignal (shown as NO DATA) unless the
// provider reported it closed.
function pizzintBestTimePlaceholder(venue, reply) {
  return {
    placeId: venue.venueId,
    name: venue.name,
    address: typeof reply?.venue_info?.venue_address === 'string' ? reply.venue_info.venue_address : '',
    currentPopularity: 0,
    percentageOfUsual: 0,
    forecastPopularity: 0,
    dataSource: 'besttime',
    recordedAt: '',
    dataFreshness: 'DATA_FRESHNESS_STALE',
    isClosedNow: pizzintBestTimeClosed(venue, reply),
    lat: venue.lat,
    lng: venue.lng,
  };
}

// The private key travels only in the request URL, which is never logged.
// locations: venues with a live reading. published: every registered venue in
// registry order, with placeholders for the rest (the same objects, so scoring
// one scores both).
async function fetchPizzintBestTimeLocations(apiKey) {
  const polls = await Promise.all(PIZZINT_BESTTIME_VENUES.map(venue => pollPizzintBestTimeVenue(apiKey, venue)));
  const counts = { accepted: 0, unavailable: 0, invalid: 0, http: 0, timeout: 0, transport: 0, json: 0 };
  const httpStatuses = new Map();
  const locations = [];
  const published = [];
  const historyLocations = [];
  PIZZINT_BESTTIME_VENUES.forEach((venue, i) => {
    const { outcome, location, reply, status } = polls[i];
    counts[outcome]++;
    if (outcome === 'http') httpStatuses.set(status, (httpStatuses.get(status) || 0) + 1);
    if (location) {
      locations.push(location);
      published.push(location);
      historyLocations.push(location);
      return;
    }
    published.push(pizzintBestTimePlaceholder(venue, reply));
    if (!reply) return;
    historyLocations.push({
      placeId: venue.venueId,
      currentPopularity: null,
      forecastPopularity: reply?.analysis?.venue_forecast_busyness_available === true && Number.isFinite(reply?.analysis?.venue_forecasted_busyness) ? reply.analysis.venue_forecasted_busyness : null,
      dataSource: 'besttime',
      recordedAt: '',
      dataFreshness: 'DATA_FRESHNESS_FRESH',
      isClosedNow: pizzintBestTimeClosed(venue, reply),
      noLiveSignal: true,
    });
  });
  // http=3 alone cannot tell a bad key (400/401) from a spent plan budget
  // (429) or a BestTime outage (5xx); the status histogram can.
  const summary = Object.entries(counts).map(([category, count]) => (
    category === 'http' && count > 0
      ? `http=${count}(${[...httpStatuses].sort(([a], [b]) => a - b).map(([code, n]) => `${code}x${n}`).join(',')})`
      : `${category}=${count}`
  )).join(' ');
  // Every venue answered cleanly; with no accepted reading, all reported unavailable.
  const answered = counts.accepted + counts.unavailable === PIZZINT_BESTTIME_VENUES.length;
  if (locations.length === 0) {
    console.warn(`[PizzINT] BestTime fallback: no live readings (0/${PIZZINT_BESTTIME_VENUES.length} venues); ${summary}; preserving last good observation`);
    return historyLocations.length ? { locations, published, historyLocations, answered } : null;
  }
  console.log(`[PizzINT] BestTime fallback: ${locations.length}/${PIZZINT_BESTTIME_VENUES.length} venues live; ${summary}`);
  return { locations, published, historyLocations, answered };
}

function pizzintLastLiveAt(meta) {
  if (meta && 'lastLiveAt' in meta) return Number(meta.lastLiveAt) || 0;
  // Metadata written before lastLiveAt existed: its fetchedAt was a live publish.
  return meta?.recordCount > 0 ? Number(meta.fetchedAt) || 0 : 0;
}

// A clean poll with no usable live reading is quiet hours, not an outage: advance the
// heartbeat without touching the live payload. api/health.js lists pizzint in
// EMPTY_DATA_OK_KEYS, so the expired payload then reads OK while this runs, and
// STALE_SEED once it stops (provider errors, a dead loop, or 24h without a live
// reading).
// Also used for a publication without a live signal. Returns false only when the
// write itself fails; a heartbeat withheld by the cap is not a failure.
async function recordPizzintQuietPoll(recordCount = 0) {
  const lastLiveAt = pizzintLastLiveAt(await upstashGet(PIZZINT_SEED_META_KEY));
  const now = Date.now();
  if (!lastLiveAt || now - lastLiveAt >= PIZZINT_QUIET_MAX_MS) return true;
  return upstashSet(PIZZINT_SEED_META_KEY, { fetchedAt: now, recordCount, lastLiveAt }, 604800);
}

async function seedPizzint() {
  if (pizzintSeedInFlight) return;
  pizzintSeedInFlight = true;
  const t0 = Date.now();
  let archive;
  try {
    let raw = null;
    try {
      const resp = await fetch(PIZZINT_API, {
        headers: { Accept: 'application/json', 'User-Agent': CHROME_UA },
        signal: AbortSignal.timeout(15_000),
      });
      if (!resp.ok) {
        console.warn(`[PizzINT] Seed failed: HTTP ${resp.status}`);
      } else {
        raw = await resp.json();
        if (!raw.success || !Array.isArray(raw.data) || raw.data.length === 0) {
          const reason = !raw.success ? 'unsuccessful_response'
            : !Array.isArray(raw.data) ? 'non_array_data' : 'empty_array';
          console.warn(`[PizzINT] No data in API response (${reason}); preserving last good observation`);
          raw = null;
        }
      }
    } catch (e) {
      console.warn(`[PizzINT] Seed failed: ${e?.name || 'Error'}`);
      raw = null;
    }
    // Stale numbers and open zero/zero rows cannot supply a usable primary signal.
    // Keep fresh closed zeros valid, as in the existing scorer/publication contract.
    const hasPrimaryReading = raw?.data.some(d => d.data_freshness === 'fresh'
      && Number.isFinite(d.current_popularity) && d.current_popularity >= 0
      && (d.current_popularity > 0 || d.is_closed_now));
    const besttimeKey = hasPrimaryReading ? '' : (process.env.BESTTIME_API_KEY_PRIVATE || '');
    const fallback = besttimeKey ? await fetchPizzintBestTimeLocations(besttimeKey) : null;
    if (!raw && !fallback) return;

    const locations = fallback?.locations || raw.data.map((d) => ({
      placeId: d.place_id || '',
      name: d.name || '',
      address: d.address || '',
      currentPopularity: typeof d.current_popularity === 'number' ? d.current_popularity : 0,
      percentageOfUsual: typeof d.percentage_of_usual === 'number' ? d.percentage_of_usual : 0,
      // Recover the hourly baseline from PizzINT's published ratio. A zero
      // ratio cannot identify a baseline; keep it unknown rather than invent one.
      forecastPopularity: Number.isFinite(d.percentage_of_usual) && d.percentage_of_usual > 0
        && Number.isFinite(d.current_popularity) && d.current_popularity > 0
        ? d.current_popularity * 100 / d.percentage_of_usual : 0,
      dataSource: d.data_source || '',
      recordedAt: d.recorded_at || '',
      dataFreshness: d.data_freshness === 'fresh' ? 'DATA_FRESHNESS_FRESH' : 'DATA_FRESHNESS_STALE',
      isClosedNow: !!d.is_closed_now,
      ...(pizzintVenuePoint(d) ?? { lat: 0, lng: 0 }),
    }));

    const previous = await envelopeRead(PIZZINT_REDIS_KEY);
    // Every registered venue is published; only live readings decide whether to publish.
    const published = fallback?.published || locations;
    const adjusted = scorePizzintLocations(published, previous?.pizzint, Date.now());
    archive = recordPizzintHistory({
      provider: fallback ? 'besttime' : 'pizzint',
      locations: fallback?.historyLocations || locations,
      capturedAt: new Date(Date.now()).toISOString(),
    }, upstashEval).catch((e) => {
      // A FIXED vocabulary, never the raw message: upstream error text can carry
      // the request URL and its embedded credential, which is why the publication
      // suite throws 'secret archive failure' and asserts it never reaches a log.
      // The category still tells an operator whether the next poll can recover --
      // bounds and validation repeat forever (a 25th upstream venue tripping
      // MAX_LOCATIONS, say), write_rejected may be a one-off. Compared by name
      // rather than instanceof so it survives a cross-realm error.
      const category = e?.name === 'RangeError' ? 'bounds'
        : e?.name === 'TypeError' ? 'validation'
        : e?.message === 'history_write_failed' ? 'write_rejected' : 'unknown';
      console.warn('[PizzINT] History archive failed:', category);
    });
    if (locations.every(l => l.noLiveSignal)) {
      if (locations.length > 0) console.warn('[PizzINT] No live signals; preserving last good observation');
      // The provider still answered every venue cleanly (e.g. a closing venue
      // reading 0), so the source is healthy; the 24h lastLiveAt cap catches dead sensors.
      if ((!fallback || fallback.answered) && await recordPizzintQuietPoll()) return 'quiet';
      return;
    }
    const openLocations = published.filter((l) => !l.isClosedNow && !l.noLiveSignal);
    const activeSpikes = published.filter((l) => l.isSpike).length;
    const avgPop = openLocations.length > 0
      ? openLocations.reduce((s, l) => s + l.currentPopularity, 0) / openLocations.length
      : 0;

    let defconLevel = 5;
    let defconLabel = 'Normal Activity';
    if (adjusted >= 85) { defconLevel = 1; defconLabel = 'Maximum Activity'; }
    else if (adjusted >= 70) { defconLevel = 2; defconLabel = 'High Activity'; }
    else if (adjusted >= 50) { defconLevel = 3; defconLabel = 'Elevated Activity'; }
    else if (adjusted >= 25) { defconLevel = 4; defconLabel = 'Above Normal'; }

    const hasFresh = locations.some((l) => l.dataFreshness === 'DATA_FRESHNESS_FRESH');

    const pizzint = {
      defconLevel,
      defconLabel,
      aggregateActivity: Math.round(avgPop),
      activeSpikes,
      locationsMonitored: published.length,
      locationsOpen: openLocations.length,
      updatedAt: Date.now(),
      dataFreshness: hasFresh ? 'DATA_FRESHNESS_FRESH' : 'DATA_FRESHNESS_STALE',
      locations: published,
    };

    const payload = { pizzint, tensionPairs: [] };
    const ok1 = await envelopeWrite(PIZZINT_REDIS_KEY, payload, PIZZINT_SEED_TTL, { recordCount: locations.length, sourceVersion: fallback ? 'besttime-live' : 'pizzint' });
    // Only an open venue's fresh reading is live. A publication of closed zeros or
    // stale readings carries lastLiveAt and takes the capped quiet heartbeat, and
    // from BestTime only when every venue answered cleanly.
    const hasLiveSignal = published.some((l) => !l.noLiveSignal && !l.isClosedNow && l.dataFreshness === 'DATA_FRESHNESS_FRESH');
    const ok2 = ok1 && (hasLiveSignal
      ? await upstashSet(PIZZINT_SEED_META_KEY, { fetchedAt: Date.now(), recordCount: locations.length, lastLiveAt: Date.now() }, 604800)
      : !fallback || fallback.answered ? await recordPizzintQuietPoll(locations.length) : true);
    console.log(`[PizzINT] Seeded ${locations.length} locations (open:${openLocations.length} spikes:${activeSpikes} defcon:${defconLevel} redis:${ok1 && ok2 ? 'OK' : 'PARTIAL'}) in ${((Date.now() - t0) / 1000).toFixed(1)}s`);
  } catch (e) {
    console.warn('[PizzINT] Seed error:', e?.message || e);
  } finally {
    await archive;
    pizzintSeedInFlight = false;
  }
}

return {seedSectorSummary,seedSatelliteTLEs,seedCorridorRisk,seedUsniFleet,seedGscpi,seedPizzint};
};
