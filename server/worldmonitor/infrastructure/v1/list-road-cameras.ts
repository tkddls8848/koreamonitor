/**
 * ListRoadCameras RPC: the road camera positions collected once a day
 * (scripts/seed-road-cctv.mjs, Redis key road:cctv:v1).
 */
import type {
  InfrastructureServiceHandler,
  ListRoadCamerasRequest,
  ListRoadCamerasResponse,
  RoadCamera as RoadCameraMessage,
  ServerContext,
} from '../../../../src/generated/server/worldmonitor/infrastructure/v1/service_server';

import { ROAD_CCTV_KEY, type RoadCamera } from '../../../../shared/road-cctv';
import { getCachedJson } from '../../../_shared/redis';
import { markNoStoreFallbackResponse } from '../../../_shared/response-headers';

export async function readRoadCameras(): Promise<{ cameras: RoadCamera[]; fetchedAt: number }> {
  const stored = (await getCachedJson(ROAD_CCTV_KEY, true)) as { cameras?: unknown; fetchedAt?: unknown } | null;
  return {
    cameras: Array.isArray(stored?.cameras) ? (stored.cameras as RoadCamera[]) : [],
    fetchedAt: typeof stored?.fetchedAt === 'number' ? stored.fetchedAt : 0,
  };
}

export const listRoadCameras: InfrastructureServiceHandler['listRoadCameras'] = async (
  ctx: ServerContext,
  _req: ListRoadCamerasRequest,
): Promise<ListRoadCamerasResponse> => {
  const { cameras, fetchedAt } = await readRoadCameras();
  const response: ListRoadCamerasResponse = {
    cameras: cameras.map(({ id, name, agency, type, lat, lon }): RoadCameraMessage => ({ id, name, agency, type, lat, lon })),
    fetchedAt,
  };
  return cameras.length > 0 ? response : markNoStoreFallbackResponse(ctx.request, response);
};
