// Removes data from the personal store that nothing reads, cannot be read, or
// has outlived its source. Pure rules plus one runner; the runner talks to the
// store only through `command(['SCAN', ...])`-style calls, so it works over the
// loopback REST endpoint and against the in-memory engine in tests.
//
// Deleting is opt-in by rule. A key the rules do not name is never touched:
//   orphan   a key family whose producer and readers were removed from the code
//   invalid  a value that starts like JSON but does not parse, or that claims
//            to have been fetched in the future
//   too-old  a data key (registered in api/health.js, or enveloped with its own
//            content budget) whose last successful fetch / newest item is
//            older than HARD_LIMIT_FACTOR times its documented freshness
//            budget. A registered key health treats as required is only
//            reported (`overdue`): deleting it would turn a stale warning into
//            a critical EMPTY. An optional one is dropped together with its
//            seed-meta and activation marker, so health reads it as never
//            published (no data), not as a dataset that ran once and died.
// History archives, collector state, counters and the owner's records are
// protected from the invalid and too-old rules. Orphan families are matched
// first: the retired features' own archives and bookkeeping go with them.

export const HARD_LIMIT_FACTOR = 3;
const MIN_MS = 60_000;
const FUTURE_FETCH_SLACK_MS = 24 * 60 * MIN_MS;
// An annual release is dated by its period end (UNHCR 2026 carries 2026-12-31 in
// December), so a newest item is impossible only when it is over a year ahead.
const FUTURE_ITEM_SLACK_MS = 400 * 24 * 60 * MIN_MS;
const SEED_PREFIXES = '(?:meta|activated|completion|baseline)';

/** Escape a literal key prefix for use inside a RegExp. */
const lit = (text) => text.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');

// One family per removed feature. `data` is the data-key prefix; every seed-*
// bookkeeping key for the same dataset goes with it. tests/personal-store-purge
// proves that no code outside this file still names these families.
const ORPHAN_FAMILIES = [
  { id: 'resilience-history', why: 'Country Resilience Index retired', data: 'resilience:history:' },
  { id: 'submarine-cables', why: 'cables layer removed', data: 'infrastructure:submarine-cables' },
  { id: 'wb-external-debt', why: 'external-debt feed retired with the Resilience Index', data: 'economic:wb-external-debt' },
  { id: 'fossil-electricity-share', why: 'resilience input with no reader', data: 'resilience:fossil-electricity-share' },
  { id: 'education-attainment', why: 'resilience input with no reader', data: 'resilience:education-attainment' },
  { id: 'sp500-constituents', why: 'US equity tools removed', data: 'market:sp500-constituents' },
  { id: 'market-breadth-history', why: 'market breadth removed', data: 'market:breadth-history' },
  { id: 'consumer-prices', why: 'consumer-price panel removed', data: 'consumer-prices:' },
  { id: 'toronto-safety', why: 'Canada local feeds removed', data: 'safety:toronto-' },
  { id: 'grid-disruption-clock', why: 'grid clock seeder removed', data: 'infra:grid-disruption-clock' },
  { id: 'statcan-wds', why: 'Canada local feeds removed', data: 'economic:statcan-wds' },
  { id: 'border-frontex', why: 'Frontex workbook gone upstream', data: 'displacement:border-frontex' },
  { id: 'idmc-idu', why: 'IDMC export blocked upstream', data: 'displacement:idmc-idu' },
  { id: 'food-amman', why: 'Amman prices dead upstream', data: 'economic:food-prices:amman' },
  { id: 'food-amman-meta', why: 'Amman prices dead upstream', data: 'economic:food-prices-amman' },
  { id: 'food-makstat', why: 'MakStat dead upstream', data: 'economic:food-prices:makstat' },
  { id: 'food-makstat-meta', why: 'MakStat dead upstream', data: 'economic:food-prices-makstat' },
  { id: 'energy-cammesa', why: 'CAMMESA dead upstream', data: 'energy:regional:cammesa' },
  { id: 'energy-cammesa-meta', why: 'CAMMESA dead upstream', data: 'energy:regional-cammesa' },
  { id: 'energy-mem', why: 'MEM Guatemala dead upstream', data: 'energy:regional:mem' },
  { id: 'energy-mem-meta', why: 'MEM Guatemala dead upstream', data: 'energy:regional-mem' },
  { id: 'energy-npa', why: 'NPA Ghana dead upstream', data: 'energy:regional:npa' },
  { id: 'energy-npa-meta', why: 'NPA Ghana dead upstream', data: 'energy:regional-npa' },
  { id: 'energy-zera', why: 'ZERA Zimbabwe dead upstream', data: 'energy:regional:zera' },
  { id: 'energy-zera-meta', why: 'ZERA Zimbabwe dead upstream', data: 'energy:regional-zera' },
];

