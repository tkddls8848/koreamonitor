#!/usr/bin/env node
import { pathToFileURL } from 'node:url';
import { callLlmViaInsights } from './_world-relations-ai.mjs';
import {
  getRedisCredentials, loadEnvFile, readCanonicalValue, redisCommand, runSeed,
} from './_seed-utils.mjs';
import { PERSONAL_DIGEST_CELLS, warmPersonalDigest } from './seed-news-digest.mjs';
import { personalOrigin } from './lib/classify-digest-request.cjs';
import { markActivated } from './_world-overview-io.mjs';
import { IMPACT_DAY_MS as DAY } from '../shared/impact-links.ts';
import {
  NEWS_EVENTS_KEY, NEWS_EVENT_BATCH_SIZE, NEWS_EVENT_DAY_CAP, NEWS_EVENT_INTERVAL_SECONDS,
  NEWS_EVENT_RUN_CAP, NEWS_EVENT_TTL_SECONDS, digestEventItems, extractNewsEventBatch, mentionsEndpoint,
  newsItemText, prioritizeEventItems,
} from './_news-events.mjs';

const PREFIX = 'news:impact-events:budget:v1';
const TWO_HOURS = DAY / 12;
const MODEL_COOLDOWN_SECONDS = 3 * NEWS_EVENT_INTERVAL_SECONDS;
const cellKey = ({ edition, lang }) => `${edition}:${lang}`;
const currentDigest = (digest) => ['complete', 'partial'].includes(digest?.coverage?.state) && !digest.coverage.servedStale;

export async function readKoreanNewsPool(fetchImpl = globalThis.fetch, env = process.env) {
  try {
    // Reuse the uncapped feed rows: a busy digest can rank every Korean headline below its category cap.
    const url = `${personalOrigin(env)}/api/news/v1/list-news-pool?editions=full&languages=ko`;
    const response = await fetchImpl(url, {
      headers: { 'User-Agent': 'WorldMonitor-Personal-Collect/1.0 (news-events)' },
      redirect: 'error', signal: AbortSignal.timeout(5_000),
    });
    if (!response.ok) return null;
    const { items, state } = await response.json();
    if (!['complete', 'partial'].includes(state) || !Array.isArray(items)) return null;
    return { coverage: { state }, categories: { pool: { items: items.map((entry) => entry?.item) } } };
  } catch {
    return null; // Digests are still usable when the supplemental pool is unavailable.
  }
}

// Same exact-URL revocation set used by the digest's server readers.
export async function readNewsEventRevocations() {
  const { url, token } = getRedisCredentials();
  const { result: revoked } = await redisCommand(url, token, ['SMEMBERS', 'news:digest:revoked-urls:v1']);
  if (!Array.isArray(revoked)) throw new Error('Unable to read digest URL revocations');
  return new Set(revoked);
}

export function createNewsEventBudget(command, clock = Date.now) {
  const stats = { calls: 0, promptTokens: 0, completionTokens: 0, rateLimited: 0, cooldownSkips: 0, models: {} };
  const throttled = new Set();
  const checked = new Set();
  let limit;
  let dayKey;
  return {
    stats,
    get limit() { return limit; },
    async start() {
      return await command(['SET', `${PREFIX}:interval`, '1', 'NX', 'EX', NEWS_EVENT_INTERVAL_SECONDS]) === 'OK';
    },
    async reserveAttempt(model) {
      if (stats.calls >= NEWS_EVENT_RUN_CAP) return false;
      const now = clock();
      const key = `${PREFIX}:day:${Math.floor(now / DAY)}`;
      if (key !== dayKey) {
        await command(['SET', key, '0', 'NX', 'EX', 2 * 86_400]);
        dayKey = key;
      }
      // Unlock fifty attempts every two UTC hours. Unused allowance carries forward.
      const allowance = (Math.floor((now % DAY) / TWO_HOURS) + 1) * (NEWS_EVENT_DAY_CAP / 12);
      const spent = Number(await command(['GET', key]));
      if (spent >= allowance) {
        limit = spent >= NEWS_EVENT_DAY_CAP ? 'daily-cap' : 'paced';
        return false;
      }
      if (Number(await command(['INCR', key])) > allowance) {
        await command(['DECR', key]);
        limit = allowance === NEWS_EVENT_DAY_CAP ? 'daily-cap' : 'paced';
        return false;
      }
      stats.calls++;
      stats.models[model] = (stats.models[model] ?? 0) + 1;
      return true;
    },
    async skipModel(model) {
      if (!checked.has(model)) {
        checked.add(model);
        if (await command(['GET', `${PREFIX}:cooldown:${model}`])) throttled.add(model);
      }
      if (!throttled.has(model)) return false;
      stats.cooldownSkips++;
      return true;
    },
    async onAttemptResult({ model, status, localQuota, promptTokens, completionTokens }) {
      if (localQuota === 'daily-cap' || localQuota === 'news-daily-cap') limit = 'daily-cap';
      if (status === 429) stats.rateLimited++;
      // A parked or delisted model would only spend the run's attempt allowance.
      if (status === 404 || localQuota === 'model-cooldown' || localQuota === 'model-unavailable') throttled.add(model);
      if (status === 429 && !localQuota) {
        throttled.add(model);
        await command(['SET', `${PREFIX}:cooldown:${model}`, '1', 'EX', MODEL_COOLDOWN_SECONDS]);
      }
      if (Number.isSafeInteger(promptTokens) && promptTokens >= 0) stats.promptTokens += promptTokens;
      if (Number.isSafeInteger(completionTokens) && completionTokens >= 0) stats.completionTokens += completionTokens;
    },
  };
}

