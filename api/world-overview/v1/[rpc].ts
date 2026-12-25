export const config = { runtime: 'edge', regions: ['iad1', 'lhr1', 'fra1', 'sfo1'] };

import { createDomainGateway, serverOptions } from '../../../server/gateway';
import { createWorldOverviewServiceRoutes } from '../../../src/generated/server/koreamonitor/world_overview/v1/service_server';
import { worldOverviewHandler } from '../../../server/koreamonitor/world-overview/v1/handler';

export default createDomainGateway(
  createWorldOverviewServiceRoutes(worldOverviewHandler, serverOptions),
);
