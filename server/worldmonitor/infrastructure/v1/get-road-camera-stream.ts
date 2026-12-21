/**
 * GetRoadCameraStream RPC: the current HLS address of one camera of the stored list, or why there is none.
 * The single-flight, reuse and UTIC rate limit live in road-stream-lookup.ts.
 */
import {
  ValidationError,
  type GetRoadCameraStreamRequest,
  type GetRoadCameraStreamResponse,
  type InfrastructureServiceHandler,
  type ServerContext,
} from '../../../../src/generated/server/worldmonitor/infrastructure/v1/service_server';

import { readRoadCameras } from './list-road-cameras';
import { createRoadStreamLookup } from './road-stream-lookup';

const lookup = createRoadStreamLookup({
  env: process.env,
  readCameras: async () => (await readRoadCameras()).cameras,
});

export const getRoadCameraStream: InfrastructureServiceHandler['getRoadCameraStream'] = async (
  _ctx: ServerContext,
  req: GetRoadCameraStreamRequest,
): Promise<GetRoadCameraStreamResponse> => {
  const result = await lookup(req.cameraId);
  if (!result) throw new ValidationError([{ field: 'camera_id', description: 'Unknown road camera' }]);
  return { ...result };
};
