import type { InfrastructureServiceHandler } from '../../../../src/generated/server/koreamonitor/infrastructure/v1/service_server';

import { listRoadCameras } from './list-road-cameras';
import { getRoadCameraStream } from './get-road-camera-stream';
import { getPlaceWeather } from './get-place-weather';
import { listKoreaIncidents } from './list-korea-incidents';
import { listNearbyRoadCameras } from './list-nearby-road-cameras';
import { listRegionIndicators } from './list-region-indicators';
import { getRegionStats } from './get-region-stats';
import { getRegionProfile } from './get-region-profile';

export const infrastructureHandler: InfrastructureServiceHandler = {
  listRoadCameras,
  getRoadCameraStream,
  listKoreaIncidents,
  listNearbyRoadCameras,
  getPlaceWeather,
  listRegionIndicators,
  getRegionStats,
  getRegionProfile,
};
