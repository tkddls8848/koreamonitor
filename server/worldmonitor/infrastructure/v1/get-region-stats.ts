/** GetRegionStats RPC: one indicator for every region over every stored period. */
import type {
  GetRegionStatsRequest,
  GetRegionStatsResponse,
  InfrastructureServiceHandler,
  RegionSeries,
  ServerContext,
} from '../../../../src/generated/server/worldmonitor/infrastructure/v1/service_server';

import { indicatorById, indicatorPeriods, NATION_CODE, REGION_ENTRIES, regionPoint } from '../../../../shared/korea-region-stats';
import { loadRegionStats, toPointMessage } from './region-stats-service';

export const getRegionStats: InfrastructureServiceHandler['getRegionStats'] = async (
  _ctx: ServerContext,
  req: GetRegionStatsRequest,
): Promise<GetRegionStatsResponse> => {
  const { data, status } = await loadRegionStats();
  const entry = indicatorById(req.indicator);
  if (!entry) return { indicator: '', periods: [], regions: [], status };
  const periods = indicatorPeriods(data, entry);
  const series = (code: string, name: string, level: string, parentCode: string, cityCode: string): RegionSeries => ({
    code, name, level, parentCode, cityCode,
    points: periods.map((period) => toPointMessage(regionPoint(data, entry, code, period))),
  });
  return {
    indicator: entry.id,
    periods,
    regions: REGION_ENTRIES.map((region) => series(region.code, region.name, region.level, region.parentCode, region.cityCode)),
    nation: series(NATION_CODE, '전국', 'nation', '', ''),
    status,
  };
};
