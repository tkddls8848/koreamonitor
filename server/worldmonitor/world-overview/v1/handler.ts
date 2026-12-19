import type { WorldOverviewServiceHandler } from '../../../../src/generated/server/worldmonitor/world_overview/v1/service_server';

import { getWorldOverviewSnapshot } from './get-world-overview-snapshot';
import { getImpactLinks } from './get-impact-links';
import { getAlerts } from './get-alerts';
import { setWorldOverviewMark } from './set-world-overview-mark';
import { getCountryLensProfile, getWorldLenses } from './get-world-lenses';
import { getEventExposure } from './get-event-exposure';

export const worldOverviewHandler: WorldOverviewServiceHandler = {
  getWorldOverviewSnapshot,
  getImpactLinks,
  getAlerts,
  getWorldLenses,
  getCountryLensProfile,
  getEventExposure,
  setWorldOverviewMark,
};
