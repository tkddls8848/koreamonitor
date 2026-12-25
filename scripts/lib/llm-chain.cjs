'use strict';

const { fetchLlm } = require('../../shared/openrouter-requests.mjs');

const {
  OPENROUTER_DEFAULT_MODEL,
  OPENROUTER_FREE_BACKUP_MODEL,
  OPENROUTER_FREE_PRIMARY_MODEL,
  OPENROUTER_PROVIDER_ROUTING,
} = require('./llm-model-policy.cjs');

const SERVICE_UA = 'personal-data-client/1.0';

const TASK_NARRATION = /^(we need to|i need to|let me|i'll |i should|i will |the task is|the instructions|according to the rules|so we need to|okay[,.]\s*(i'll|let me|so|we need|the task|i should|i will)|sure[,.]\s*(i'll|let me|so|we need|the task|i should|i will|here)|first[, ]+(i|we|let)|to summarize (the headlines|the task|this)|my task (is|was|:)|step \d)/i;
const PROMPT_ECHO = /^(summarize the top story|summarize the key|rules:|here are the rules|the top story is likely)/i;

function stripReasoningPreamble(text) {
  const trimmed = text.trim();
  if (TASK_NARRATION.test(trimmed) || PROMPT_ECHO.test(trimmed)) {
    const lines = trimmed.split('\n').filter(l => l.trim());
    const clean = lines.filter(l => !TASK_NARRATION.test(l.trim()) && !PROMPT_ECHO.test(l.trim()));
    return clean.join('\n').trim() || trimmed;
  }
  return trimmed;
}

// Direct Anthropic Messages API. Opt-in only: reached when a caller's
// allowedProviders names it (a customer AI routing policy,
// scripts/lib/ai-routing-policy.cjs), never by the default chain. Mirrors the
// edge adapter (server/_shared/llm-anthropic.ts): current models reject
// `temperature`, thinking tokens count against max_tokens (so the visible
// budget gets headroom), and the refusal fallback stays on Anthropic models.
const ANTHROPIC_DEFAULT_MODEL = 'claude-haiku-5-5';
const ANTHROPIC_THINKING_HEADROOM_TOKENS = 4_096;

async function callAnthropic({ apiKey, model, systemPrompt, userPrompt, maxTokens, timeout }) {
  const { default: Anthropic } = await import('@anthropic-ai/sdk');
  const client = new Anthropic({ apiKey, maxRetries: 0, fetch: fetchLlm });
  const response = await client.messages.create({
    model,
    max_tokens: maxTokens + ANTHROPIC_THINKING_HEADROOM_TOKENS,
    ...(systemPrompt ? { system: systemPrompt } : {}),
    messages: [{ role: 'user', content: userPrompt }],
    output_config: { effort: 'low' },
    fallbacks: 'default',
  }, { headers: { 'anthropic-beta': 'server-side-fallback-2026-07-01' }, timeout, signal: AbortSignal.timeout(timeout ?? 60_000) });
  const text = response.stop_reason === 'refusal'
    ? ''
    : (response.content ?? [])
      .filter((block) => block.type === 'text' && typeof block.text === 'string')
      .map((block) => block.text)
      .join('')
      .trim();
  // With server-side fallback every billed attempt is in usage.iterations;
  // the top-level counters cover only the attempt that answered.
  const usageParts = Array.isArray(response.usage?.iterations) && response.usage.iterations.length > 0
    ? response.usage.iterations
    : [response.usage ?? {}];
  const prompt = usageParts.reduce((sum, part) => sum + (part?.input_tokens ?? 0), 0);
  const completion = usageParts.reduce((sum, part) => sum + (part?.output_tokens ?? 0), 0);
  return {
    text,
    finishReason: response.stop_reason ?? null,
    usage: { tokensTotal: prompt + completion, tokensPrompt: prompt, tokensCompletion: completion },
  };
}

const LLM_PROVIDERS = [
  {
    name: 'anthropic',
    envKey: 'ANTHROPIC_API_KEY',
    model: () => process.env.ANTHROPIC_MODEL || ANTHROPIC_DEFAULT_MODEL,
    invoke: callAnthropic,
    timeout: 25_000,
  },
  {
    name: 'ollama',
    envKey: 'OLLAMA_API_URL',
    apiUrlFn: (baseUrl) => new URL('/v1/chat/completions', baseUrl).toString(),
    model: () => process.env.OLLAMA_MODEL || 'llama3.1:8b',
    headers: (_key) => {
      const h = { 'Content-Type': 'application/json', 'User-Agent': SERVICE_UA };
      const apiKey = process.env.OLLAMA_API_KEY;
      if (apiKey) h.Authorization = `Bearer ${apiKey}`;
      return h;
    },
    extraBody: { reasoning_effort: 'none' },
    timeout: 25_000,
  },
  // NOTE (#4944): this chain is the brief-prose transport (sole requirer:
  // seed-digest-notifications → brief-llm, pinned to openrouter via an exact
  // allowedProviders list). The brief no longer takes its model from here. It
  // names its own through `opts.modelOverrides` in scripts/lib/brief-llm.mjs,
  // so the entries below are the defaults for every OTHER consumer. A default
  // changed here still has to bump every cache generation fed by it.
  {
    name: 'openrouter',
    envKey: 'OPENROUTER_API_KEY',
    apiUrl: 'https://openrouter.ai/api/v1/chat/completions',
    model: OPENROUTER_DEFAULT_MODEL,
    extraBody: { reasoning: { enabled: false }, provider: OPENROUTER_PROVIDER_ROUTING },
    headers: (key) => ({ 'Authorization': `Bearer ${key}`, 'Content-Type': 'application/json', 'User-Agent': SERVICE_UA }),
    timeout: 20_000,
  },
  {
    name: 'openrouter-free',
    envKey: 'OPENROUTER_API_KEY',
    apiUrl: 'https://openrouter.ai/api/v1/chat/completions',
    model: OPENROUTER_FREE_PRIMARY_MODEL,
    headers: (key) => ({ 'Authorization': `Bearer ${key}`, 'Content-Type': 'application/json', 'User-Agent': SERVICE_UA }),
    extraBody: { reasoning: { enabled: false }, provider: OPENROUTER_PROVIDER_ROUTING },
    timeout: 20_000,
  },
  {
    name: 'openrouter-free-backup',
    envKey: 'OPENROUTER_API_KEY',
    apiUrl: 'https://openrouter.ai/api/v1/chat/completions',
    model: OPENROUTER_FREE_BACKUP_MODEL,
    headers: (key) => ({ 'Authorization': `Bearer ${key}`, 'Content-Type': 'application/json', 'User-Agent': SERVICE_UA }),
    extraBody: { reasoning: { enabled: false }, provider: OPENROUTER_PROVIDER_ROUTING },
    timeout: 20_000,
  },
];

/**
 * Call an LLM using the Ollama and fixed free OpenRouter models.
 *
 * @param {string} systemPrompt
 * @param {string} userPrompt
 * @param {object} [opts]
 * @param {number} [opts.maxTokens=500]
 * @param {number} [opts.temperature=0.3]
 * @param {number} [opts.timeoutMs] - Override per-provider timeout
 * @param {string[]} [opts.allowedProviders] - Optional exact provider allowlist,
 *   tried in the order given. Opt-in providers (anthropic) run only when named here.
 * @param {string[]} [opts.skipProviders] - Optional provider denylist
 * @param {Record<string, string>} [opts.modelOverrides] - Per-provider model override, keyed by provider name
 * @param {string} [opts.stage] - Caller surface tag (unused since the usage telemetry was removed)
 * @returns {Promise<string|null>} Generated text, or null if all providers fail
 */
async function callLLM(systemPrompt, userPrompt, opts = {}) {
  const {
    maxTokens = 500,
    temperature = 0.3,
    timeoutMs,
    allowedProviders,
    skipProviders,
    modelOverrides,
    stage = 'llm-chain',
  } = opts;
  const allowedSet = allowedProviders ? new Set(allowedProviders) : null;
  const skipSet = skipProviders ? new Set(skipProviders) : null;
  // An allowlist is tried in its own order (a routing policy's order is its
  // fallback order); unknown names are ignored, so an empty or unknown list
  // reaches no provider.
  const chain = allowedProviders
    ? [...new Set(allowedProviders)].map((name) => LLM_PROVIDERS.find((p) => p.name === name)).filter(Boolean)
    : LLM_PROVIDERS.filter((p) => !p.optIn);

  for (const provider of chain) {
    if (allowedSet && !allowedSet.has(provider.name)) continue;
    if (skipSet?.has(provider.name)) continue;
    const envVal = process.env[provider.envKey];
    if (!envVal) continue;

    const apiUrl = provider.apiUrlFn ? provider.apiUrlFn(envVal) : provider.apiUrl;
    const model = modelOverrides?.[provider.name]
      ?? (typeof provider.model === 'function' ? provider.model() : provider.model);
    const timeout = timeoutMs ?? provider.timeout;

    try {
      if (provider.invoke) {
        const result = await provider.invoke({
          apiKey: envVal, model, systemPrompt, userPrompt, maxTokens, timeout,
        });
        if (result.finishReason === 'max_tokens') {
          console.warn(`[llm-chain] ${provider.name}: length-limited response, trying next provider`);
          continue;
        }
        if (!result.text) {
          console.warn(`[llm-chain] ${provider.name}: empty response`);
          continue;
        }
        const text = stripReasoningPreamble(result.text);
        console.log(`[llm-chain] ${provider.name} OK (${text.length} chars)`);
        return text;
      }

      const resp = await fetchLlm(apiUrl, {
        method: 'POST',
        headers: provider.headers(envVal),
        body: JSON.stringify({
          model,
          messages: [
            { role: 'system', content: systemPrompt },
            { role: 'user', content: userPrompt },
          ],
          max_tokens: maxTokens,
          temperature,
          ...provider.extraBody,
        }),
        signal: AbortSignal.timeout(timeout),
      }, undefined, stage);

      if (!resp.ok) {
        console.warn(`[llm-chain] ${provider.name} API error: ${resp.status}`);
        continue;
      }

      const json = await resp.json();
      if (json.choices?.[0]?.finish_reason === 'length') {
        console.warn(`[llm-chain] ${provider.name}: length-limited response, trying next provider`);
        continue;
      }

      const rawText = json.choices?.[0]?.message?.content?.trim();
      if (!rawText) {
        console.warn(`[llm-chain] ${provider.name}: empty response`);
        continue;
      }

      const text = stripReasoningPreamble(rawText);
      console.log(`[llm-chain] ${provider.name} OK (${text.length} chars)`);
      return text;
    } catch (err) {
      console.warn(`[llm-chain] ${provider.name} failed: ${err.message}`);
    }
  }

  console.warn('[llm-chain] all providers failed');
  return null;
}

module.exports = { callLLM, stripReasoningPreamble };
