import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import test from 'node:test';

import { buildProvinces, mergeGwangjuIntoJeonnam, simplifyLine, simplifyRing } from '../scripts/build-korea-provinces.mjs';
import { KOREA_PROVINCES } from '../shared/korea-provinces.ts';

const square = (x, y, size) => [[x, y], [x + size, y], [x + size, y + size], [x, y + size], [x, y]];
const reversed = (ring) => [...ring].reverse();

function inRing(point, ring) {
  let inside = false;
  for (let i = 0, j = ring.length - 1; i < ring.length; j = i, i += 1) {
    const [xi, yi] = ring[i];
    const [xj, yj] = ring[j];
    if ((yi > point[1]) !== (yj > point[1]) && point[0] < ((xj - xi) * (point[1] - yi)) / (yj - yi) + xi) inside = !inside;
  }
  return inside;
}
const inFeature = (feature, point) => {
  const polygons = feature.geometry.type === 'Polygon' ? [feature.geometry.coordinates] : feature.geometry.coordinates;
  return polygons.some(([outer, ...holes]) => inRing(point, outer) && !holes.some((hole) => inRing(point, hole)));
};

test('simplification drops points inside the tolerance and keeps the corners', () => {
  assert.deepEqual(simplifyLine([[0, 0], [1, 0.0001], [2, 0], [2, 2]], 0.01), [[0, 0], [2, 0], [2, 2]]);
  assert.equal(simplifyRing([[0, 0], [1, 0], [0, 0]], 0.01), null, 'a sliver is not an area');
  assert.equal(simplifyRing(square(0, 0, 1), 0.01).length, 5);
});

test('광주 is merged into 전남 by filling the hole it leaves, and stays separate when no hole matches', () => {
  const gwangju = square(5, 5, 1);
  const jeonnam = [[square(0, 0, 10), reversed(gwangju)]];
  const merged = mergeGwangjuIntoJeonnam(jeonnam, [[gwangju]]);
  assert.equal(merged.length, 1);
  assert.equal(merged[0].length, 1, 'the hole is gone');
  const apart = mergeGwangjuIntoJeonnam([[square(0, 0, 3)]], [[gwangju]]);
  assert.equal(apart.length, 2);
});

test('the committed boundary file has the 16 provinces, joined by the province codes, with 광주 inside 전남광주', () => {
  const file = JSON.parse(readFileSync(new URL('../public/data/korea-provinces.geojson', import.meta.url), 'utf8'));
  assert.deepEqual(file.features.map((feature) => feature.properties.code).sort(), KOREA_PROVINCES.map((province) => province.code).sort());
  for (const feature of file.features) {
    assert.equal(feature.properties.name, KOREA_PROVINCES.find((province) => province.code === feature.properties.code).name);
  }
  const jeonnamGwangju = file.features.find((feature) => feature.properties.code === '46');
  assert.ok(inFeature(jeonnamGwangju, [126.9, 35.18]), 'downtown 광주 belongs to the merged province, not to a hole');
  assert.ok(inFeature(jeonnamGwangju, [126.46, 34.81]), '무안 too');
  assert.ok(inFeature(file.features.find((feature) => feature.properties.code === '11'), [126.978, 37.566]));
  assert.ok(!file.features.some((feature) => feature.properties.code === '29'));
  assert.ok(readFileSync(new URL('../public/data/korea-provinces.geojson', import.meta.url)).length < 120_000, 'a small file');
  const rebuilt = buildProvinces({ features: [] .concat(file.features.map((feature) => ({ properties: { iso_a2: 'KR', iso_3166_2: `KR-${feature.properties.code}`, name: feature.properties.nameEn }, geometry: feature.geometry }))).concat([{ properties: { iso_a2: 'KR', iso_3166_2: 'KR-29', name: 'Gwangju' }, geometry: { type: 'Polygon', coordinates: [square(0, 0, 1)] } }]) });
  assert.equal(rebuilt.features.length, 16);
});
