'use strict';

// The free chain, in the order it is tried. This is the only place models are
// chosen: primary, fallback 1, fallback 2.
//
// A model OpenRouter stops serving for free answers HTTP 404 "unavailable for
// free". shared/openrouter-requests.mjs then parks it for six hours, chained
// callers move to the next model, and requests for a delisted primary are sent
// to fallback 1. gpt-oss-20b, minimax-m3, nemotron-3-super and particle-1 have
// all gone this way. To check the current three (nothing schedules this):
// LIVE_OPENROUTER_FREE_MODELS_TESTS=1 node --test tests/openrouter-free-models-live.test.mjs
//
// Probed 2026-12-13 with production prompts and reasoning off:
// - nemotron-3.5-super-vl: 0.4-6s, faithful Korean, valid event JSON.
// - nemotron-3-ultra: 2-8s, good Korean, valid event JSON.
// - gemma-4-26b and 31b: HTTP 429 from Google AI Studio on every try. Gemma
//   stays last so one vendor's outage cannot take out all three.
// Rejected: nemotron-3.5-lightning (answered Korean in English, broke the event
// JSON rules), meta/muse-ember-1.1 (reasoning cannot be disabled).
//
// NVIDIA logs free-endpoint prompts and its API Trial Terms cover trial and
// evaluation use. Accepted for collected public news. Text users type
// (chat-analyst, deduct-situation) skips NVIDIA models: see
// USER_TEXT_EXCLUDED_PROVIDERS in server/_shared/llm.ts. Keep any new user-text
// path off them the same way.
const OPENROUTER_DEFAULT_MODEL = 'nvidia/nemotron-3.5-super-vl:free';
const OPENROUTER_FREE_PRIMARY_MODEL = 'nvidia/nemotron-3-ultra-550b-a55b:free';
const OPENROUTER_FREE_BACKUP_MODEL = 'google/gemma-4-26b-a4b-it:free';
const OPENROUTER_PROVIDER_ROUTING = {
  ignore: ['baidu', 'alibaba', 'deepseek', 'siliconflow', 'streamlake', 'novita'],
  sort: 'throughput',
};

module.exports = {
  OPENROUTER_DEFAULT_MODEL,
  OPENROUTER_FREE_BACKUP_MODEL,
  OPENROUTER_FREE_PRIMARY_MODEL,
  OPENROUTER_PROVIDER_ROUTING,
};
