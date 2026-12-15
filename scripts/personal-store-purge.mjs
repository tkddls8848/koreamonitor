// Removes retired, corrupt and long-dead data from the personal store.
// `node scripts/personal-store-purge.mjs [--dry-run] [--list]` against the
// running server's store; the collector also calls runStorePurge() after a
// full pass. Rules and their limits live in scripts/local/store-purge.mjs.
import path from 'node:path';
import { pathToFileURL } from 'node:url';
import { loadEnvFile, redisCommand } from './_seed-utils.mjs';
import { purgeStore, registryBudgets } from './local/store-purge.mjs';

loadEnvFile(import.meta.url);

// WM_STORE_PURGE=off skips it, =dry-run only reports what it would remove.
export function purgeMode(env = process.env) {
  const value = String(env.WM_STORE_PURGE || 'on').toLowerCase();
  return value === 'off' || value === '0' ? 'off' : value === 'dry-run' ? 'dry-run' : 'on';
}

export async function runStorePurge({ dryRun = false, list = false, log = console.log, env = process.env } = {}) {
  const url = env.UPSTASH_REDIS_REST_URL;
  const token = env.UPSTASH_REDIS_REST_TOKEN;
  if (!url || !token) throw new Error('UPSTASH_REDIS_REST_URL and UPSTASH_REDIS_REST_TOKEN are required');
  const { __testing__ } = await import('../api/health.js');
  const { isAppOwnedRedisKey } = await import('../api/_redis-key-ownership.js');
  const command = async (args) => (await redisCommand(url, token, args, { timeoutMs: 60_000 })).result;
  const result = await purgeStore(command, { dryRun, log, budgets: registryBudgets(__testing__, { isRouteOwned: isAppOwnedRedisKey }) });
  if (list) {
    for (const [kind, entries] of [['orphan', result.plan.orphan], ['invalid', result.plan.invalid], ['too-old', result.plan.tooOld], ['overdue-kept', result.plan.overdue]]) {
      for (const { key, why } of entries) log(`  ${kind}: ${key} (${why})`);
    }
  }
  return result;
}

if (process.argv[1] && pathToFileURL(path.resolve(process.argv[1])).href === import.meta.url) {
  const args = process.argv.slice(2);
  runStorePurge({ dryRun: args.includes('--dry-run'), list: args.includes('--list') })
    .catch((error) => { console.error(error.message); process.exitCode = 1; });
}
