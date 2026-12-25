/**
 * GetPlaceWeather RPC: the current weather and today's sunrise and sunset at a point in Korea, from Open-Meteo's free
 * forecast API (no key, non-commercial use, CC BY 4.0: the screen shows the credit). Answers are shared for 10 minutes
 * per point rounded to two decimals.
 */
import type { GetPlaceWeatherResponse } from '../../src/generated/server/koreamonitor/korea/v1/service_server.ts';
import type { Cached } from '../cache.ts';
import { BROWSER_USER_AGENT } from '../identity.ts';

const FORECAST_URL = 'https://api.open-meteo.com/v1/forecast';
export const WEATHER_TTL_SECONDS = 600;
const FAILURE_TTL_SECONDS = 120;
/** A request that never got an answer is tried again sooner. */
const ERROR_TTL_SECONDS = 30;
const TIMEOUT_MS = 8_000;

/** Korea only, two decimals (about 1 km), so nearby askers share one upstream call. */
export function weatherPoint(lat: number, lon: number): { readonly lat: string; readonly lon: string } | null {
  if (!(lat >= 33 && lat <= 39 && lon >= 124 && lon <= 132)) return null;
  return { lat: lat.toFixed(2), lon: lon.toFixed(2) };
}

const finite = (value: unknown): value is number => typeof value === 'number' && Number.isFinite(value);
const first = (value: unknown): unknown => (Array.isArray(value) ? value[0] : undefined);

/** Open-Meteo's answer (timeformat=unixtime, so seconds) as the response, or null when a value is missing. */
export function toPlaceWeather(payload: unknown): GetPlaceWeatherResponse | null {
  const body = payload as { current?: Record<string, unknown>; daily?: Record<string, unknown> } | null;
  const temperature = body?.current?.temperature_2m;
  const code = body?.current?.weather_code;
  const time = body?.current?.time;
  const sunrise = first(body?.daily?.sunrise);
  const sunset = first(body?.daily?.sunset);
  if (!finite(temperature) || !finite(code) || !finite(time) || !finite(sunrise) || !finite(sunset)) return null;
  return {
    available: true,
    temperatureC: temperature,
    weatherCode: Math.trunc(code),
    observedAt: time * 1000,
    sunriseAt: sunrise * 1000,
    sunsetAt: sunset * 1000,
  };
}

async function fetchWeather(lat: string, lon: string): Promise<GetPlaceWeatherResponse | null> {
  const query = new URLSearchParams({
    latitude: lat,
    longitude: lon,
    current: 'temperature_2m,weather_code',
    daily: 'sunrise,sunset',
    timezone: 'Asia/Seoul',
    timeformat: 'unixtime',
    forecast_days: '1',
  });
  const response = await globalThis.fetch(`${FORECAST_URL}?${query}`, {
    headers: { 'User-Agent': BROWSER_USER_AGENT, Accept: 'application/json' },
    signal: AbortSignal.timeout(TIMEOUT_MS),
  });
  return response.ok ? toPlaceWeather(await response.json()) : null;
}

const UNAVAILABLE: GetPlaceWeatherResponse = { available: false, temperatureC: 0, weatherCode: 0, observedAt: 0, sunriseAt: 0, sunsetAt: 0 };

/** The weather at a point `weatherPoint` accepted; `available` is false when the source did not answer. */
export function createWeather(cached: Cached): (point: { lat: string; lon: string }) => Promise<GetPlaceWeatherResponse> {
  return async (point) => {
    try {
      const weather = await cached<GetPlaceWeatherResponse>(
        `infra:place-weather:v1:${point.lat},${point.lon}`,
        WEATHER_TTL_SECONDS,
        () => fetchWeather(point.lat, point.lon),
        { failureTtlSeconds: FAILURE_TTL_SECONDS, errorTtlSeconds: ERROR_TTL_SECONDS },
      );
      return weather ?? UNAVAILABLE;
    } catch {
      return UNAVAILABLE;
    }
  };
}
