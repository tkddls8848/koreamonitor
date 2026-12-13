import modelPolicy from '../scripts/lib/llm-model-policy.cjs';

const MINUTE = 60_000;
const DAY = 24 * 60 * MINUTE;
const MINUTE_CAP = 20;
const DAY_CAP = 950;
export const OPENROUTER_NEWS_DAY_CAP = 600;
// A delisted free model stays delisted for days; re-checking a few times a day
// is enough to pick it up again if it returns.
export const OPENROUTER_UNAVAILABLE_COOLDOWN_MS = 6 * 60 * MINUTE;
const CHAT_PATH = '/api/v1/chat/completions';
// Only options used by our text-only clients. Router fallbacks, plugins,
// tools, media and provider-specific body passthrough are excluded.
const CHAT_OPTIONS = new Set([
  'model', 'messages', 'temperature', 'max_tokens', 'top_p', 'stream',
  'reasoning', 'reasoning_effort', 'response_format', 'provider',
]);
const PROVIDER_OPTIONS = new Set(['allow_fallbacks', 'ignore', 'order', 'only', 'sort', 'max_price']);

function personalBuiltin(name) {
  // Shared RPC code also passes through the Edge bundle check. OpenRouter
  // access requires the personal Node runtime and fails closed elsewhere.
  const module = typeof process === 'undefined' ? undefined : process.getBuiltinModule?.(name);
  if (!module) throw new Error('OpenRouter requires the personal Node quota ledger');
  return module;
}

function validateChatRequest(url, init) {
  if (url.origin !== 'https://openrouter.ai' || url.pathname !== CHAT_PATH || url.search
    || url.username || url.password || init.method !== 'POST' || typeof init.body !== 'string') {
    throw new Error('OpenRouter policy requires a text chat completion');
  }
  const body = JSON.parse(init.body);
  if (!body || typeof body.model !== 'string' || !/^[\w.-]+\/[\w.-]+:free$/.test(body.model)) {
    throw new Error('OpenRouter policy requires an explicit :free model');
  }
  if (Object.keys(body).some((key) => !CHAT_OPTIONS.has(key))
    || !Array.isArray(body.messages) || body.messages.some((message) => !message
      || typeof message.content !== 'string' || Object.keys(message).some((key) => key !== 'role' && key !== 'content'))
    || (body.provider !== undefined && (!body.provider || Array.isArray(body.provider)
      || typeof body.provider !== 'object' || Object.keys(body.provider).some((key) => !PROVIDER_OPTIONS.has(key))))) {
    throw new Error('OpenRouter policy allows only plain text chat without add-ons');
  }
  return body.model;
}

