/** GetPlaceWeather. The Open-Meteo request and its cache are in server/sources/weather.ts. */
import { ValidationError, type GetPlaceWeatherResponse, type KoreaServiceHandler } from '../src/generated/server/koreamonitor/korea/v1/service_server.ts';

import { weatherPoint } from '../server/sources/weather.ts';

export function weatherHandlers(weather: (point: { lat: string; lon: string }) => Promise<GetPlaceWeatherResponse>): Pick<KoreaServiceHandler, 'getPlaceWeather'> {
  return {
    async getPlaceWeather(_context, { lat, lon }) {
      const point = weatherPoint(lat, lon);
      if (!point) throw new ValidationError([{ field: 'lat', description: 'lat and lon must be a point in Korea' }]);
      return weather(point);
    },
  };
}
