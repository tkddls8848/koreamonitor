import { CHROME_UA } from './constants';
import { fetchLlm } from '../../shared/openrouter-requests.mjs';
import { isModelUsable, isProviderAvailable, recordModelFailure, recordModelSuccess } from './llm-health';
import { sanitizeForPrompt } from './llm-sanitize.js';
import {
  ANTHROPIC_MESSAGES_URL,
  anthropicComplete,
  anthropicStream,
  getAnthropicApiKey,
  getAnthropicModel,
  getAnthropicErrorStatus,
} from './llm-anthropic';
import {
  OPENROUTER_DEFAULT_MODEL,
  getLlmAttemptTimeoutMs,
  OPENROUTER_FREE_BACKUP_MODEL,
  OPENROUTER_FREE_PRIMARY_MODEL,
  OPENROUTER_PROVIDER_ROUTING,
} from '../../scripts/_llm-model-timeouts.mjs';

export { getLlmAttemptTimeoutMs } from '../../scripts/_llm-model-timeouts.mjs';

export interface ProviderCredentials {
  apiUrl: string;
  model: string;
  headers: Record<string, string>;
  extraBody?: Record<string, unknown>;
}

const PROVIDER_CHAIN = [
  'anthropic',
  'ollama',
  'openrouter',
  'openrouter-free',
  'openrouter-free-backup',
  'generic',
] as const;

// Providers that are never in the default chain; a caller reaches one only by
// naming it. Empty in the personal fork: anthropic is first in PROVIDER_CHAIN.
const OPT_IN_PROVIDERS = [] as const;

export type LlmProviderName = typeof PROVIDER_CHAIN[number] | typeof OPT_IN_PROVIDERS[number];

/**
 * True only for a provider on the default chain. A surface that takes a
 * provider name from request input must not honour an opt-in name: those
 * providers exist for customer AI routing policies, and reaching one on a
 * caller's say-so would spend the platform's key outside any policy.
 */
export function isDefaultChainProvider(provider: string): boolean {
  return (PROVIDER_CHAIN as readonly string[]).includes(provider);
}

/**
 * A customer's AI routing restriction. When present, `allowedProviders` IS
 * the provider chain, in order: it replaces the caller's default chain and
 * any `provider`/`providerOrder` the caller passed, and an empty or unknown
 * list resolves to no provider at all (the call returns null) rather than to
 * the default chain.
 */
export interface LlmRoutingPolicy {
  allowedProviders: readonly string[];
}

const OPENROUTER_DEFAULT_MODELS = {
  openrouter: OPENROUTER_DEFAULT_MODEL,
  'openrouter-free': OPENROUTER_FREE_PRIMARY_MODEL,
  'openrouter-free-backup': OPENROUTER_FREE_BACKUP_MODEL,
} as const satisfies Partial<Record<LlmProviderName, string>>;

/** The free primary and its two fallbacks, in the order they are tried. */
export const OPENROUTER_CHAIN = ['openrouter', 'openrouter-free', 'openrouter-free-backup'] as const;

export interface ProviderCredentialOverrides {
  model?: string;
  /** OpenRouter only: let reasoning-capable models reason (reasoning profile). Default false — utility calls must not pay reasoning tokens. */
  enableReasoning?: boolean;
}

const OLLAMA_HOST_ALLOWLIST = new Set([
  'localhost', '127.0.0.1', '::1', '[::1]', 'host.docker.internal',
]);

function isLocalDeployment(): boolean {
  const mode = typeof process !== 'undefined' ? (process.env?.LOCAL_API_MODE || '') : '';
  return mode.includes('sidecar') || mode.includes('docker');
}

// OpenRouter provider routing now lives in scripts/_llm-model-timeouts.mjs, next to
// the Flash completion timeout it is inseparable from. It used to be defined HERE
// only, which meant the Railway forecast seeder (which cannot import server/) had the
// timeout but NOT the routing: OpenRouter free-routed its calls to backends 4-7x
// slower than the timeout allowed, and every market_implications run failed. One
// source of truth so a consumer cannot pick up the timeout without the routing.