function countItems(items) {
  let ko = 0;
  let korea = 0;
  for (const item of items) {
    const { title, snippet } = newsItemText(item);
    if (/\p{Script=Hangul}/u.test(title)) ko++;
    if (mentionsEndpoint(`${title}\n${snippet}`, 'KR')) korea++;
  }
  return { ko, other: items.length - ko, korea };
}

export async function collectNewsEvents({ digests, previous, revoked, now, budget, configured, callLlm = callLlmViaInsights }) {
  const processed = Object.fromEntries(Object.entries(previous?.processed ?? {}).filter(([, until]) => until > now));
  const events = (previous?.events ?? []).filter(({ item }) => item.publishedAt >= now - 7 * DAY && !revoked.has(item.url));
  const items = digestEventItems(digests, { now, processed, revoked });
  const candidates = configured ? prioritizeEventItems(items) : [];
  let status = !configured ? 'not-configured'
    : digests.some(currentDigest) ? 'ok' : 'digest-unavailable';
  let processedCount = 0;
  let accepted = 0;
  let lastSuccessAt = previous?.lastSuccessAt ?? 0;
  for (let offset = 0; offset < candidates.length && budget.stats.calls < NEWS_EVENT_RUN_CAP; offset += NEWS_EVENT_BATCH_SIZE) {
    const batch = candidates.slice(offset, offset + NEWS_EVENT_BATCH_SIZE);
    const result = await extractNewsEventBatch(batch, { callLlm, ...budget });
    if (!result) {
      status = budget.limit ?? ((budget.stats.rateLimited || budget.stats.cooldownSkips) ? 'rate-limited' : 'provider-unavailable');
      break;
    }
    for (const { id, titleId } of batch) {
      processed[id] = processed[titleId] = now + NEWS_EVENT_TTL_SECONDS * 1000;
    }
    events.push(...result.events);
    accepted += result.events.length;
    processedCount += batch.length;
    lastSuccessAt = now;
  }
  return {
    events, processed, status, lastSuccessAt, generatedAt: now,
    stats: { ...budget.stats, newItems: items.length, candidates: candidates.length, processed: processedCount, accepted,
      candidatesByLanguage: countItems(candidates), processedByLanguage: countItems(candidates.slice(0, processedCount)) },
  };
}

if (process.argv[1] && pathToFileURL(process.argv[1]).href === import.meta.url) {
  loadEnvFile(import.meta.url);
  const { url, token } = getRedisCredentials();
  const budget = createNewsEventBudget(async (command) => (await redisCommand(url, token, command)).result);
  if (await budget.start()) {
    await runSeed('news', 'impact-events', NEWS_EVENTS_KEY, async () => {
      const [previous, revocations, ...digests] = await Promise.all([
        readCanonicalValue(NEWS_EVENTS_KEY, { strict: true }),
        readNewsEventRevocations(),
        ...PERSONAL_DIGEST_CELLS.map((cell) => readCanonicalValue(`news:digest:v1:${cellKey(cell)}`)),
      ]);
      const missingCells = PERSONAL_DIGEST_CELLS.filter((_cell, i) => !currentDigest(digests[i]));
      if (missingCells.length && process.env.OPENROUTER_API_KEY) {
        // A standalone run may start after the warmer's digest cells have expired.
        const { results } = await warmPersonalDigest({ cells: missingCells, spreadMs: 1_000 * (missingCells.length - 1) });
        digests.push(...results.map(({ digest }) => digest));
      }
      if (process.env.OPENROUTER_API_KEY) digests.push(await readKoreanNewsPool());
      const data = await collectNewsEvents({
        digests, previous, revoked: revocations, now: Date.now(), budget, configured: Boolean(process.env.OPENROUTER_API_KEY),
      });
      console.log(`[news-events] ${data.status} ${JSON.stringify(data.stats)} costUsd=0`);
      return data;
    }, {
      ttlSeconds: NEWS_EVENT_TTL_SECONDS, maxStaleMin: 90, sourceVersion: 'digest-impact-events-v1', schemaVersion: 1,
      declareRecords: (data) => data.events.length, zeroIsValid: true, extendTtlOnFailure: false,
      lockTtlMs: 300_000, fetchPhaseTimeoutMs: 260_000,
      afterPublish: (data) => ({
        freshnessMetaPatch: {
          sourceState: data.status === 'not-configured' ? 'unavailable' : data.status === 'ok' ? 'ok' : 'degraded',
          errorCode: data.status === 'ok' ? undefined : data.status.toUpperCase().replaceAll('-', '_'),
        },
      }),
      afterFreshness: () => markActivated('seed-activated:news:impact-events'),
    });
  } else console.log(`[news-events] skipped within the ${NEWS_EVENT_INTERVAL_SECONDS / 60}-minute interval`);
}
