/** ListRoadCameras, ListNearbyRoadCameras and GetRoadCameraStream, over the stored camera list. */
import { ValidationError, type KoreaServiceHandler, type NearbyRoadCamera } from '../src/generated/server/koreamonitor/korea/v1/service_server.ts';

import { distanceMeters } from '../shared/korea-incidents.ts';
import type { RoadCamera } from '../shared/road-cctv.ts';
import type { RoadStream } from '../server/sources/camera-stream.ts';

export const NEARBY_RADIUS_METERS = 5_000;
export const NEARBY_LIMIT = 5;
/** The list changes once a day; parsing 2 MB of it on every click is not worth it. */
const LIST_REUSE_MS = 5 * 60_000;
const METERS_PER_DEGREE = 111_320;
const CAMERA_ID_MAX = 64;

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

export interface CameraDeps {
  readonly read: () => { cameras: RoadCamera[]; fetchedAt: number };
  /** Null for a camera that is not in the list. */
  readonly stream: (cameraId: string) => Promise<RoadStream | null>;
  readonly now?: () => number;
}

export function cameraHandlers({ read, stream, now = Date.now }: CameraDeps): Pick<KoreaServiceHandler, 'listRoadCameras' | 'listNearbyRoadCameras' | 'getRoadCameraStream'> {
  let reused: { at: number; list: ReturnType<CameraDeps['read']> } | null = null;

  function recent(): ReturnType<CameraDeps['read']> {
    if (reused && now() - reused.at < LIST_REUSE_MS && reused.list.cameras.length > 0) return reused.list;
    reused = { at: now(), list: read() };
    return reused.list;
  }

  return {
    async listRoadCameras() {
      const { cameras, fetchedAt } = read();
      return { cameras: cameras.map(({ id, name, agency, type, lat, lon }) => ({ id, name, agency, type, lat, lon })), fetchedAt };
    },
    async listNearbyRoadCameras(_context, { lat, lon }) {
      if (!Number.isFinite(lat) || !Number.isFinite(lon) || Math.abs(lat) > 90 || Math.abs(lon) > 180) {
        throw new ValidationError([{ field: 'lat', description: 'lat and lon must be a point on Earth' }]);
      }
      const { cameras, fetchedAt } = recent();
      return { cameras: nearestRoadCameras(cameras, lat, lon), radiusM: NEARBY_RADIUS_METERS, listSize: cameras.length, listFetchedAt: fetchedAt };
    },
    async getRoadCameraStream(_context, { cameraId }) {
      if (!cameraId || cameraId.length > CAMERA_ID_MAX) {
        throw new ValidationError([{ field: 'camera_id', description: `camera_id must be 1 to ${CAMERA_ID_MAX} characters` }]);
      }
      const result = await stream(cameraId);
      if (!result) throw new ValidationError([{ field: 'camera_id', description: 'Unknown road camera' }]);
      return { ...result };
    },
  };
}
