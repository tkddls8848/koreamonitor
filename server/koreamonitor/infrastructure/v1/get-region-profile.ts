/** GetRegionProfile RPC: every indicator of one region at its newest period. */
import type {
  GetRegionProfileRequest,
  GetRegionProfileResponse,
  InfrastructureServiceHandler,
  ServerContext,
} from '../../../../src/generated/server/koreamonitor/infrastructure/v1/service_server';

import {
  ANNUAL_BREAK_REASON,
  indicatorPeriods,
  NATION_CODE,
  REGION_BREAKS,
  REGION_INDICATORS,
  regionEntry,
  regionPoint,
  regionRank,
} from '../../../../shared/korea-region-stats';
import { KOREA_CITIES, KOREA_SIDO } from '../../../../shared/korea-regions';
import { loadRegionStats, toPointMessage } from './region-stats-service';

export const getRegionProfile: InfrastructureServiceHandler['getRegionProfile'] = async (
  _ctx: ServerContext,
  req: GetRegionProfileRequest,
): Promise<GetRegionProfileResponse> => {
  const { data, status } = await loadRegionStats();
  const region = regionEntry(req.code);
  if (!region) {
    return {
      found: false, code: '', name: '', level: '', parentCode: '', parentName: '', cityCode: '', cityName: '',
      provinceCode: '', entries: [], breaks: [], status,
    };
  }
  const sido = KOREA_SIDO.find(({ code }) => code === region.code.slice(0, 2));
  const breaks = REGION_BREAKS.filter((entry) => entry.codes.includes(region.code)).map((entry) => entry.reason);
  if (REGION_BREAKS.some((entry) => entry.since === '2026-07' && entry.codes.includes(region.code))) breaks.push(ANNUAL_BREAK_REASON);
  return {
    found: true,
    code: region.code,
    name: region.name,
    level: region.level,
    parentCode: region.parentCode,
    parentName: region.parentCode ? sido?.name ?? '' : '',
    cityCode: region.cityCode,
    cityName: KOREA_CITIES.get(region.cityCode) ?? '',
    provinceCode: sido?.provinceCode ?? '',
    entries: REGION_INDICATORS.map((entry) => {
      const periods = indicatorPeriods(data, entry);
      const period = periods[periods.length - 1] ?? '';
      const point = (code: string) => toPointMessage(period
        ? regionPoint(data, entry, code, period)
        : { value: 0, count: 0, state: 'no_data', reason: '' });
      const { rank, rankOf } = period ? regionRank(data, entry, region.code, period) : { rank: 0, rankOf: 0 };
      return {
        indicator: entry.id,
        period,
        point: point(region.code),
        nation: point(NATION_CODE),
        parent: region.parentCode ? point(region.parentCode) : undefined,
        rank,
        rankOf,
      };
    }),
    breaks,
    status,
  };
};
