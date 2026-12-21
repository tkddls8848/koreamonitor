/**
 * Road cameras are never drawn all at once: far out they are one mark with a count, close in one mark each.
 * The DeckGL map clusters on geography (Supercluster); the SVG map, which has no tile zoom, on screen cells.
 */
import Supercluster from 'supercluster';

import type { RoadCamera } from '../../shared/road-cctv';

export type RoadCameraMarker =
  | { readonly kind: 'camera'; readonly id: string; readonly lat: number; readonly lon: number; readonly camera: RoadCamera }
  | RoadCameraCluster;

export interface RoadCameraCluster {
  readonly kind: 'cluster';
  readonly id: string;
  readonly clusterId: number;
  readonly lat: number;
  readonly lon: number;
  readonly count: number;
}

/** Above this map zoom no cameras are merged. */
export const ROAD_CAMERA_CLUSTER_MAX_ZOOM = 13;
/** The most cameras one cluster lists for picking. */
export const ROAD_CAMERA_LIST_LIMIT = 50;

export interface RoadCameraIndex {
  markers(bbox: [number, number, number, number], zoom: number): RoadCameraMarker[];
  expansionZoom(clusterId: number): number;
  members(clusterId: number, limit: number): RoadCamera[];
  /** The camera and any other mounted within a few metres of it: the two directions of one pole. */
  sharing(camera: RoadCamera): RoadCamera[];
}

/** About 5 m, in degrees. */
const SAME_SPOT_DEGREES = 0.00005;

export function createRoadCameraIndex(cameras: readonly RoadCamera[]): RoadCameraIndex {
  const index = new Supercluster<{ index: number }>({ radius: 50, maxZoom: ROAD_CAMERA_CLUSTER_MAX_ZOOM });
  index.load(cameras.map((camera, position) => ({
    type: 'Feature',
    geometry: { type: 'Point', coordinates: [camera.lon, camera.lat] },
    properties: { index: position },
  })));
  return {
    markers: (bbox, zoom) => index.getClusters(bbox, Math.floor(zoom)).map((feature) => {
      const [lon, lat] = feature.geometry.coordinates as [number, number];
      const properties = feature.properties as { cluster?: boolean; cluster_id?: number; point_count?: number; index?: number };
      if (properties.cluster) {
        const clusterId = properties.cluster_id!;
        return { kind: 'cluster', id: `rc-${clusterId}`, clusterId, lat, lon, count: properties.point_count! };
      }
      const camera = cameras[properties.index!]!;
      return { kind: 'camera', id: camera.id, lat: camera.lat, lon: camera.lon, camera };
    }),
    expansionZoom: (clusterId) => index.getClusterExpansionZoom(clusterId),
    members: (clusterId, limit) => index.getLeaves(clusterId, limit).map((leaf) => cameras[leaf.properties.index]!),
    sharing: (camera) => cameras.filter((other) =>
      Math.abs(other.lat - camera.lat) <= SAME_SPOT_DEGREES && Math.abs(other.lon - camera.lon) <= SAME_SPOT_DEGREES),
  };
}

export function gridRoadCameras(
  points: ReadonlyArray<{ readonly camera: RoadCamera; readonly x: number; readonly y: number }>,
  cell: number,
): Array<{ cameras: RoadCamera[]; x: number; y: number }> {
  const cells = new Map<string, { cameras: RoadCamera[]; x: number; y: number }>();
  for (const { camera, x, y } of points) {
    const key = `${Math.floor(x / cell)}:${Math.floor(y / cell)}`;
    const group = cells.get(key);
    if (!group) {
      cells.set(key, { cameras: [camera], x, y });
      continue;
    }
    group.cameras.push(camera);
    group.x += (x - group.x) / group.cameras.length;
    group.y += (y - group.y) / group.cameras.length;
  }
  return [...cells.values()];
}