export function getProviderCredentials(
  provider: string,
  overrides: ProviderCredentialOverrides = {},
): ProviderCredentials | null {
  if (provider === 'anthropic') {
    const apiKey = getAnthropicApiKey();
    if (!apiKey) return null;
    return {
      apiUrl: ANTHROPIC_MESSAGES_URL,
      model: overrides.model || getAnthropicModel(overrides.enableReasoning === true),
      // The SDK authenticates; these headers are never sent by llm.ts.
      headers: {},
    };
  }

  if (provider === 'ollama') {
    const baseUrl = process.env.OLLAMA_API_URL;
    if (!baseUrl) return null;

    if (!isLocalDeployment()) {
      try {
        const hostname = new URL(baseUrl).hostname;
        if (!OLLAMA_HOST_ALLOWLIST.has(hostname)) {
          console.warn(`[llm] Ollama blocked: hostname "${hostname}" not in allowlist`);
          return null;
        }
      } catch {
        return null;
      }
    }

    const headers: Record<string, string> = { 'Content-Type': 'application/json' };
    const apiKey = process.env.OLLAMA_API_KEY;
    if (apiKey) headers.Authorization = `Bearer ${apiKey}`;

    return {
      apiUrl: new URL('/v1/chat/completions', baseUrl).toString(),
      model: overrides.model || process.env.OLLAMA_MODEL || 'llama3.1:8b',
      headers,
      extraBody: { reasoning_effort: 'none' },
    };
  }

  const openRouterDefaultModel = OPENROUTER_DEFAULT_MODELS[provider as keyof typeof OPENROUTER_DEFAULT_MODELS];
  if (typeof openRouterDefaultModel === 'string') {
    const apiKey = process.env.OPENROUTER_API_KEY;
    if (!apiKey) return null;
    return {
      apiUrl: 'https://openrouter.ai/api/v1/chat/completions',
      model: overrides.model || openRouterDefaultModel,
      headers: {
        'Authorization': `Bearer ${apiKey}`,
        'Content-Type': 'application/json',
        'HTTP-Referer': 'https://worldmonitor.app',
        'X-Title': 'World Monitor',
      },
      // Hybrid-reasoning models (DeepSeek V4) reason by default via
      // OpenRouter's normalized `reasoning` param; utility calls must not
      // pay reasoning tokens. The reasoning profile opts back in, letting
      // the model's own default apply. `provider` routing is always sent —
      // the China-provider exclusion is not optional (see the constant).
      extraBody: {
        ...(overrides.enableReasoning ? {} : { reasoning: { enabled: false } }),
        provider: OPENROUTER_PROVIDER_ROUTING,
      },
    };
  }

  // Generic OpenAI-compatible endpoint via LLM_API_URL/LLM_API_KEY/LLM_MODEL
  if (provider === 'generic') {
    const apiUrl = process.env.LLM_API_URL;
    const apiKey = process.env.LLM_API_KEY;
    const model = overrides.model || process.env.LLM_MODEL;
    if (!apiUrl || !apiKey || !model) return null;
    return {
      apiUrl,
      model,
      headers: {
        'Authorization': `Bearer ${apiKey}`,
        'Content-Type': 'application/json',
      },
    };
  }

  return null;
}

/**
 * Read AT MOST ~`cap` characters of a provider error body, then cancel the
 * stream — a large or slow error body must never delay the next-provider
 * fallback (#4966 review). The request's own AbortSignal still bounds a
 * pathological first-chunk stall.
 */
async function readBoundedErrorBody(resp: Response, cap: number): Promise<string> {
  const body = resp.body;
  if (!body) return '';
  const reader = body.getReader();
  const decoder = new TextDecoder();
  let out = '';
  try {
    while (out.length < cap) {
      const { done, value } = await reader.read();
      if (done) break;
      out += decoder.decode(value, { stream: true });
    }
  } catch { /* best-effort diagnostics only */ } finally {
    try { void reader.cancel().catch(() => {}); } catch { /* already closed */ }
  }
  return out.slice(0, cap);
}