/** Opens the quota ledger shared by API bundles and collector processes. */
export function openOpenRouterQuota(filename, clock = Date.now) {
  const { DatabaseSync } = personalBuiltin('node:sqlite');
  const db = new DatabaseSync(filename);
  db.exec(`PRAGMA busy_timeout = 3000;
    CREATE TABLE IF NOT EXISTS attempts (sent_at INTEGER NOT NULL);
    CREATE INDEX IF NOT EXISTS attempts_sent_at ON attempts(sent_at);
    CREATE TABLE IF NOT EXISTS news_attempts (sent_at INTEGER NOT NULL);
    CREATE INDEX IF NOT EXISTS news_attempts_sent_at ON news_attempts(sent_at);
    CREATE TABLE IF NOT EXISTS cooldown (id INTEGER PRIMARY KEY, until_ms INTEGER NOT NULL);
    CREATE TABLE IF NOT EXISTS model_cooldowns (model TEXT PRIMARY KEY, until_ms INTEGER NOT NULL);
    CREATE TABLE IF NOT EXISTS unavailable_models (model TEXT PRIMARY KEY, until_ms INTEGER NOT NULL);`);
  const prune = db.prepare('DELETE FROM attempts WHERE sent_at <= ?');
  const usage = db.prepare('SELECT COUNT(*) AS count, MIN(sent_at) AS first FROM attempts WHERE sent_at > ?');
  const reserve = db.prepare('INSERT INTO attempts VALUES (?)');
  const pruneNews = db.prepare('DELETE FROM news_attempts WHERE sent_at <= ?');
  const newsUsage = db.prepare('SELECT COUNT(*) AS count, MIN(sent_at) AS first FROM news_attempts WHERE sent_at > ?');
  const reserveNews = db.prepare('INSERT INTO news_attempts VALUES (?)');
  const readCooldown = db.prepare('SELECT until_ms FROM cooldown WHERE id = 1');
  const updateCooldown = db.prepare(`INSERT INTO cooldown VALUES (1, ?)
    ON CONFLICT(id) DO UPDATE SET until_ms = max(until_ms, excluded.until_ms)`);
  const readModelCooldown = db.prepare('SELECT until_ms FROM model_cooldowns WHERE model = ?');
  const updateModelCooldown = db.prepare(`INSERT INTO model_cooldowns VALUES (?, ?)
    ON CONFLICT(model) DO UPDATE SET until_ms = max(until_ms, excluded.until_ms)`);

  const readUnavailable = db.prepare('SELECT until_ms FROM unavailable_models WHERE model = ?');
  const updateUnavailable = db.prepare(`INSERT INTO unavailable_models VALUES (?, ?)
    ON CONFLICT(model) DO UPDATE SET until_ms = excluded.until_ms`);
  const unavailableMs = (model) => (readUnavailable.get(model)?.until_ms ?? 0) - clock();

  return {
    isUnavailable: (model) => unavailableMs(model) > 0,
    markUnavailable(model, waitMs) { updateUnavailable.run(model, clock() + waitMs); },
    reserve(model, stage) {
      db.exec('BEGIN IMMEDIATE');
      try {
        const now = clock();
        prune.run(now - DAY);
        const cooldownUntil = readCooldown.get()?.until_ms ?? 0;
        const modelCooldownUntil = readModelCooldown.get(model)?.until_ms ?? 0;
        const day = usage.get(now - DAY);
        const minute = usage.get(now - MINUTE);
        const isNews = stage === 'news-events';
        const news = isNews ? newsUsage.get(now - DAY) : null;
        let blocked = null;
        const goneMs = unavailableMs(model);
        if (goneMs > 0) blocked = { reason: 'model-unavailable', waitMs: goneMs };
        else if (cooldownUntil > now) blocked = { reason: 'cooldown', waitMs: cooldownUntil - now };
        else if (modelCooldownUntil > now) blocked = { reason: 'model-cooldown', waitMs: modelCooldownUntil - now };
        else if (day.count >= DAY_CAP) blocked = { reason: 'daily-cap', waitMs: day.first + DAY - now };
        else if (news && news.count >= OPENROUTER_NEWS_DAY_CAP) blocked = { reason: 'news-daily-cap', waitMs: news.first + DAY - now };
        else if (minute.count >= MINUTE_CAP) blocked = { reason: 'minute-cap', waitMs: minute.first + MINUTE - now };
        else {
          reserve.run(now);
          if (isNews) {
            pruneNews.run(now - DAY);
            reserveNews.run(now);
          }
        }
        db.exec('COMMIT');
        return blocked;
      } catch (error) {
        db.exec('ROLLBACK');
        throw error;
      }
    },
    coolDown(waitMs, model) {
      if (model) updateModelCooldown.run(model, clock() + waitMs);
      else updateCooldown.run(clock() + waitMs);
    },
    close() { db.close(); },
  };
}

function quotaPath() {
  const { existsSync, mkdirSync } = personalBuiltin('node:fs');
  const { dirname, join } = personalBuiltin('node:path');
  const { fileURLToPath } = personalBuiltin('node:url');
  // Bundled RPC handlers have their own import.meta.url. Resolve both them
  // and scripts to the same checkout, independently of the starting CWD.
  let directory = dirname(fileURLToPath(import.meta.url));
  while (!existsSync(join(directory, '.nvmrc')) || !existsSync(join(directory, 'package.json'))) {
    const parent = dirname(directory);
    if (parent === directory) throw new Error('Cannot locate the personal OpenRouter quota ledger');
    directory = parent;
  }
  const dataDirectory = join(directory, '.personal');
  mkdirSync(dataDirectory, { recursive: true });
  return join(dataDirectory, 'openrouter-quota.sqlite');
}