export const ORPHAN_RULES = ORPHAN_FAMILIES.map(({ id, why, data }) => ({
  id,
  why,
  data,
  pattern: new RegExp(`^(?:${lit(data)}|seed-${SEED_PREFIXES}:${lit(data)})`),
}));

// Never deleted by any rule: archives that change mode and movers compare
// against, collector state, counters, queues and the owner's own records.
export const PROTECTED_PATTERNS = [
  /^korea:stats:/, // regional statistics: kept for good, refreshed only when read
  /^world:lens/, // lens history lives inside world:lenses:v1; stocks hold the daily-close ledger
  /^economic:no2-activity:/, // NO2 series
  /^history:country:/, // country history
  /^risk:scores:history/,
  /^intelligence:(snapshot|regime-history|pizzint)/,
  /^intel-history:/,
  /^forecast:/, // predictions, bets, evidence, calibration archives
  /^story:/,
  /^world-overview:snapshot/,
  /(^|:)[a-z-]*history(:|$)/,
  /^trust:/,
  /^health:(?:failure-log|incident-alerts|verdict|rollout-deadline|china-coverage)/, // health bookkeeping, not datasets
  /^digest:/,
  /^brief:/,
  /^wm:/,
  /^scenario/,
  /^seed-(?:lock|meta|activated|completion|baseline|routes):/,
  /^bundle:/,
  /ledger|quota|counter|outbox/,
];

export const isProtected = (key) => PROTECTED_PATTERNS.some((re) => re.test(key));

export function orphanRule(key) {
  return ORPHAN_RULES.find((rule) => rule.pattern.test(key)) ?? null;
}

function parseJson(raw) {
  try { return JSON.parse(raw); } catch { return undefined; }
}

