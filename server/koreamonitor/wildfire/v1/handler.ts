import type { WildfireServiceHandler } from '../../../../src/generated/server/koreamonitor/wildfire/v1/service_server';

import { listFireDetections } from './list-fire-detections';

export const wildfireHandler: WildfireServiceHandler = {
  listFireDetections,
};