export function stripThinkingTags(text: string): string {
  let s = text
    .replace(/<think>[\s\S]*?<\/think>/gi, '')
    .replace(/<\|thinking\|>[\s\S]*?<\|\/thinking\|>/gi, '')
    .replace(/<reasoning>[\s\S]*?<\/reasoning>/gi, '')
    .replace(/<reflection>[\s\S]*?<\/reflection>/gi, '')
    .replace(/<\|begin_of_thought\|>[\s\S]*?<\|end_of_thought\|>/gi, '')
    .trim();

  // Strip unterminated opening tags (no closing tag present)
  s = s
    .replace(/<think>[\s\S]*/gi, '')
    .replace(/<\|thinking\|>[\s\S]*/gi, '')
    .replace(/<reasoning>[\s\S]*/gi, '')
    .replace(/<reflection>[\s\S]*/gi, '')
    .replace(/<\|begin_of_thought\|>[\s\S]*/gi, '')
    .trim();

  return s;
}


// Fixed OpenRouter variants allow recovery from model or output failures. Each
// model is its own validated attempt, so malformed JSON or empty content can
// advance the chain; OpenRouter's random `openrouter/free` router cannot.
// Ollama stays first so self-hosted deployments are untouched.
const PROVIDER_SET = new Set<string>([...PROVIDER_CHAIN, ...OPT_IN_PROVIDERS]);
const OPENROUTER_DEFAULT_ATTEMPT_TIMEOUT_MS = 15_000;
const OPENROUTER_FREE_ATTEMPT_TIMEOUT_MS = 8_000;
const INDEPENDENT_FALLBACK_RESERVE_MS = 5_000;

function isOpenRouterProvider(provider: string): boolean {
  return provider === 'openrouter'
    || provider === 'openrouter-free'
    || provider === 'openrouter-free-backup';
}

export interface LlmCallOptions {
  messages: Array<{ role: string; content: string }>;
  temperature?: number;
  maxTokens?: number;
  timeoutMs?: number;
  provider?: string;
  // Optional overrides. When omitted, the historic provider chain and default
  // provider models remain unchanged for all existing callers.
  providerOrder?: string[];
  modelOverrides?: Partial<Record<LlmProviderName, string>>;
  stripThinkingTags?: boolean;
  validate?: (content: string) => boolean;
  /** Optional text to append to the system message (index 0). Appended as \n\n---\n\n<systemAppend>. No-op if no system message at index 0. */
  systemAppend?: string;
  /** Caller surface tag (e.g. 'classify-event'). Unused since the usage telemetry was removed; kept so callers need no change. */
  stage?: string;
  /** Let reasoning-capable OpenRouter models reason. Set by the reasoning profile; utility calls stay reasoning-off. */
  enableReasoning?: boolean;
  /**
   * Treat provider-reported token-limit completions as failed attempts and
   * continue the configured provider chain. Defaults off so existing callers
   * retain the historic first-non-empty-completion behavior.
   */
  retryOnLengthLimit?: boolean;
  /** Customer AI routing restriction; see LlmRoutingPolicy. Null/undefined = unrestricted. */
  routingPolicy?: LlmRoutingPolicy | null;
}

export interface LlmCallResult {
  content: string;
  model: string;
  provider: string;
  tokens: number;
  /** Provider-reported completion status; null when the provider omits it. */
  finishReason: string | null;
}

const TOKEN_LIMIT_FINISH_REASONS = new Set([
  'length',
  'max_tokens',
  'max_output_tokens',
]);

const KNOWN_NON_LIMIT_FINISH_REASONS = new Set([
  'stop',
  'end_turn',
  'tool_calls',
  'function_call',
  'content_filter',
  'safety',
  'recitation',
  'blocklist',
  'prohibited_content',
  'spii',
  'malformed_function_call',
  'image_safety',
  'refusal',
]);

function normalizeFinishReason(finishReason: string | null): string | null {
  if (typeof finishReason !== 'string') return null;
  const normalized = finishReason.trim().toLowerCase().replace(/[\s-]+/g, '_');
  return normalized || null;
}

function isLengthLimitedCompletion(
  finishReason: string | null,
  completionTokens: number,
  maxTokens: number,
): boolean {
  const normalized = normalizeFinishReason(finishReason);
  if (normalized && TOKEN_LIMIT_FINISH_REASONS.has(normalized)) return true;
  if (completionTokens < maxTokens) return false;
  return normalized === null || !KNOWN_NON_LIMIT_FINISH_REASONS.has(normalized);
}

