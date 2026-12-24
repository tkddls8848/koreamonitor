import assert from 'node:assert/strict';
import { describe, it } from 'node:test';

import { distanceMeters, type KoreaIncident } from '../shared/korea-incidents.ts';
import type { RoadCamera } from '../shared/road-cctv.ts';
import { toIncidentMessage } from '../server/worldmonitor/infrastructure/v1/list-korea-incidents.ts';
import { nearestRoadCameras, NEARBY_LIMIT, NEARBY_RADIUS_METERS } from '../server/worldmonitor/infrastructure/v1/list-nearby-road-cameras.ts';

// Synthetic cameras around the Songpa IC accident point of the 2026-12-24 samples.
const POINT = { lat: 37.482665, lon: 127.135521 };
const camera = (id: string, dLat: number, dLon: number, type: RoadCamera['type'] = 'expressway'): RoadCamera => ({
  id, name: `카메라 ${id}`, agency: '가상센터', type, lat: POINT.lat + dLat, lon: POINT.lon + dLon,
});

describe('nearest road cameras', () => {
  it('returns the cameras inside 5 km, nearest first, with their distances in metres', () => {
    const cameras = [camera('far', 0.03, 0), camera('near', 0.001, 0), camera('mid', 0, 0.01), camera('out', 0.06, 0)];
    const found = nearestRoadCameras(cameras, POINT.lat, POINT.lon);
    assert.deepEqual(found.map((entry) => entry.id), ['near', 'mid', 'far']);
    assert.deepEqual(found.map((entry) => entry.distanceM), found.map((entry) => Math.round(distanceMeters(POINT.lat, POINT.lon, entry.lat, entry.lon))));
    assert.ok(found.every((entry) => entry.distanceM <= NEARBY_RADIUS_METERS));
    assert.ok(found[0].distanceM >= 100 && found[0].distanceM <= 120);
  });

  it('keeps at most five', () => {
    const cameras = Array.from({ length: 12 }, (_v, index) => camera(`c${index}`, 0.0005 * (index + 1), 0));
    const found = nearestRoadCameras(cameras, POINT.lat, POINT.lon);
    assert.equal(found.length, NEARBY_LIMIT);
    assert.deepEqual(found.map((entry) => entry.id), ['c0', 'c1', 'c2', 'c3', 'c4']);
  });

  it('draws the 5 km line by true distance, not by a box', () => {
    // 0.045 degrees of latitude is about 5.0 km; the corner of the box is about 7 km away.
    const cameras = [camera('inside', 0.04, 0), camera('boxCorner', 0.04, 0.05), camera('justOutside', 0.046, 0)];
    assert.deepEqual(nearestRoadCameras(cameras, POINT.lat, POINT.lon).map((entry) => entry.id), ['inside']);
  });

  it('says nothing nearby with an empty array, and handles an empty list', () => {
    assert.deepEqual(nearestRoadCameras([camera('far', 0.5, 0.5)], POINT.lat, POINT.lon), []);
    assert.deepEqual(nearestRoadCameras([], POINT.lat, POINT.lon), []);
  });

  it('carries only the camera fields and no stream address', () => {
    const [found] = nearestRoadCameras([camera('a', 0.001, 0, 'river')], POINT.lat, POINT.lon);
    assert.deepEqual(Object.keys(found).sort(), ['agency', 'distanceM', 'id', 'lat', 'lon', 'name', 'type']);
    assert.equal(found.type, 'river');
  });
});

describe('incident message', () => {
  const base: KoreaIncident = {
    id: 'x', kind: '기상', subtype: '풍랑주의보', title: '풍랑주의보', text: '풍랑주의보 : 남해동부바깥먼바다', startedAt: 0, expectedEndAt: 0, updatedAt: 5,
    lat: null, lon: null, provinces: [], areaNames: ['남해동부바깥먼바다'], unmappedAreas: ['남해동부바깥먼바다'], roadName: '', direction: '', magnitude: 0,
    level: '주의보', construction: false, sources: [{ source: 'kma-warning', reportId: '1', reportedAt: 5, text: 'a' }],
  };

  it('says an incident with neither a point nor a province has an unknown location', () => {
    const message = toIncidentMessage(base);
    assert.equal(message.locationUnknown, true);
    assert.equal(message.hasCoordinates, false);
    assert.deepEqual(message.unmappedAreas, ['남해동부바깥먼바다']);
  });

  it('does not call a warning with some provinces located unknown, nor an incident with a point', () => {
    assert.equal(toIncidentMessage({ ...base, provinces: ['46'] }).locationUnknown, false);
    const point = toIncidentMessage({ ...base, lat: 37.4, lon: 127.1 });
    assert.equal(point.locationUnknown, false);
    assert.equal(point.hasCoordinates, true);
    assert.deepEqual([point.lat, point.lon], [37.4, 127.1]);
  });
});
