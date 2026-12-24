import assert from 'node:assert/strict';
import { describe, it } from 'node:test';

import { buildEconomicCalendarResponse } from '../server/worldmonitor/economic/v1/get-economic-calendar.ts';
import { buildEarningsCalendarResponse } from '../server/worldmonitor/market/v1/list-earnings-calendar.ts';

describe('calendar handler ranges', () => {
  it('filters economic events inclusively and echoes the effective request bounds', () => {
    const response = buildEconomicCalendarResponse({
      events: [
        { event: 'old', country: 'US', date: '2026-08-20', impact: '', actual: '', estimate: '', previous: '', unit: '' },
        { event: 'first', country: 'US', date: '2026-08-21', impact: '', actual: '', estimate: '', previous: '', unit: '' },
        { event: 'last', country: 'US', date: '2026-08-22', impact: '', actual: '', estimate: '', previous: '', unit: '' },
      ],
      fromDate: '2026-08-20',
      toDate: '2026-08-22',
      total: 3,
      unavailable: false,
      asOf: '2026-08-21T12:00:00.000Z',
    }, { fromDate: '2026-08-21', toDate: '2026-08-22' });

    assert.deepEqual(response.events.map((event) => event.event), ['first', 'last']);
    assert.equal(response.asOf, '2026-08-21T12:00:00.000Z');
    assert.deepEqual(
      { fromDate: response.fromDate, toDate: response.toDate, total: response.total, unavailable: response.unavailable },
      { fromDate: '2026-08-21', toDate: '2026-08-22', total: 2, unavailable: false },
    );
  });

  it('returns an available empty earnings window instead of claiming source failure', () => {
    const response = buildEarningsCalendarResponse({
      earnings: [{
        symbol: 'WM', company: 'World Monitor', date: '2026-08-20', hour: '',
        epsEstimate: 1, revenueEstimate: 2, epsActual: 0, revenueActual: 0,
        hasActuals: false, surpriseDirection: '',
      }],
    }, { fromDate: '2026-08-21', toDate: '2026-08-22' });

    assert.deepEqual(response.earnings, []);
    assert.deepEqual(
      { fromDate: response.fromDate, toDate: response.toDate, total: response.total, unavailable: response.unavailable },
      { fromDate: '2026-08-21', toDate: '2026-08-22', total: 0, unavailable: false },
    );
  });
});