function uniqueKnownProviders(providers: readonly string[]): string[] {
  const seen = new Set<string>();
  const out: string[] = [];
  for (const provider of providers) {
    if (!PROVIDER_SET.has(provider) || seen.has(provider)) continue;
    seen.add(provider);
    out.push(provider);
  }
  return out;
}

export function resolveProviderChain(opts: {
  forcedProvider?: string;
  providerOrder?: string[];
  routingPolicy?: LlmRoutingPolicy | null;
}): string[] {
  if (opts.routingPolicy) {
    // Fail closed: never widen to the default chain.
    const allowed = uniqueKnownProviders(opts.routingPolicy.allowedProviders);
    if (opts.forcedProvider && allowed.includes(opts.forcedProvider)) return [opts.forcedProvider];
    return allowed;
  }
  if (opts.forcedProvider) return [opts.forcedProvider];
  if (!Array.isArray(opts.providerOrder) || opts.providerOrder.length === 0) {
    return [...PROVIDER_CHAIN];
  }

  const providers = uniqueKnownProviders(opts.providerOrder);
  return providers.length > 0 ? providers : [...PROVIDER_CHAIN];
}

// The reasoning profile carries text users type (chat-analyst, deduct-situation).
// NVIDIA logs prompts sent to its free models and its trial terms cover
// evaluation use (#8570), so these fallbacks skip every NVIDIA model. An operator
// who names one in LLM_REASONING_PROVIDER still gets it.
const USER_TEXT_EXCLUDED_PROVIDERS: readonly LlmProviderName[] = OPENROUTER_CHAIN
  .filter((name) => OPENROUTER_DEFAULT_MODELS[name].startsWith('nvidia/'));

function fallbackProviders(provider: LlmProviderName, excluded: readonly LlmProviderName[]): LlmProviderName[] {
  return PROVIDER_CHAIN.filter((p) => p !== provider && !excluded.includes(p));
}

function callLlmProfile(
  opts: Omit<LlmCallOptions, 'providerOrder' | 'modelOverrides'>,
  providerEnv: string,
  modelEnv: string,
  defaultProvider: LlmProviderName,
  excluded: readonly LlmProviderName[] = [],
): Promise<LlmCallResult | null> {
  const envProvider = process.env[providerEnv];
  const provider = (envProvider && PROVIDER_SET.has(envProvider) ? envProvider : (() => {
    if (envProvider) console.warn(`[llm] ${providerEnv}="${envProvider}" is not a known provider; falling back to "${defaultProvider}"`);
    return defaultProvider;
  })()) as LlmProviderName;
  const model = process.env[modelEnv];
  const remaining = fallbackProviders(provider, excluded);
  return callLlm({
    ...opts,
    providerOrder: [provider, ...remaining],
    modelOverrides: model ? { [provider]: model } as Partial<Record<LlmProviderName, string>> : undefined,
  });
}

/** Cheap/fast model for extraction and parsing tasks. Configurable via LLM_TOOL_PROVIDER / LLM_TOOL_MODEL. */
export const callLlmTool = (opts: Omit<LlmCallOptions, 'providerOrder' | 'modelOverrides'>) =>
  callLlmProfile(opts, 'LLM_TOOL_PROVIDER', 'LLM_TOOL_MODEL', 'anthropic');

/**
 * Powerful model for synthesis and reasoning tasks. Configurable via
 * LLM_REASONING_PROVIDER / LLM_REASONING_MODEL. Reasoning is ON by default,
 * but a caller may pass `enableReasoning: false` to use the same
 * high-quality model with reasoning DISABLED — required for short-output
 * stages (a 2–3 sentence brief blurb) where an actual reasoning model
 * (e.g. deepseek-v4-pro) would otherwise spend its whole small max_tokens
 * budget on hidden reasoning tokens and return empty content (#4983).
 */
export const callLlmReasoning = (opts: Omit<LlmCallOptions, 'providerOrder' | 'modelOverrides'>) =>
  callLlmProfile({ enableReasoning: true, ...opts }, 'LLM_REASONING_PROVIDER', 'LLM_REASONING_MODEL', 'anthropic', USER_TEXT_EXCLUDED_PROVIDERS);

