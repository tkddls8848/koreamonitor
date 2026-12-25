/**
 * The screen's reads from the local server. They go through the generated client, same origin, with no key: the
 * agency keys live in the server's environment and never reach the page.
 */
import {
  InfrastructureServiceClient,
  type GetPlaceWeatherResponse,
  type GetRegionProfileResponse,
  type GetRegionStatsResponse,
  type ListRegionIndicatorsResponse,
  type KoreaIncident,
  type KoreaSourceStatus,
  type NearbyRoadCamera,
  type RoadCamera,
} from '@/generated/client/worldmonitor/infrastructure/v1/service_client';

export type { GetPlaceWeatherResponse, GetRegionProfileResponse, GetRegionStatsResponse, KoreaIncident, ListRegionIndicatorsResponse, KoreaSourceStatus, NearbyRoadCamera, RoadCamera };

const client = new InfrastructureServiceClient('', { fetch: (...args) => globalThis.fetch(...args) });

export interface IncidentList {
  readonly incidents: KoreaIncident[];
  readonly sources: KoreaSourceStatus[];
  readonly generatedAt: number;
  readonly mergedCount: number;
}

export interface NearbyCameras {
  readonly cameras: NearbyRoadCamera[];
  readonly radiusM: number;
  /** 0 means no camera list has been collected, which is not "none nearby". */
  readonly listSize: number;
}

export interface StreamAnswer {
  readonly streamUrl: string;
  readonly reason: string;
}

const LIST_TIMEOUT_MS = 20_000;

/** Aborts when `signal` does or after `ms`, whichever is first. */
function within(signal: AbortSignal | undefined, ms: number): AbortSignal {
  const timeout = AbortSignal.timeout(ms);
  return signal ? AbortSignal.any([signal, timeout]) : timeout;
}

export async function fetchIncidents(signal?: AbortSignal): Promise<IncidentList> {
  const response = await client.listKoreaIncidents({}, { signal: within(signal, LIST_TIMEOUT_MS) });
  return {
    incidents: response.incidents ?? [],
    sources: response.sources ?? [],
    generatedAt: response.generatedAt,
    mergedCount: response.mergedCount,
  };
}

export async function fetchNearbyCameras(lat: number, lon: number, signal?: AbortSignal): Promise<NearbyCameras> {
  const response = await client.listNearbyRoadCameras({ lat, lon }, { signal: within(signal, LIST_TIMEOUT_MS) });
  return { cameras: response.cameras ?? [], radiusM: response.radiusM, listSize: response.listSize };
}

let allCameras: Promise<RoadCamera[]> | null = null;

/** Every stored camera, for the all-cameras layer. Asked once; a failure is forgotten so the next switch-on asks again. */
export function fetchAllCameras(): Promise<RoadCamera[]> {
  allCameras ??= client.listRoadCameras({}, { signal: AbortSignal.timeout(60_000) })
    .then((response) => response.cameras ?? [])
    .catch((error: unknown) => {
      allCameras = null;
      throw error;
    });
  return allCameras;
}

export function fetchStream(cameraId: string, signal: AbortSignal): Promise<StreamAnswer> {
  return client.getRoadCameraStream({ cameraId }, { signal });
}

/** Current weather and today's sunrise and sunset; `available` is false when the source did not answer. */
export function fetchPlaceWeather(lat: number, lon: number, signal: AbortSignal): Promise<GetPlaceWeatherResponse> {
  return client.getPlaceWeather({ lat, lon }, { signal: within(signal, LIST_TIMEOUT_MS) });
}

/** A first read of the statistics parses every stored month, so it is given longer than the lists. */
const STATS_TIMEOUT_MS = 40_000;

export function fetchRegionIndicators(signal: AbortSignal): Promise<ListRegionIndicatorsResponse> {
  return client.listRegionIndicators({}, { signal: within(signal, STATS_TIMEOUT_MS) });
}

export function fetchRegionStats(indicator: string, signal: AbortSignal): Promise<GetRegionStatsResponse> {
  return client.getRegionStats({ indicator }, { signal: within(signal, STATS_TIMEOUT_MS) });
}

export function fetchRegionProfile(code: string, signal: AbortSignal): Promise<GetRegionProfileResponse> {
  return client.getRegionProfile({ code }, { signal: within(signal, STATS_TIMEOUT_MS) });
}
