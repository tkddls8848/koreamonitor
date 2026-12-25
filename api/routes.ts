/** Everything the screen can ask for: /api/korea/v1/* from the generated routes. */
import {
  createKoreaServiceRoutes,
  type GetPlaceWeatherResponse,
  type RouteDescriptor,
} from '../src/generated/server/koreamonitor/korea/v1/service_server.ts';

import type { KoreaIncidentList } from '../server/sources/incidents.ts';
import type { LoadedRegionStats } from '../server/sources/region-stats.ts';
import { cameraHandlers, type CameraDeps } from './cameras.ts';
import { incidentHandlers } from './incidents.ts';
import { regionStatsHandlers } from './region-stats.ts';
import { weatherHandlers } from './weather.ts';

export interface KoreaServices {
  readonly incidents: () => Promise<KoreaIncidentList>;
  readonly cameras: CameraDeps;
  readonly weather: (point: { lat: string; lon: string }) => Promise<GetPlaceWeatherResponse>;
  readonly regionStats: () => Promise<LoadedRegionStats>;
}

export function createRoutes(services: KoreaServices, log: (line: string) => void = (line) => console.error(line)): RouteDescriptor[] {
  return createKoreaServiceRoutes(
    {
      ...incidentHandlers(services.incidents),
      ...cameraHandlers(services.cameras),
      ...weatherHandlers(services.weather),
      ...regionStatsHandlers(services.regionStats),
    },
    {
      // An unexpected failure answers without details; a broken request is answered before this, with 400.
      onError(error, request) {
        log(`[api] ${new URL(request.url).pathname}: ${(error as Error)?.message ?? 'unknown error'}`);
        return new Response(JSON.stringify({ message: 'Internal server error' }), { status: 500, headers: { 'Content-Type': 'application/json' } });
      },
    },
  );
}
