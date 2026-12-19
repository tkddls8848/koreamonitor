import {
  ValidationError,
  type Alert,
  type GetAlertsRequest,
  type GetAlertsResponse,
  type ServerContext,
} from '../../../../src/generated/server/worldmonitor/world_overview/v1/service_server';
import { ALERTS_KEY, ALERT_KINDS, ALERT_STATUSES } from '../../../../shared/alerts';
import { getCachedJson } from '../../../_shared/redis';

type ReadSnapshot = (key: string) => Promise<unknown>;
const DEFAULT_LIMIT = 100;
const MAX_LIMIT = 400;

const EMPTY: GetAlertsResponse = { generatedAt: 0, alerts: [], summary: { total: 0, byStatus: {}, byKind: {} }, sources: [] };

const str = (value: unknown): string => (typeof value === 'string' ? value : '');
const num = (value: unknown): number => (typeof value === 'number' && Number.isFinite(value) ? value : 0);
const list = (value: unknown): Record<string, unknown>[] => (Array.isArray(value)
  ? value.filter((row): row is Record<string, unknown> => Boolean(row) && typeof row === 'object') : []);

/** The stored read model names a source's class `class`; the wire message calls it `sourceClass`. */
function toAlert(raw: Record<string, unknown>): Alert {
  const place = (raw.place && typeof raw.place === 'object' ? raw.place : {}) as Record<string, unknown>;
  const counts = (raw.counts && typeof raw.counts === 'object' ? raw.counts : {}) as Record<string, unknown>;
  return {
    id: str(raw.id), kind: str(raw.kind), claimKo: str(raw.claimKo), claimOriginal: str(raw.claimOriginal),
    place: { name: str(place.name), iso2: str(place.iso2), lat: num(place.lat), lon: num(place.lon), precision: str(place.precision) || 'none' },
    occurredAt: num(raw.occurredAt), firstSeenAt: num(raw.firstSeenAt), lastSeenAt: num(raw.lastSeenAt),
    actors: list(raw.actors).map((actor) => ({ ref: str(actor.ref), role: str(actor.role) })),
    sources: list(raw.sources).map((source) => ({
      family: str(source.family), label: str(source.label), url: str(source.url), title: str(source.title),
      publishedAt: num(source.publishedAt), sourceClass: str(source.class) || 'unknown', stance: str(source.stance) || 'neutral',
      aiExtracted: source.aiExtracted === true, independent: source.independent === true, inWindow: source.inWindow !== false,
    })),
    status: str(raw.status), statusRule: str(raw.statusRule), reasonKo: str(raw.reasonKo), disputed: raw.disputed === true,
    counts: {
      independentFamilies: num(counts.independentFamilies), tier1Families: num(counts.tier1Families),
      contradictingFamilies: num(counts.contradictingFamilies), partySources: num(counts.partySources),
      unknownSources: num(counts.unknownSources), physicalMatches: num(counts.physicalMatches),
    },
    signalCount: Math.max(1, Math.trunc(num(raw.signalCount))),
    history: list(raw.history).map((entry) => ({ at: num(entry.at), from: str(entry.from), to: str(entry.to), ruleId: str(entry.ruleId) })),
  };
}

export async function getAlerts(
  _ctx: ServerContext,
  req: GetAlertsRequest,
  readSnapshot: ReadSnapshot = (key) => getCachedJson(key, true),
): Promise<GetAlertsResponse> {
  const kind = req.kind.trim().toLowerCase();
  const status = req.status.trim().toLowerCase();
  if (kind && !(ALERT_KINDS as readonly string[]).includes(kind)) {
    throw new ValidationError([{ field: 'kind', description: 'Use strike, clash, maritime, outage, or policy.' }]);
  }
  if (status && !(ALERT_STATUSES as readonly string[]).includes(status)) {
    throw new ValidationError([{ field: 'status', description: 'Use confirmed, likely, single, party-only, contradicted, or expired.' }]);
  }
  if (!Number.isInteger(req.limit) || req.limit < 0 || req.limit > MAX_LIMIT) {
    throw new ValidationError([{ field: 'limit', description: `Use an integer from 1 to ${MAX_LIMIT}, or omit for the default.` }]);
  }

  const data = await readSnapshot(ALERTS_KEY) as Record<string, unknown> | null;
  if (!data || !Number.isSafeInteger(data.generatedAt) || !Array.isArray(data.alerts)) return EMPTY;
  const all = list(data.alerts).map(toAlert);
  const byStatus: Record<string, number> = {};
  const byKind: Record<string, number> = {};
  for (const alert of all) {
    byStatus[alert.status] = (byStatus[alert.status] ?? 0) + 1;
    byKind[alert.kind] = (byKind[alert.kind] ?? 0) + 1;
  }
  const alerts = all.filter((alert) => (!kind || alert.kind === kind) && (!status || alert.status === status));
  return {
    generatedAt: data.generatedAt as number,
    alerts: alerts.slice(0, req.limit || DEFAULT_LIMIT),
    summary: { total: all.length, byStatus, byKind },
    sources: list(data.sources).map((source) => ({ id: str(source.id), status: str(source.status) })),
  };
}
