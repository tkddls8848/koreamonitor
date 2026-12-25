/** ListKoreaIncidents. Fetching and pacing are in server/sources/incidents.ts, the rules in shared/korea-incidents.ts. */
import type {
  KoreaIncident as KoreaIncidentMessage,
  KoreaServiceHandler,
} from '../src/generated/server/koreamonitor/korea/v1/service_server.ts';

import type { KoreaIncident } from '../shared/korea-incidents.ts';
import type { KoreaIncidentList } from '../server/sources/incidents.ts';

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

export function incidentHandlers(list: () => Promise<KoreaIncidentList>): Pick<KoreaServiceHandler, 'listKoreaIncidents'> {
  return {
    async listKoreaIncidents() {
      const { incidents, sources, generatedAt, mergedCount } = await list();
      return { incidents: incidents.map(toIncidentMessage), sources: sources.map((status) => ({ ...status })), generatedAt, mergedCount };
    },
  };
}
