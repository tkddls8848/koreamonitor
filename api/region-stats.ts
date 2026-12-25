/** ListRegionIndicators, GetRegionStats and GetRegionProfile, over server/sources/region-stats.ts. */
import type {
  KoreaServiceHandler,
  RegionSeries,
  RegionStatPoint,
} from '../src/generated/server/koreamonitor/korea/v1/service_server.ts';

import {
  ANNUAL_BREAK_REASON,
  indicatorById,
  indicatorPeriods,
  NATION_CODE,
  REGION_BREAKS,
  REGION_ENTRIES,
  REGION_INDICATORS,
  regionEntry,
  regionPoint,
  regionRank,
  type RegionPoint,
} from '../shared/korea-region-stats.ts';
import { KOREA_CITIES, KOREA_SIDO } from '../shared/korea-regions.ts';
import type { LoadedRegionStats } from '../server/sources/region-stats.ts';

const toPointMessage = ({ value, count, state, reason }: RegionPoint): RegionStatPoint => ({ value, count, state, reason });

export function regionStatsHandlers(load: () => Promise<LoadedRegionStats>): Pick<KoreaServiceHandler, 'listRegionIndicators' | 'getRegionStats' | 'getRegionProfile'> {
  return {
    async listRegionIndicators() {
    const { data, status, kosis } = await load();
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
    },
    async getRegionStats(_context, req) {
    const { data, status } = await load();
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
    },
    async getRegionProfile(_context, req) {
    const { data, status } = await load();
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
    },
  };
}
