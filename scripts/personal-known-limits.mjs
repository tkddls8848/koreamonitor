// Sources this personal setup cannot fetch, and the one place that says so.
//
// Each entry names a credential, service or access this machine lacks. While it
// is lacking, the pass publishes `seed-meta:<key>` with sourceState 'unavailable',
// which /api/health reports as NOT_CONFIGURED: visible in the check list with its
// reason, but not counted as a fault the owner could clear by repairing code. The
// moment the credential appears the entry stops applying, the real collector runs
// and writes its own meta. An entry never covers a source that is configured and
// failing: those stay EMPTY / STALE_SEED / SEED_ERROR.
import { loadEnvFile, writeSeedMeta } from './_seed-utils.mjs';

loadEnvFile(import.meta.url);

const has = (env, name) => Boolean(String(env[name] ?? '').trim());

/** Re-probing the ACLED data API every pass would poll a provider that already refused us. */
export const ACLED_PROBE_INTERVAL_MS = 6 * 60 * 60 * 1000;

/**
 * Entries whose `blocked(env)` is synchronous depend only on the environment.
 * `collectors` are skipped while the entry applies: they cannot publish, and a
 * failed run would overwrite the 'unavailable' meta with an error.
 */
export const KNOWN_LIMITS = [
  {
    id: 'aisstream',
    reason: 'AISSTREAM_API_KEY is not set, so no live vessel positions reach the collector',
    metaKeys: ['seed-meta:maritime:ais-gaps', 'seed-meta:supply_chain:chokepoint_transits'],
    blocked: (env) => !has(env, 'AISSTREAM_API_KEY'),
  },
  {
    id: 'entsoe',
    reason: 'ENTSO_E_TOKEN is not set; the electricity snapshot needs European day-ahead prices',
    metaKeys: ['seed-meta:energy:electricity-prices'],
    collectors: ['electricity-prices'],
    blocked: (env) => !has(env, 'ENTSO_E_TOKEN'),
  },
  {
    id: 'exa-grocery',
    reason: 'EXA_API_KEY is not set; the grocery basket reads retailer prices through Exa search',
    metaKeys: ['seed-meta:economic:grocery-basket'],
    collectors: ['grocery-basket'],
    blocked: (env) => !has(env, 'EXA_API_KEY') && !has(env, 'EXA_API_KEYS'),
  },
  {
    id: 'icao-notam',
    reason: 'ICAO_API_KEY is not set; NOTAM airspace closures come from the ICAO data service',
    metaKeys: ['seed-meta:aviation:notam'],
    blocked: (env) => !has(env, 'ICAO_API_KEY'),
  },
  {
    id: 'orbital-watch',
    reason: 'ORBITAL_WATCH_ENABLED is not true; watched-site seeding is switched off',
    metaKeys: ['seed-meta:orbital:sites'],
    blocked: (env) => String(env.ORBITAL_WATCH_ENABLED ?? '').trim().toLowerCase() !== 'true',
  },
  {
    id: 'road-cctv',
    reason: 'ITS_API_KEY and UTIC_API_KEY are not set; the road camera lists need at least one of them',
    metaKeys: ['seed-meta:road:cctv'],
    collectors: ['road-cctv'],
    blocked: (env) => !has(env, 'ITS_API_KEY') && !has(env, 'UTIC_API_KEY'),
  },
  {
    id: 'cross-strait-proxy',
    reason: 'JAPAN_MOD_PROXY_URL / PROXY_URL is not set; the Taiwan MND and Japan MOD pages need an egress proxy',
    metaKeys: [
      'seed-meta:military:cross-strait-activity',
      'seed-meta:military:cross-strait-activity-bootstrap',
      'seed-meta:military:cross-strait-activity:taiwan-mnd',
      'seed-meta:military:cross-strait-activity:japan-mod',
    ],
    blocked: (env) => !has(env, 'JAPAN_MOD_PROXY_URL') && !has(env, 'PROXY_URL'),
  },
];

/** ACLED: the OAuth login works but the data API answers 403 for this account. */
export const ACLED_LIMIT = {
  id: 'acled-access',
  reason: 'ACLED answers HTTP 403 to the data API for this account (no API data access granted)',
  metaKeys: ['seed-meta:conflict:acled-intel', 'seed-meta:intel-history:conflict:acled-intel'],
};

/** The status the ACLED data API gives this account, or null when it cannot be told. */
export async function probeAcledStatus(env = process.env, fetchFn = globalThis.fetch) {
  const email = String(env.ACLED_EMAIL ?? '').trim();
  const password = String(env.ACLED_PASSWORD ?? '').trim();
  if (!email || !password) return null;
  const headers = { 'User-Agent': 'worldmonitor-personal/1.0 (health probe)' };
  const login = await fetchFn('https://acleddata.com/oauth/token', {
    method: 'POST',
    headers: { ...headers, 'Content-Type': 'application/x-www-form-urlencoded' },
    body: new URLSearchParams({ username: email, password, grant_type: 'password', client_id: 'acled' }),
    signal: AbortSignal.timeout(15_000),
  });
  if (!login.ok) return null;
  const { access_token: token } = await login.json();
  if (!token) return null;
  const read = await fetchFn('https://acleddata.com/api/acled/read?limit=1&_format=json', {
    headers: { ...headers, Accept: 'application/json', Authorization: `Bearer ${token}` },
    signal: AbortSignal.timeout(15_000),
  });
  return read.status;
}

/**
 * The limits that apply now, as [{ id, reason, metaKeys, collectors }].
 * `state` is the collector state object; the ACLED verdict is cached in it so
 * the data API is asked at most once per ACLED_PROBE_INTERVAL_MS.
 */
export async function activeKnownLimits(env = process.env, { state = {}, now = Date.now(), probe = probeAcledStatus } = {}) {
  const active = KNOWN_LIMITS
    .filter((limit) => limit.blocked(env))
    .map(({ id, reason, metaKeys, collectors = [] }) => ({ id, reason, metaKeys, collectors }));

  const cached = state['known-limit:acled'];
  let status = cached && now - cached.at < ACLED_PROBE_INTERVAL_MS ? cached.status : undefined;
  if (status === undefined) {
    status = await probe(env).catch(() => null);
    state['known-limit:acled'] = { at: now, status };
  }
  if (status === 403) active.push({ ...ACLED_LIMIT, collectors: [] });
  return active;
}

/** Publish 'unavailable' meta for every active limit. Returns the keys written. */
export async function publishKnownLimits(limits, { write = writeSeedMeta, now = Date.now() } = {}) {
  const written = [];
  for (const limit of limits) {
    for (const metaKey of limit.metaKeys) {
      const dataKey = metaKey.slice('seed-meta:'.length);
      const ok = await write(dataKey, 0, metaKey, undefined, null, {
        sourceState: 'unavailable',
        sourceVersion: 'personal-known-limit',
        knownLimit: limit.id,
        fetchedAt: now,
      });
      if (ok) written.push(metaKey);
    }
  }
  return written;
}
