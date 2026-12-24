/**
 * ListNearbyRoadCameras RPC: up to 5 stored road cameras within 5 km of a point, nearest first. The list is the
 * one scripts/seed-road-cctv.mjs stores; only the few chosen cameras leave the server, never all 14,786.
 */
import {
  ValidationError,
  type InfrastructureServiceHandler,
  type ListNearbyRoadCamerasRequest,
  type ListNearbyRoadCamerasResponse,
  type NearbyRoadCamera,
  type ServerContext,
} from '../../../../src/generated/server/worldmonitor/infrastructure/v1/service_server';

import { distanceMeters } from '../../../../shared/korea-incidents';
import type { RoadCamera } from '../../../../shared/road-cctv';
import { markNoStoreFallbackResponse } from '../../../_shared/response-headers';
import { readRoadCameras } from './list-road-cameras';

export const NEARBY_RADIUS_METERS = 5_000;
export const NEARBY_LIMIT = 5;
/** The list changes once a day; parsing 2 MB of it on every click is not worth it. */
const LIST_REUSE_MS = 5 * 60_000;
const METERS_PER_DEGREE = 111_320;

/** The nearest cameras inside the radius, nearest first; ties keep list order. */
export function nearestRoadCameras(
  cameras: readonly RoadCamera[],
  lat: number,
  lon: number,
  radiusMeters = NEARBY_RADIUS_METERS,
  limit = NEARBY_LIMIT,
): NearbyRoadCamera[] {
  const dLat = radiusMeters / METERS_PER_DEGREE;
  const dLon = dLat / Math.max(0.01, Math.cos(lat * Math.PI / 180));
  const found: NearbyRoadCamera[] = [];
  for (const camera of cameras) {
    if (Math.abs(camera.lat - lat) > dLat || Math.abs(camera.lon - lon) > dLon) continue;
    const meters = distanceMeters(lat, lon, camera.lat, camera.lon);
    if (meters > radiusMeters) continue;
    found.push({ id: camera.id, name: camera.name, agency: camera.agency, type: camera.type, lat: camera.lat, lon: camera.lon, distanceM: Math.round(meters) });
  }
  return found.sort((a, b) => a.distanceM - b.distanceM).slice(0, limit);
}

let reused: { readonly at: number; readonly list: Awaited<ReturnType<typeof readRoadCameras>> } | null = null;

async function readList(): Promise<Awaited<ReturnType<typeof readRoadCameras>>> {
  if (reused && Date.now() - reused.at < LIST_REUSE_MS && reused.list.cameras.length > 0) return reused.list;
  const list = await readRoadCameras();
  reused = { at: Date.now(), list };
  return list;
}

export const listNearbyRoadCameras: InfrastructureServiceHandler['listNearbyRoadCameras'] = async (
  ctx: ServerContext,
  req: ListNearbyRoadCamerasRequest,
): Promise<ListNearbyRoadCamerasResponse> => {
  if (!Number.isFinite(req.lat) || !Number.isFinite(req.lon) || Math.abs(req.lat) > 90 || Math.abs(req.lon) > 180) {
    throw new ValidationError([{ field: 'lat', description: 'lat and lon must be a point on Earth' }]);
  }
  const { cameras, fetchedAt } = await readList();
  const response: ListNearbyRoadCamerasResponse = {
    cameras: nearestRoadCameras(cameras, req.lat, req.lon),
    radiusM: NEARBY_RADIUS_METERS,
    listSize: cameras.length,
    listFetchedAt: fetchedAt,
  };
  // No list yet is not "no camera nearby"; an answer built on it must not be kept.
  return cameras.length > 0 ? response : markNoStoreFallbackResponse(ctx.request, response);
};
