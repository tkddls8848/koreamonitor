/**
 * Road CCTV data for the map layer: the camera list (read when the layer is first switched on) and the stream
 * address of the one camera the viewer opens. Neither carries an agency key.
 */
import { InfrastructureServiceClient } from '@/services/generated-rpc-clients';
import { getRpcBaseUrl } from '@/services/rpc-client';

import type { RoadCamera, RoadCameraType } from '../../shared/road-cctv';

export type { RoadCamera, RoadCameraType };

const client = new InfrastructureServiceClient(getRpcBaseUrl(), { fetch: (...args) => globalThis.fetch(...args) });

/** The list is collected once a day; a page left open asks again after this long. */
const LIST_REUSE_MS = 6 * 60 * 60 * 1000;

let cached: { readonly cameras: RoadCamera[]; readonly at: number } | null = null;

export async function fetchRoadCameras(): Promise<RoadCamera[]> {
  if (cached && Date.now() - cached.at < LIST_REUSE_MS) return cached.cameras;
  const response = await client.listRoadCameras({});
  const cameras = (response.cameras ?? []) as RoadCamera[];
  // An empty answer means nothing has been collected yet, so the next switch-on asks again.
  if (cameras.length > 0) cached = { cameras, at: Date.now() };
  return cameras;
}

export function fetchRoadCameraStream(cameraId: string, signal: AbortSignal): Promise<{ streamUrl: string; reason: string }> {
  return client.getRoadCameraStream({ cameraId }, { signal });
}