const looksStructured = (raw) => typeof raw === 'string' && /^\s*[[{]/.test(raw);

/**
 * `now` is epoch ms. `value` is the raw stored string (undefined for other
 * types or when the caller did not read it). Returns a verdict or null.
 */
export function invalidReason(raw, now) {
  if (typeof raw !== 'string') return null;
  if (!looksStructured(raw)) return null;
  const parsed = parseJson(raw);
  if (parsed === undefined) return 'unparseable JSON';
  const seed = parsed && typeof parsed === 'object' ? parsed._seed : null;
  if (seed && typeof seed.fetchedAt === 'number' && seed.fetchedAt > now + FUTURE_FETCH_SLACK_MS) return 'fetched in the future';
  if (seed && typeof seed.newestItemAt === 'number' && seed.newestItemAt > now + FUTURE_ITEM_SLACK_MS) return 'newest item in the future';
  return null;
}

/** Epoch ms of the last successful fetch recorded in a seed-meta value, or null. */
export function metaFetchedAt(rawMeta) {
  const meta = parseJson(rawMeta);
  const at = meta && typeof meta === 'object' ? (meta._seed?.fetchedAt ?? meta.fetchedAt) : null;
  return typeof at === 'number' && Number.isFinite(at) ? at : null;
}

/**
 * The hard-limit verdict for one enveloped value, or null when it is within
 * limits or cannot be dated (an undatable value is kept and listed).
 */
export function staleReason(raw, now, { metaAt = null, maxStaleMin = null, factor = HARD_LIMIT_FACTOR } = {}) {
  const parsed = looksStructured(raw) ? parseJson(raw) : undefined;
  const seed = parsed && typeof parsed === 'object' ? parsed._seed : null;
  if (seed && typeof seed.maxContentAgeMin === 'number' && typeof seed.newestItemAt === 'number') {
    const ageMin = (now - seed.newestItemAt) / MIN_MS;
    if (ageMin > factor * seed.maxContentAgeMin) {
      return `newest item ${Math.round(ageMin / 1440)}d old, budget ${Math.round(seed.maxContentAgeMin / 1440)}d x${factor}`;
    }
  }
  if (typeof maxStaleMin === 'number' && maxStaleMin > 0) {
    const fetchedAt = Math.max(metaAt ?? 0, typeof seed?.fetchedAt === 'number' ? seed.fetchedAt : 0);
    if (fetchedAt > 0) {
      const ageMin = (now - fetchedAt) / MIN_MS;
      if (ageMin > factor * maxStaleMin) return `last fetched ${Math.round(ageMin / 1440)}d ago, budget ${Math.round(maxStaleMin / 1440 * 10) / 10}d x${factor}`;
    }
  }
  return null;
}

/**
 * Data key -> seed-meta key and freshness budget, from the health registries
 * (`__testing__` of api/health.js). Keys that end in ':' or are not plain
 * strings name a family, not one value, and are skipped, as are keys a Vercel-
 * style route owns (`isRouteOwned`), which exist only while requests refresh them.
 */
export function registryBudgets({ BOOTSTRAP_KEYS, STANDALONE_KEYS, SEED_META, ON_DEMAND_KEYS = new Set() }, { isRouteOwned = () => false } = {}) {
  const budgets = new Map();
  for (const [name, dataKey] of Object.entries({ ...BOOTSTRAP_KEYS, ...STANDALONE_KEYS })) {
    const meta = SEED_META[name];
    if (typeof dataKey !== 'string' || dataKey.endsWith(':') || !meta?.key || typeof meta.maxStaleMin !== 'number') continue;
    // A key an RPC route writes on request is absent between requests by design.
    if (isRouteOwned(dataKey) || isRouteOwned(meta.key)) continue;
    budgets.set(dataKey, {
      metaKey: meta.key,
      maxStaleMin: meta.maxStaleMin,
      activationKey: meta.activationKey ?? null,
      // Mirrors health's own on-demand test: it softens an absent key only when no first-publication wait is configured.
      optional: ON_DEMAND_KEYS.has(name) && meta.firstPublicationMaxWaitMin == null,
    });
  }
  return budgets;
}

async function scanAll(command) {
  const keys = [];
  let cursor = '0';
  do {
    const [next, batch] = await command(['SCAN', cursor, 'COUNT', '1000']);
    keys.push(...batch);
    cursor = String(next);
  } while (cursor !== '0');
  return [...new Set(keys)];
}

async function mapLimit(items, limit, fn) {
  const results = new Array(items.length);
  let next = 0;
  await Promise.all(Array.from({ length: Math.min(limit, items.length) }, async () => {
    while (next < items.length) {
      const index = next++;
      results[index] = await fn(items[index], index);
    }
  }));
  return results;
}

/**
 * An optional dataset whose value is already gone (it expired, or an earlier
 * purge dropped it) but whose stamps remain still reads as "ran once and died"
 * to health. Once its last fetch is past the hard limit, clear the stamps too.
 */
async function planDroppedDatasets(command, plan, { now, budgets, factor }) {
  const planned = new Set(plan.tooOld.flatMap((entry) => [entry.key, ...(entry.companions ?? [])]));
  for (const [dataKey, budget] of budgets) {
    if (!budget.optional || isProtected(dataKey) || planned.has(budget.metaKey)) continue;
    let metaRaw;
    try {
      if (Number(await command(['EXISTS', dataKey])) > 0) continue;
      metaRaw = await command(['GET', budget.metaKey]);
    } catch (error) {
      plan.unreadable.push({ key: budget.metaKey, why: error.message });
      continue;
    }
    const at = metaFetchedAt(metaRaw);
    if (at === null || (now - at) / MIN_MS <= factor * budget.maxStaleMin) continue;
    plan.tooOld.push({
      key: budget.metaKey,
      why: `value already gone; last fetched ${Math.round((now - at) / 86_400_000)}d ago, budget ${Math.round(budget.maxStaleMin / 1440 * 10) / 10}d x${factor}`,
      raw: metaRaw,
      companions: budget.activationKey ? [budget.activationKey] : [],
    });
  }
}

/**
 * Classify every key and return the plan. Reads values only for keys that no
 * protection or orphan rule already decided.
 * @param {(args: string[]) => Promise<any>} command
 * @param {{ now?: number, budgets?: Map<string, {metaKey: string, maxStaleMin: number}>, factor?: number }} [options]
 */
export async function planPurge(command, { now = Date.now(), budgets = new Map(), factor = HARD_LIMIT_FACTOR } = {}) {
  const keys = await scanAll(command);
  const plan = { total: keys.length, orphan: [], invalid: [], tooOld: [], overdue: [], kept: 0, protected: 0, unreadable: [] };
  const undecided = [];
  for (const key of keys) {
    const orphan = orphanRule(key);
    if (orphan) { plan.orphan.push({ key, why: orphan.why }); continue; }
    if (isProtected(key)) { plan.protected += 1; continue; }
    undecided.push(key);
  }
  await mapLimit(undecided, 8, async (key) => {
    let raw;
    try {
      if ((await command(['TYPE', key])) !== 'string') { plan.kept += 1; return; }
      raw = await command(['GET', key]);
    } catch (error) {
      plan.unreadable.push({ key, why: error.message });
      return;
    }
    const bad = invalidReason(raw, now);
    if (bad) { plan.invalid.push({ key, why: bad, raw }); return; }
    const budget = budgets.get(key);
    let metaAt = null;
    if (budget) {
      try { metaAt = metaFetchedAt(await command(['GET', budget.metaKey])); } catch { /* the envelope still dates it */ }
    }
    const old = staleReason(raw, now, { metaAt, maxStaleMin: budget?.maxStaleMin ?? null, factor });
    if (old && budget && !budget.optional) { plan.overdue.push({ key, why: old }); plan.kept += 1; return; }
    if (old) {
      const companions = budget?.optional ? [budget.metaKey, budget.activationKey].filter(Boolean) : [];
      plan.tooOld.push({ key, why: old, raw, companions });
      return;
    }
    plan.kept += 1;
  });
  await planDroppedDatasets(command, plan, { now, budgets, factor });
  return plan;
}

/**
 * Delete the keys of a plan. A value judged by its content is re-read first and
 * kept when a collector rewrote it since the scan. Returns the number removed.
 */
export async function applyPurge(command, plan) {
  const doomed = plan.orphan.map((entry) => entry.key);
  for (const entry of [...plan.invalid, ...plan.tooOld]) {
    if ((await command(['GET', entry.key])) === entry.raw) doomed.push(entry.key, ...(entry.companions ?? []));
  }
  let removed = 0;
  for (let i = 0; i < doomed.length; i += 100) removed += Number(await command(['DEL', ...doomed.slice(i, i + 100)])) || 0;
  return removed;
}

export function summarizePlan(plan, { dryRun, removed = 0 } = {}) {
  const count = (list) => list.length;
  return `store purge${dryRun ? ' (dry run)' : ''}: ${plan.total} keys, orphan ${count(plan.orphan)}, invalid ${count(plan.invalid)}, too old ${count(plan.tooOld)}, overdue-kept ${count(plan.overdue)}, `
    + `protected ${plan.protected}, kept ${plan.kept}${dryRun ? '' : `, removed ${removed}`}`;
}

/**
 * Plan and, unless `dryRun`, apply a purge.
 * @returns {Promise<{ plan: Awaited<ReturnType<typeof planPurge>>, removed: number, line: string }>}
 */
export async function purgeStore(command, { dryRun = false, log = console.log, ...options } = {}) {
  const plan = await planPurge(command, options);
  const removed = dryRun ? 0 : await applyPurge(command, plan);
  const line = summarizePlan(plan, { dryRun, removed });
  log(line);
  return { plan, removed, line };
}