let quota;
const nativeFetch = globalThis.fetch;

function retryAfterMs(response) {
  const header = response.headers?.get('retry-after');
  const hint = /^\d+$/.test(header ?? '') ? Number(header) * 1000
    : header ? Date.parse(header) - Date.now() : 0;
  return Number.isFinite(hint) ? Math.max(3_000, hint) : 3_000;
}

/**
 * Record what a provider response says about later attempts: a 429 pauses the
 * model or the account, and a 404 for a model that stopped being free (or lost
 * every endpoint) parks that model so callers move straight to the next one.
 */
export async function applyResponseCooldown(ledger, model, response) {
  if (response.status !== 429 && response.status !== 404) return;
  const error = await response.clone().json().catch(() => null);
  if (response.status === 429) {
    if (error?.error?.metadata?.provider_name) ledger.coolDown(Math.max(30_000, retryAfterMs(response)), model);
    else ledger.coolDown(retryAfterMs(response));
  } else if (/unavailable for free|no endpoints found/i.test(error?.error?.message ?? '')) {
    ledger.markUnavailable(model, OPENROUTER_UNAVAILABLE_COOLDOWN_MS);
    console.warn(`[openrouter] ${model} is no longer available for free (HTTP 404); skipping it for ${OPENROUTER_UNAVAILABLE_COOLDOWN_MS / 3_600_000}h`);
  }
}

/**
 * Callers that pin one model ask for the primary. Once it is delisted their
 * requests go to the first fallback. Requests for any other model are never
 * redirected, so two-model comparisons stay two models.
 */
export function replacementModel(ledger, model) {
  const { OPENROUTER_DEFAULT_MODEL: primary, OPENROUTER_FREE_PRIMARY_MODEL: fallback } = modelPolicy;
  return model === primary && ledger.isUnavailable(primary) && !ledger.isUnavailable(fallback) ? fallback : null;
}

/** Inspect the final serialized payload before reserving or sending an OpenRouter request. */
export async function fetchLlm(input, init = {}, transport = globalThis.fetch, stage = 'llm') {
  const request = input instanceof Request ? input : null;
  const url = new URL(request?.url ?? input);
  const requestInit = { ...init, redirect: 'error' };
  const host = url.hostname.replace(/\.$/, '');
  if (host !== 'openrouter.ai' && !host.endsWith('.openrouter.ai')) return transport(input, requestInit);

  const model = validateChatRequest(url, requestInit);
  // Fixture transports exercise caller retry logic without contacting OpenRouter.
  if (typeof process !== 'undefined' && process.env.NODE_TEST_CONTEXT && transport !== nativeFetch) return transport(input, requestInit);
  quota ??= openOpenRouterQuota(quotaPath());
  const redirect = () => {
    const replacement = replacementModel(quota, model);
    return replacement && fetchLlm(input, { ...init, body: JSON.stringify({ ...JSON.parse(init.body), model: replacement }) }, transport, stage);
  };
  const redirected = redirect();
  if (redirected) return redirected;
  const signal = init.signal;
  signal?.throwIfAborted();
  let blocked = quota.reserve(model, stage);
  while (blocked?.reason === 'minute-cap' && signal) {
    const { setTimeout: delay } = personalBuiltin('node:timers/promises');
    await delay(blocked.waitMs, undefined, { signal });
    signal.throwIfAborted();
    blocked = quota.reserve(model, stage);
  }
  if (blocked) return Response.json({ error: { message: `Local OpenRouter ${blocked.reason}` } }, {
    status: 429, headers: { 'Retry-After': String(Math.ceil(blocked.waitMs / 1000)), 'X-WorldMonitor-Quota': blocked.reason },
  });

  const startedAt = Date.now();
  const response = await transport(input, requestInit);
  await applyResponseCooldown(quota, model, response);
  if (response.status === 404) {
    const retried = redirect();
    if (retried) return retried;
  }
  if (process.env.WM_OPENROUTER_TRACE === '1' || response.status === 429) {
    console.log(`[openrouter] ${stage} ${model} HTTP ${response.status} ${Date.now() - startedAt}ms`);
  }
  return response;
}
