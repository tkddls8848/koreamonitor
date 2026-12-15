import assert from 'node:assert/strict';
import { test } from 'node:test';

import { fetchGdacs } from '../scripts/seed-natural-events.mjs';

// GDACS lists finished droughts on its map with iscurrent=false and a
// still-orange alert level (probed 2026-12-16: drought 1018332, started
// 2025-12, iscurrent false, Orange). They showed as open natural events.

const NOW = Date.parse('2026-12-16T12:00:00.000Z');

function drought(eventid, alertlevel, iscurrent, fromdate) {
  return {
    type: 'Feature',
    geometry: { type: 'Point', coordinates: [10 + eventid % 50, 20] },
    properties: { eventtype: 'DR', eventid, alertlevel, name: `Drought ${eventid}`, description: 'Drought', fromdate, iscurrent, url: { report: 'https://www.gdacs.org/report' } },
  };
}

test('a drought that GDACS no longer marks current is not published', async () => {
  const features = [
    drought(1023877, 'Orange', 'true', '2022-09-21T00:00:00'),
    drought(1018332, 'Orange', 'false', '2025-12-21T00:00:00'),
    drought(1027450, 'Orange', false, '2026-05-21T00:00:00'),
  ];
  const fetchFn = async (input) => {
    const url = new URL(String(input));
    const type = url.searchParams.get('eventtype') || url.searchParams.get('eventlist');
    return Response.json({ type: 'FeatureCollection', features: type === 'DR' ? features : [] });
  };
  const { events } = await fetchGdacs(fetchFn, { now: NOW });
  assert.deepEqual(events.map((event) => event.id), ['gdacs-DR-1023877']);
});