// enableReasoning defaults to ON here (the stream is the reasoning profile);
// a caller with a small max_tokens budget opts out, as callLlmReasoning
// callers do (#4983, #9195): a hybrid-reasoning model otherwise spends the
// whole budget on hidden reasoning and streams nothing.
export type LlmStreamOptions = Omit<LlmCallOptions, 'stripThinkingTags' | 'validate' | 'providerOrder' | 'modelOverrides' | 'provider' | 'retryOnLengthLimit'> & {
  /** When fired, aborts the active provider fetch and stops the stream. */
  signal?: AbortSignal;
  /**
   * Called when a provider answers a completion request with HTTP success,
   * i.e. it has taken on billable work even if no answer content follows.
   */
  onProviderAccepted?: () => void;
};

/**
 * Streaming variant of callLlmReasoning.
 * Returns a ReadableStream that emits SSE lines:
 *   data: {"delta":"..."}  — one per content chunk
 *   data: {"done":true}    — terminal event
 * Returns null if no provider is available.
 */
export function callLlmReasoningStream(opts: LlmStreamOptions): ReadableStream<Uint8Array> {
  const envProvider = process.env.LLM_REASONING_PROVIDER;
  const provider = (envProvider && PROVIDER_SET.has(envProvider) ? envProvider : 'anthropic') as LlmProviderName;
  const model = process.env.LLM_REASONING_MODEL;
  const remaining = fallbackProviders(provider, USER_TEXT_EXCLUDED_PROVIDERS);
  const providerOrder = opts.routingPolicy
    ? resolveProviderChain({ routingPolicy: opts.routingPolicy })
    : [provider, ...remaining];
  const modelOverrides = model && !opts.routingPolicy
    ? { [provider]: model } as Partial<Record<LlmProviderName, string>>
    : undefined;

  const {
    messages: rawMessages,
    temperature = 0.3,
    maxTokens = 600,
    timeoutMs = 90_000,
    systemAppend,
    signal: clientSignal,
    onProviderAccepted,
    enableReasoning = true,
  } = opts;

  let messages = rawMessages;
  const firstMsg = messages[0];
  if (systemAppend && firstMsg?.role === 'system') {
    const sanitized = sanitizeForPrompt(systemAppend);
    if (sanitized) {
      messages = [
        { role: 'system', content: `${firstMsg.content}\n\n---\n\n${sanitized}` },
        ...messages.slice(1),
      ];
    }
  }

  const enc = new TextEncoder();
  let activeController: AbortController | null = null;
  let streamClosed = false;
  return new ReadableStream<Uint8Array>({
    async start(controller) {
      const emit = (obj: Record<string, unknown>) => {
        if (streamClosed) return;
        controller.enqueue(enc.encode(`data: ${JSON.stringify(obj)}\n\n`));
      };
      const closeStream = () => {
        if (streamClosed) return;
        streamClosed = true;
        controller.close();
      };

      for (const providerName of providerOrder) {
        if (streamClosed) break;

        const creds = getProviderCredentials(providerName, {
          model: modelOverrides?.[providerName as LlmProviderName],
          // Streaming variant of callLlmReasoning — the reasoning profile opts in
          // unless the caller's budget cannot carry hidden reasoning.
          enableReasoning,
        });
        if (!creds) continue;

        // Model gate first: it is synchronous, so a quarantined model costs
        // neither a completion request nor an origin probe.
        if (!isModelUsable(creds.apiUrl, creds.model)) {
          console.warn(`[llm-stream:${providerName}] Model ${creds.model} quarantined, skipping`);
          continue;
        }

        if (!(await isProviderAvailable(creds.apiUrl))) {
          console.warn(`[llm-stream:${providerName}] Offline, skipping`);
          continue;
        }

        // Per-fetch abort controller merges client signal + per-request timeout
        activeController = new AbortController();
        const timeoutId = setTimeout(() => activeController?.abort(), timeoutMs);
        if (clientSignal?.aborted) { clearTimeout(timeoutId); break; }
        clientSignal?.addEventListener('abort', () => activeController?.abort(), { once: true });

        let hasContent = false;
        try {
          if (providerName === 'anthropic') {
            for await (const delta of anthropicStream({
              apiKey: getAnthropicApiKey() ?? '',
              model: creds.model,
              messages,
              maxTokens,
              effort: 'medium',
              signal: activeController.signal,
              onAccepted: () => {
                recordModelSuccess(creds.apiUrl, creds.model);
                onProviderAccepted?.();
              },
            })) {
              if (streamClosed) break;
              hasContent = true;
              emit({ delta });
            }
            clearTimeout(timeoutId);
            if (hasContent) {
              emit({ done: true });
              closeStream();
              return;
            }
            continue;
          }

          const resp = await fetchLlm(creds.apiUrl, {
            method: 'POST',
            headers: { ...creds.headers, 'User-Agent': CHROME_UA },
            body: JSON.stringify({
              ...creds.extraBody,
              model: creds.model,
              messages,
              temperature,
              max_tokens: maxTokens,
              stream: true,
            }),
            signal: activeController.signal,
          }, undefined, opts.stage ?? 'llm-stream');
          // Timeout stays active — it must bound the streaming body read, not just the connection

          if (resp.ok) {
            // HTTP success proves the provider accepted this model even if the
            // application later rejects, strips, or cannot read the payload.
            recordModelSuccess(creds.apiUrl, creds.model);
            onProviderAccepted?.();
          }

          if (!resp.ok || !resp.body) {
            const errBody = await readBoundedErrorBody(resp, 300).catch(() => '');
            clearTimeout(timeoutId);
            console.warn(`[llm-stream:${providerName}] HTTP ${resp.status} model=${creds.model} body=${errBody}`);
            // The body already told us whether the MODEL was rejected; feeding
            // it back is what stops the next request re-sending the prompt.
            recordModelFailure(creds.apiUrl, creds.model, resp.status, errBody);
            continue;
          }

          const reader = resp.body.getReader();
          const decoder = new TextDecoder();
          let buf = '';
          let providerDone = false;

          while (!streamClosed && !providerDone) {
            const { done, value } = await reader.read();
            if (done) break;
            buf += decoder.decode(value, { stream: true });
            const lines = buf.split('\n');
            buf = lines.pop() ?? '';
            for (const line of lines) {
              if (!line.startsWith('data: ')) continue;
              const payload = line.slice(6).trim();
              if (payload === '[DONE]') { providerDone = true; break; }
              try {
                const chunk = JSON.parse(payload) as {
                  choices?: Array<{ delta?: { content?: string }; finish_reason?: string }>;
                };
                const delta = chunk.choices?.[0]?.delta?.content;
                if (delta) {
                  hasContent = true;
                  emit({ delta });
                }
              } catch { /* malformed chunk — skip */ }
            }
          }
          clearTimeout(timeoutId);

          if (hasContent) {
            emit({ done: true });
            closeStream();
            return;
          }
        } catch (err) {
          // sentry-coverage-ok: provider failures are expected fallback signals;
          // the chain continues with the next provider.
          clearTimeout(timeoutId);
          if (hasContent) {
            // Partial stream — close without done so the client sees it as truncated, not success
            closeStream();
            return;
          }
          if (streamClosed) return;
          console.warn(`[llm-stream:${providerName}] ${(err as Error).message}`);
          const apiError = providerName === 'anthropic' ? getAnthropicErrorStatus(err) : null;
          if (apiError) {
            recordModelFailure(creds.apiUrl, creds.model, apiError.status, apiError.body);
          }
        }
      }

      if (!streamClosed) {
        emit({ error: 'llm_unavailable' });
      }
      closeStream();
    },
    cancel() {
      // Client disconnected — abort the active provider fetch immediately
      streamClosed = true;
      activeController?.abort();
    },
  });
}

