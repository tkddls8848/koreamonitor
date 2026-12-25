/** ListRegionIndicators RPC: the figures of the 지역 통계 tab and the periods stored for each. */
import type {
  InfrastructureServiceHandler,
  ListRegionIndicatorsRequest,
  ListRegionIndicatorsResponse,
  ServerContext,
} from '../../../../src/generated/server/worldmonitor/infrastructure/v1/service_server';

import { indicatorPeriods, REGION_INDICATORS } from '../../../../shared/korea-region-stats';
import { loadRegionStats } from './region-stats-service';

export const listRegionIndicators: InfrastructureServiceHandler['listRegionIndicators'] = async (
  _ctx: ServerContext,
  _req: ListRegionIndicatorsRequest,
): Promise<ListRegionIndicatorsResponse> => {
  const { data, status } = await loadRegionStats();
  return {
    indicators: REGION_INDICATORS.map((entry) => ({
      ...entry,
      periods: indicatorPeriods(data, entry),
      receivedAt: !entry.annual ? data.receivedAt : data.annual[entry.id === 'crimes' ? 'crime' : 'accident']?.receivedAt ?? 0,
    })),
    status,
  };
};
