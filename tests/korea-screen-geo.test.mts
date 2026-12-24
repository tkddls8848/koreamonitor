import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { describe, it } from 'node:test';

import { circleRing, provinceCenter, readProvinceShapes, shapeBounds, zoomForRadius } from '../src/korea/geo.ts';

const boundary = JSON.parse(readFileSync(new URL('../public/data/korea-provinces.geojson', import.meta.url), 'utf8')) as unknown;

describe('province shapes', () => {
  const shapes = readProvinceShapes(boundary);

  it('reads the 16 provinces of the boundary file by their codes', () => {
    assert.equal(shapes.length, 16);
    assert.equal(shapes.find((shape) => shape.code === '46')?.name, '전남광주통합특별시');
  });

  it('puts each badge inside the box of its province', () => {
    for (const shape of shapes) {
      const box = shapeBounds([shape]);
      const [lon, lat] = provinceCenter(shape);
      assert.ok(box && lon >= box.west && lon <= box.east && lat >= box.south && lat <= box.north, shape.name);
    }
  });

  it('keeps Seoul in the middle west of the country and Jeju in the south', () => {
    const [seoulLon, seoulLat] = provinceCenter(shapes.find((shape) => shape.code === '11')!);
    assert.ok(Math.abs(seoulLon - 126.99) < 0.2 && Math.abs(seoulLat - 37.56) < 0.2);
    const [, jejuLat] = provinceCenter(shapes.find((shape) => shape.code === '49')!);
    assert.ok(jejuLat < 33.7);
  });

  it('skips what is not a province and reads a file with nothing in it as no shapes', () => {
    assert.deepEqual(readProvinceShapes(null), []);
    assert.deepEqual(readProvinceShapes({ features: [{ properties: { code: 1, name: 2 }, geometry: null }, { properties: { code: '1', name: 'x' }, geometry: { type: 'Point', coordinates: [1, 2] } }] }), []);
  });

  it('bounds several shapes together', () => {
    const box = shapeBounds(shapes);
    assert.ok(box && box.west < 126.2 && box.east > 129.3 && box.south < 33.3 && box.north > 38);
  });
});

describe('the 5 km ring', () => {
  it('is a closed ring whose points are 5 km from the centre', () => {
    const ring = circleRing(37.48, 127.13, 5000);
    assert.equal(ring.length, 65);
    assert.deepEqual(ring[0], ring[64]);
    for (const [lon, lat] of ring) {
      const dLat = ((lat - 37.48) * Math.PI) / 180;
      const dLon = ((lon - 127.13) * Math.PI) / 180;
      const h = Math.sin(dLat / 2) ** 2 + Math.cos((37.48 * Math.PI) / 180) * Math.cos((lat * Math.PI) / 180) * Math.sin(dLon / 2) ** 2;
      const meters = 2 * 6_371_008.8 * Math.asin(Math.sqrt(h));
      assert.ok(Math.abs(meters - 5000) < 5, String(meters));
    }
  });
});

describe('zoom for the ring', () => {
  it('zooms a phone strip out further than a desktop pane, and keeps the ring in the pane', () => {
    const phone = zoomForRadius(37.5, 5000, 390, 144);
    const desktop = zoomForRadius(37.5, 5000, 950, 800);
    assert.ok(phone < desktop, `${phone} < ${desktop}`);
    assert.ok(phone >= 10 && phone <= 11, String(phone));
    assert.ok(desktop >= 11.5 && desktop <= 12.7, String(desktop));
    // MapLibre's 512 px tiles: the ring's radius in pixels at that zoom fits half the smaller side.
    const radiusPx = (zoom: number) => 5000 / ((78_271.51696 * Math.cos((37.5 * Math.PI) / 180)) / 2 ** zoom);
    assert.ok(radiusPx(desktop) <= 800 / 2 && radiusPx(desktop) >= 800 * 0.3, 'the ring fits a desktop pane');
    assert.ok(radiusPx(phone) > 144 / 2 && radiusPx(phone) <= 144, 'the ring fills a phone strip and runs past it');
  });

  it('never goes below 8 or above 13', () => {
    assert.equal(zoomForRadius(37.5, 5000, 10, 10) >= 8, true);
    assert.equal(zoomForRadius(37.5, 50, 2000, 2000), 13);
  });
});
