// A source with nothing to show is an expected state: the service answers with an
// unavailable result and writes no console.error. Real failures still log.
import { afterEach, beforeEach, expect, it, vi } from 'vitest';

const originalFetch = window.fetch;
let errors: ReturnType<typeof vi.spyOn>;

function respond(body: unknown, status = 200): void {
  window.fetch = (async () => new Response(JSON.stringify(body), {
    status, headers: { 'Content-Type': 'application/json' },
  })) as typeof fetch;
}

beforeEach(() => {
  vi.resetModules();
  errors = vi.spyOn(console, 'error').mockImplementation(() => {});
});

afterEach(() => {
  window.fetch = originalFetch;
  errors.mockRestore();
});

it('weather: a missing seed rejects quietly and an empty one is a result', async () => {
  const { fetchWeatherAlerts } = await import('@/services/weather');
  respond({ data: {}, missing: ['weatherAlerts'] });
  await expect(fetchWeatherAlerts()).rejects.toThrow('No weather data');
  respond({ data: { weatherAlerts: { alerts: [] } } });
  await expect(fetchWeatherAlerts()).resolves.toEqual([]);
  // The empty list is not cached, so alerts issued afterwards show on the next load.
  respond({ data: { weatherAlerts: { alerts: [{ id: 'a1', event: 'Storm', severity: 'Severe' }] } } });
  await expect(fetchWeatherAlerts()).resolves.toHaveLength(1);
  expect(errors).not.toHaveBeenCalled();
});

it('PizzINT: no reading gives the unavailable status', async () => {
  const { fetchPizzIntStatus } = await import('@/services/pizzint');
  respond({ tensionPairs: [] });
  expect((await fetchPizzIntStatus()).locationsMonitored).toBe(0);
  expect(errors).not.toHaveBeenCalled();
});

it('IDMC events: an unpublished dataset gives an empty result', async () => {
  const { fetchDisplacementEvents } = await import('@/services/displacement');
  respond({ data: {}, missing: ['idmcIduDisplacement'] });
  const events = await fetchDisplacementEvents();
  expect([events.points.length, events.countries.length]).toEqual([0, 0]);
  expect(errors).not.toHaveBeenCalled();
});

it('cross-source signals: a 503 rejects quietly, so the panel can say unavailable', async () => {
  const { fetchCrossSourceSignals } = await import('@/services/cross-source-signals');
  respond({ message: 'Seed unavailable' }, 503);
  await expect(fetchCrossSourceSignals()).rejects.toMatchObject({ statusCode: 503 });
  expect(errors).not.toHaveBeenCalled();
});

it('cross-source signals: another server error still logs', async () => {
  const { fetchCrossSourceSignals } = await import('@/services/cross-source-signals');
  respond({ message: 'boom' }, 500);
  await fetchCrossSourceSignals();
  expect(errors).toHaveBeenCalled();
});
