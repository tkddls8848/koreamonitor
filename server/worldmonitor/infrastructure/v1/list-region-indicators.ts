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
  const { data, status, kosis } = await loadRegionStats();
  return {
    indicators: REGION_INDICATORS.map(({ kosis: table, ...entry }) => {
      const fetched = table ? kosis(table) : { state: '' as const, failedAt: 0 };
      let receivedAt = data.receivedAt;
      if (table) receivedAt = data.kosis?.[table]?.receivedAt ?? 0;
      else if (entry.annual) receivedAt = data.annual[entry.id === 'crimes' ? 'crime' : 'accident']?.receivedAt ?? 0;
      return {
        ...entry,
        periods: indicatorPeriods(data, { ...entry, kosis: table }),
        receivedAt,
        fetchState: fetched.state,
        fetchFailedAt: fetched.failedAt,
      };
    }),
    status,
  };
};
