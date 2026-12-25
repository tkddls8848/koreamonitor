import type { InfrastructureServiceHandler } from '../../../../src/generated/server/worldmonitor/infrastructure/v1/service_server';

import { listInternetDdosAttacks } from './list-ddos-attacks';
import { listInternetOutages } from './list-internet-outages';
import { listInternetTrafficAnomalies } from './list-traffic-anomalies';
import { listServiceStatuses } from './list-service-statuses';
import { getTemporalBaseline } from './get-temporal-baseline';
import { recordBaselineSnapshot } from './record-baseline-snapshot';
import { listTemporalAnomalies } from './list-temporal-anomalies';
import { getIpGeo } from './get-ip-geo';
import { reverseGeocode } from './reverse-geocode';
import { searchPlace } from './search-place';
import { getBootstrapData } from './get-bootstrap-data';
import { listRoadCameras } from './list-road-cameras';
import { getRoadCameraStream } from './get-road-camera-stream';
import { getPlaceWeather } from './get-place-weather';
import { listKoreaIncidents } from './list-korea-incidents';
import { listNearbyRoadCameras } from './list-nearby-road-cameras';
import { listRegionIndicators } from './list-region-indicators';
import { getRegionStats } from './get-region-stats';
import { getRegionProfile } from './get-region-profile';

export const infrastructureHandler: InfrastructureServiceHandler = {
  listInternetDdosAttacks,
  listInternetOutages,
  listInternetTrafficAnomalies,
  listServiceStatuses,
  getTemporalBaseline,
  recordBaselineSnapshot,
  listTemporalAnomalies,
  getIpGeo,
  reverseGeocode,
  searchPlace,
  getBootstrapData,
  listRoadCameras,
  getRoadCameraStream,
  listKoreaIncidents,
  listNearbyRoadCameras,
  getPlaceWeather,
  listRegionIndicators,
  getRegionStats,
  getRegionProfile,
};
