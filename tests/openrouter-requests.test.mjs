import assert from 'node:assert/strict';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test } from 'node:test';
import policy from '../scripts/lib/llm-model-policy.cjs';
import { OPENROUTER_UNAVAILABLE_COOLDOWN_MS, applyResponseCooldown, fetchLlm, openOpenRouterQuota, replacementModel } from '../shared/openrouter-requests.mjs';

const CHAT = 'https://openrouter.ai/api/v1/chat/completions';
const MODEL = 'google/gemma-4-26b-a4b-it:free';
const BACKUP = 'nvidia/nemotron-3.5-super-vl:free';
const message = { role: 'user', content: 'Reply OK.' };
const payload = { model: MODEL, messages: [message] };
const request = (body) => ({ method: 'POST', body: JSON.stringify(body) });

test('forwards a free text completion and refuses paid ids, fallback routing, and add-ons before fetch', async () => {
  const calls = [];
  const transport = async (url, init) => {
    calls.push({ url, init });
    return Response.json({});
  };
  for (const mutation of [
    { model: 'google/gemma-4-26b-a4b-it' },
    { model: 'openrouter/free' },
    { model: MODEL + ':online' },
    { model: 'google/gemma-4-26b-a4b-it:online:free' },
    { models: [MODEL, 'google/gemma-4-26b-a4b-it'] },
    { plugins: [{ id: 'web' }] },
    { web_search_options: {} },
    { tools: [{ type: 'openrouter:web_search' }] },
    { provider: { extra_body: { plugins: [{ id: 'web' }] } } },
    { messages: [{ ...message, content: [{ type: 'file', file: {} }] }] },
  ]) {
    await assert.rejects(fetchLlm(CHAT, request({ ...payload, ...mutation }), transport), /OpenRouter policy/);
  }
  await assert.rejects(fetchLlm('https://openrouter.ai/api/v1/embeddings', request(payload), transport), /OpenRouter policy/);
  await assert.rejects(fetchLlm(CHAT + '?model=paid', request(payload), transport), /OpenRouter policy/);
  await assert.rejects(fetchLlm(CHAT.replace('openrouter.ai', 'www.openrouter.ai'), request(payload), transport), /OpenRouter policy/);
  assert.equal(calls.length, 0);

  const response = await fetchLlm(CHAT, request({ ...payload, stream: true }), transport);
  assert.equal(response.status, 200);
  assert.equal(calls[0].init.redirect, 'error');
  assert.equal(calls.length, 1);
});

test('shares minute and rolling daily attempts and cooldowns across database connections', (t) => {
  const directory = mkdtempSync(join(tmpdir(), 'wm-openrouter-quota-'));
  const filename = join(directory, 'quota.sqlite');
  const minute = 60_000;
  const day = 24 * 60 * minute;
  const initial = 2 * day;
  let now = initial;
  const first = openOpenRouterQuota(filename, () => now);
  const second = openOpenRouterQuota(filename, () => now);
  t.after(() => {
    second.close();
    first.close();
    rmSync(directory, { recursive: true, force: true });
  });

  for (let i = 0; i < 950; i++) {
    const quota = i % 2 ? second : first;
    assert.equal(quota.reserve(i % 2 ? MODEL : BACKUP, i < 600 ? 'news-events' : 'forecasts'), null);
    if (i % 20 === 19) {
      assert.deepEqual(second.reserve(BACKUP), { reason: 'minute-cap', waitMs: minute });
      now += minute;
    }
    if (i === 599) assert.equal(second.reserve(BACKUP, 'news-events')?.reason, 'news-daily-cap');
  }
  assert.equal(first.reserve(BACKUP)?.reason, 'daily-cap');
  now = initial + day - 1;
  assert.deepEqual(second.reserve(MODEL), { reason: 'daily-cap', waitMs: 1 });
  now++;
  assert.equal(second.reserve(MODEL), null);

  first.coolDown(30_000, MODEL);
  assert.equal(second.reserve(MODEL)?.reason, 'model-cooldown');
  assert.equal(second.reserve(BACKUP), null);
  first.coolDown(55_000);
  assert.deepEqual(second.reserve(BACKUP), { reason: 'cooldown', waitMs: 55_000 });
  now += 55_000;
  assert.equal(second.reserve(MODEL), null);
});

test('parks a model that stopped being free, without pausing the others or spending quota on it', async (t) => {
  const directory = mkdtempSync(join(tmpdir(), 'wm-openrouter-quota-'));
  let now = 1_000_000;
  const ledger = openOpenRouterQuota(join(directory, 'quota.sqlite'), () => now);
  t.after(() => {
    ledger.close();
    rmSync(directory, { recursive: true, force: true });
  });
  const lines = [];
  t.mock.method(console, 'warn', (line) => lines.push(line));
  const notFound = (text) => Response.json({ error: { message: text, code: 404 } }, { status: 404 });

  const unrelated = notFound('Not Found');
  await applyResponseCooldown(ledger, BACKUP, unrelated);
  assert.equal(ledger.reserve(BACKUP), null);
  assert.equal(lines.length, 0);

  const gone = notFound('This model is unavailable for free. The paid version is available now');
  await applyResponseCooldown(ledger, MODEL, gone);
  assert.equal(gone.bodyUsed, false, 'the caller still reads the body');
  assert.equal(lines.length, 1);
  assert.match(lines[0], /gemma-4-26b.*no longer available for free/);
  assert.deepEqual(ledger.reserve(MODEL), { reason: 'model-unavailable', waitMs: OPENROUTER_UNAVAILABLE_COOLDOWN_MS });
  assert.equal(ledger.reserve(BACKUP), null);
  now += OPENROUTER_UNAVAILABLE_COOLDOWN_MS;
  assert.equal(ledger.reserve(MODEL), null);
});

test('redirects only a delisted primary, and only to a fallback that still exists', (t) => {
  const directory = mkdtempSync(join(tmpdir(), 'wm-openrouter-quota-'));
  let now = 1_000_000;
  const ledger = openOpenRouterQuota(join(directory, 'quota.sqlite'), () => now);
  t.after(() => {
    ledger.close();
    rmSync(directory, { recursive: true, force: true });
  });
  const { OPENROUTER_DEFAULT_MODEL: primary, OPENROUTER_FREE_PRIMARY_MODEL: first, OPENROUTER_FREE_BACKUP_MODEL: second } = policy;

  ledger.coolDown(30_000, primary);
  assert.equal(replacementModel(ledger, primary), null, 'throttling is not delisting');
  ledger.markUnavailable(primary, OPENROUTER_UNAVAILABLE_COOLDOWN_MS);
  assert.equal(replacementModel(ledger, primary), first);
  ledger.markUnavailable(second, OPENROUTER_UNAVAILABLE_COOLDOWN_MS);
  assert.equal(replacementModel(ledger, second), null, 'other models are never redirected');
  ledger.markUnavailable(first, OPENROUTER_UNAVAILABLE_COOLDOWN_MS);
  assert.equal(replacementModel(ledger, primary), null);
  now += OPENROUTER_UNAVAILABLE_COOLDOWN_MS;
  assert.equal(replacementModel(ledger, primary), null);
});
