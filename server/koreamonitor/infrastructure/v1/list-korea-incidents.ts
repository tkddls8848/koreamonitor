/**
 * ListKoreaIncidents RPC: current Korean accidents, closures, warnings and alerts from ITS, UTIC, KMA and AirKorea.
 * Fetching, caching and pacing live in korea-incident-sources.ts; the rules for reading and merging in
 * shared/korea-incidents.ts.
 */
import type {
  InfrastructureServiceHandler,
  KoreaIncident as KoreaIncidentMessage,
  KoreaSourceStatus as KoreaSourceStatusMessage,
  ListKoreaIncidentsRequest,
  ListKoreaIncidentsResponse,
  ServerContext,
} from '../../../../src/generated/server/koreamonitor/infrastructure/v1/service_server';

import type { KoreaIncident } from '../../../../shared/korea-incidents';
import { createKoreaIncidentService, redisSourceStore, type KoreaSourceStatus } from './korea-incident-sources';

const service = createKoreaIncidentService({ env: process.env, store: redisSourceStore });

export function toIncidentMessage(entry: KoreaIncident): KoreaIncidentMessage {
  const hasCoordinates = entry.lat !== null && entry.lon !== null;
  return {
    id: entry.id,
    kind: entry.kind,
    subtype: entry.subtype,
    title: entry.title,
    text: entry.text,
    startedAt: entry.startedAt,
    expectedEndAt: entry.expectedEndAt,
    updatedAt: entry.updatedAt,
    hasCoordinates,
    lat: entry.lat ?? 0,
    lon: entry.lon ?? 0,
    provinces: entry.provinces,
    areaNames: entry.areaNames,
    unmappedAreas: entry.unmappedAreas,
    roadName: entry.roadName,
    direction: entry.direction,
    magnitude: entry.magnitude,
    level: entry.level,
    construction: entry.construction,
    locationUnknown: !hasCoordinates && entry.provinces.length === 0,
    roadNo: entry.roadNo,
    roadClass: entry.roadClass,
    dateOnly: entry.dateOnly,
    summary: entry.summary,
    stretch: entry.stretch,
    sources: entry.sources.map(({ source, reportId, reportedAt, text }) => ({ source, reportId, reportedAt, text })),
  };
}

const toStatusMessage = (status: KoreaSourceStatus): KoreaSourceStatusMessage => ({ ...status });

export const listKoreaIncidents: InfrastructureServiceHandler['listKoreaIncidents'] = async (
  _ctx: ServerContext,
  _req: ListKoreaIncidentsRequest,
): Promise<ListKoreaIncidentsResponse> => {
  const list = await service();
  return {
    incidents: list.incidents.map(toIncidentMessage),
    sources: list.sources.map(toStatusMessage),
    generatedAt: list.generatedAt,
    mergedCount: list.mergedCount,
  };
};