export async function callLlm(opts: LlmCallOptions): Promise<LlmCallResult | null> {
  const {
    messages: rawMessages,
    temperature = 0.3,
    maxTokens = 1500,
    timeoutMs = 25_000,
    provider: requestedProvider,
    providerOrder,
    modelOverrides,
    stripThinkingTags: shouldStrip = true,
    validate,
    systemAppend,
    enableReasoning = false,
    retryOnLengthLimit = false,
  } = opts;

  let messages = rawMessages;
  const firstMsg = messages[0];
  if (systemAppend && firstMsg && firstMsg.role === 'system') {
    const sanitized = sanitizeForPrompt(systemAppend);
    if (sanitized) {
      messages = [
        { role: 'system', content: `${firstMsg.content}\n\n---\n\n${sanitized}` },
        ...messages.slice(1),
      ];
    }
  }

  const providers = resolveProviderChain({ forcedProvider: requestedProvider, providerOrder, routingPolicy: opts.routingPolicy });
  // A forced provider means "this one, no fallback" only when it actually is
  // the chain; a routing policy that ignored it keeps its own fallback order.
  const forcedProvider = requestedProvider && providers.length === 1 && providers[0] === requestedProvider
    ? requestedProvider
    : undefined;
  const deadlineAt = Date.now() + Math.max(1, timeoutMs);
  let skipRemainingOpenRouter = false;

  for (let providerIndex = 0; providerIndex < providers.length; providerIndex += 1) {
    const providerName = providers[providerIndex]!;
    if (skipRemainingOpenRouter && isOpenRouterProvider(providerName)) continue;

    const creds = getProviderCredentials(providerName, {
      model: modelOverrides?.[providerName as LlmProviderName],
      enableReasoning,
    });
    if (!creds) {
      if (forcedProvider) return null;
      continue;
    }

    // Model gate: skip a model the provider has already rejected. Runs before
    // the reachability probe because it is synchronous and network-free.
    if (!isModelUsable(creds.apiUrl, creds.model)) {
      console.warn(`[llm:${providerName}] Model ${creds.model} quarantined, skipping`);
      if (forcedProvider) return null;
      continue;
    }

    // Health gate: skip provider if endpoint is unreachable
    if (!(await isProviderAvailable(creds.apiUrl))) {
      console.warn(`[llm:${providerName}] Offline, skipping`);
      if (forcedProvider) return null;
      continue;
    }

    const remainingMs = deadlineAt - Date.now();
    if (remainingMs <= 0) break;

    // Keep one independent provider reachable inside the caller's wall-clock
    // budget. The fixed free models share OpenRouter's control plane, so a
    // stalled OpenRouter completion must not consume the next origin's reserve.
    const hasIndependentFallback = isOpenRouterProvider(providerName)
      && providers.slice(providerIndex + 1).some((laterProvider) => {
        const laterCreds = getProviderCredentials(laterProvider, {
          model: modelOverrides?.[laterProvider as LlmProviderName],
          enableReasoning,
        });
        return laterCreds !== null
          && new URL(laterCreds.apiUrl).origin !== new URL(creds.apiUrl).origin;
      });
    const reservedMs = hasIndependentFallback
      ? Math.min(INDEPENDENT_FALLBACK_RESERVE_MS, Math.max(0, remainingMs - 1))
      : 0;
    const availableAttemptMs = remainingMs - reservedMs;
    if (availableAttemptMs <= 0) continue;

    const modelAttemptMs = getLlmAttemptTimeoutMs(creds.model, timeoutMs);
    const providerAttemptCapMs = providerName === 'openrouter' ? OPENROUTER_DEFAULT_ATTEMPT_TIMEOUT_MS
      : isOpenRouterProvider(providerName) ? OPENROUTER_FREE_ATTEMPT_TIMEOUT_MS
      : modelAttemptMs;
    const attemptTimeoutMs = Math.max(1, Math.min(
      modelAttemptMs,
      providerAttemptCapMs,
      availableAttemptMs,
    ));

    try {
      let completion: { rawContent: string; finishReason: string | null; tokensExtra: { tokensTotal: number; tokensPrompt: number; tokensCompletion: number } };
      if (providerName === 'anthropic') {
        const result = await anthropicComplete({
          apiKey: getAnthropicApiKey() ?? '',
          model: creds.model,
          messages,
          maxTokens,
          effort: enableReasoning ? 'medium' : 'low',
          timeoutMs: attemptTimeoutMs,
        });
        recordModelSuccess(creds.apiUrl, creds.model);
        completion = {
          rawContent: result.content,
          finishReason: result.finishReason,
          tokensExtra: {
            tokensTotal: result.promptTokens + result.completionTokens,
            tokensPrompt: result.promptTokens,
            tokensCompletion: result.completionTokens,
          },
        };
      } else {
        const resp = await fetchLlm(creds.apiUrl, {
          method: 'POST',
          headers: { ...creds.headers, 'User-Agent': CHROME_UA },
          body: JSON.stringify({
            ...creds.extraBody,
            model: creds.model,
            messages,
            temperature,
            max_tokens: maxTokens,
          }),
          // #5246: DeepSeek V4 Flash is bimodal — healthy calls finish near 2s,
          // while stalled calls hang to the old 25s clamp. Cut only this model's
          // dead tail so the existing provider chain can reach its fallback.
          signal: AbortSignal.timeout(attemptTimeoutMs),
        }, undefined, opts.stage ?? 'llm');

        if (!resp.ok) {
          // Log a bounded body slice (like the stream path already does) —
          // region-403s and provider errors are undiagnosable from the
          // status code alone (#4944 U7). Bounded READ, not just bounded
          // log: never consume a huge/slow error body before falling back.
          const errBody = await readBoundedErrorBody(resp, 300).catch(() => '');
          console.warn(`[llm:${providerName}] HTTP ${resp.status} model=${creds.model} body=${errBody}`);
          // The body already told us whether the MODEL was rejected; feeding it
          // back is what stops the next request re-sending the prompt.
          recordModelFailure(creds.apiUrl, creds.model, resp.status, errBody);
          if (forcedProvider) return null;
          continue;
        }

        // Provider acceptance is the model-health signal. Output validation,
        // token limits, and content policy are separate application concerns.
        recordModelSuccess(creds.apiUrl, creds.model);

        const data = (await resp.json()) as {
          choices?: Array<{ message?: { content?: string }; finish_reason?: string | null }>;
          usage?: { total_tokens?: number; prompt_tokens?: number; completion_tokens?: number };
        };
        const tokensExtra = {
          tokensTotal: data.usage?.total_tokens ?? 0,
          tokensPrompt: data.usage?.prompt_tokens ?? 0,
          tokensCompletion: data.usage?.completion_tokens ?? 0,
        };

        const finishReason = typeof data.choices?.[0]?.finish_reason === 'string'
          ? data.choices[0].finish_reason
          : null;
        completion = {
          rawContent: data.choices?.[0]?.message?.content?.trim() || '',
          finishReason,
          tokensExtra,
        };
      }
      const { finishReason, tokensExtra } = completion;
      const tokens = tokensExtra.tokensTotal;
      if (retryOnLengthLimit && isLengthLimitedCompletion(
        finishReason,
        tokensExtra.tokensCompletion,
        maxTokens,
      )) {
        console.warn(`[llm:${providerName}] Token-limited completion, trying next`);
        if (forcedProvider) return null;
        continue;
      }

      let content = completion.rawContent;
      if (!content) {
        if (forcedProvider) return null;
        continue;
      }

      if (shouldStrip) {
        content = stripThinkingTags(content);
        if (!content) {
          if (forcedProvider) return null;
          continue;
        }
      }

      // Strip markdown code fences (e.g. ```json ... ```) that some models add
      content = content.replace(/^```(?:\w+)?\s*/m, '').replace(/\s*```\s*$/m, '').trim();

      if (validate && !validate(content)) {
        console.warn(`[llm:${providerName}] validate() rejected response, trying next`);
        if (forcedProvider) return null;
        continue;
      }

      return { content, model: creds.model, provider: providerName, tokens, finishReason };
    } catch (err) {
      // sentry-coverage-ok: provider failures are expected fallback signals;
      // the chain continues with the next provider.
      const name = (err as Error).name;
      console.warn(`[llm:${providerName}] ${(err as Error).message}`);
      const timedOut = name === 'TimeoutError' || name === 'AbortError' || name === 'APIConnectionTimeoutError';
      const apiError = providerName === 'anthropic' ? getAnthropicErrorStatus(err) : null;
      if (apiError) {
        recordModelFailure(creds.apiUrl, creds.model, apiError.status, apiError.body);
      }
      if (timedOut && hasIndependentFallback) {
        skipRemainingOpenRouter = true;
      }
      if (forcedProvider) return null;
    }
  }

  return null;
}
