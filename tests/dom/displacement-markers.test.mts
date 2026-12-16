import assert from 'node:assert/strict';
import { test, beforeAll, expect, vi } from 'vitest';
import { MapContainer } from '@/components/MapContainer';
import { displacementFlowMarkers, internalDisplacementMarkers } from '@/components/displacement-marker';
import { initTestI18n } from './helpers/i18n.mts';

beforeAll(initTestI18n);

test('UNHCR routes require both valid endpoints and a positive count, and keep the top-50 limit', () => {
  const flow = { originCode: 'A', originName: 'Origin', asylumCode: 'B', asylumName: 'Asylum', refugees: 100,
    originLat: 0, originLon: 170, asylumLat: 0, asylumLon: -170 };
  const markers = displacementFlowMarkers([
    { ...flow, asylumLon: undefined }, { ...flow, originLat: NaN }, { ...flow, refugees: -1 },
    ...Array.from({ length: 60 }, () => flow),
  ]);
  assert.equal(markers.length, 50);
  assert.equal(Math.abs(markers[0]!.lon), 180, 'midpoint crosses the dateline, not Greenwich');
  assert.equal(markers[0]!.count, 100);
});

test('DTM keeps region and route counts separate and excludes unlocated rows', () => {
  const context = { countryName: 'Sudan', operation: 'Round 1', reportingDate: '2026-10-01', idps: 300 };
  const region = { ...context, pcode: 'SD01', name: 'Khartoum', lat: 15, lon: 32 };
  const route = { ...context, originName: 'Khartoum', destinationName: 'Darfur', originLat: 15, originLon: 32, destinationLat: 12, destinationLon: 24 };
  const markers = internalDisplacementMarkers({ operations: [], regions: [region, { ...region, lon: NaN }], routes: [route, { ...route, destinationLat: 91 }] });
  assert.deepEqual(markers.map(m => [m.kind, m.count]), [['dtm-route', 300], ['dtm-region', 300]]);
  assert.deepEqual(internalDisplacementMarkers({ operations: [], regions: [], routes: [] }), []);
});

for (const renderer of ['svg', 'deck'] as const) {
  test(`MapContainer forwards every displacement feed and empty refresh to ${renderer}`, () => {
    const selected = { setDisplacementFlows: vi.fn(), setInternalDisplacement: vi.fn() };
    const other = { setDisplacementFlows: vi.fn(), setInternalDisplacement: vi.fn() };
    const map = Object.create(MapContainer.prototype);
    Object.assign(map, { useDeckGL: renderer === 'deck',
      svgMap: renderer === 'svg' ? selected : other, deckGLMap: renderer === 'deck' ? selected : other });
    const flow = [{ originCode: 'A', originName: 'Origin', asylumCode: 'B', asylumName: 'Asylum', refugees: 100 }];
    const internal = { operations: [], regions: [], routes: [] };
    map.setDisplacementFlows(flow);
    expect(selected.setDisplacementFlows).toHaveBeenLastCalledWith(flow);
    expect(map.cachedDisplacementFlows).toBe(flow);
    map.setDisplacementFlows([]);
    expect(selected.setDisplacementFlows).toHaveBeenLastCalledWith([]);
    map.setInternalDisplacement(internal);
    expect(selected.setInternalDisplacement).toHaveBeenLastCalledWith(internal);
    expect(map.cachedInternalDisplacement).toBe(internal);
    for (const setter of Object.values(other)) expect(setter).not.toHaveBeenCalled();
  });
}
