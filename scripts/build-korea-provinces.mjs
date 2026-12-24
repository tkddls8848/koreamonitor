#!/usr/bin/env node
// Builds public/data/korea-provinces.geojson, the 시도 boundaries KoreaMonitor paints warnings and alerts on.
//
// Source: Natural Earth 10m admin-1 (public domain, https://www.naturalearthdata.com/about/terms-of-use/).
//   node scripts/build-korea-provinces.mjs <ne_10m_admin_1_states_provinces.geojson> [output]
// The input file is not kept in the repository: download it from
// https://raw.githubusercontent.com/nvkelso/natural-earth-vector/master/geojson/ne_10m_admin_1_states_provinces.geojson
//
// Features carry `code` (ISO 3166-2:KR suffix, the join key of shared/korea-provinces.ts), `name` and `nameEn`.
// 광주 (KR-29) and 전남 (KR-46) became one province in 2026, 전남광주통합특별시: 광주 lies wholly inside 전남, whose
// outline has it as a hole, so the hole is removed and 광주 is not a feature of its own. The merged feature has code 46.
import { readFileSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';

import { KOREA_PROVINCES } from '../shared/korea-provinces.ts';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
export const DEFAULT_OUTPUT = path.join(ROOT, 'public', 'data', 'korea-provinces.geojson');
/** Degrees; about 200 m. A province outline at national scale needs no more. */
export const SIMPLIFY_TOLERANCE = 0.002;
const DECIMALS = 4;

const GWANGJU = 'KR-29';
const JEONNAM = 'KR-46';
const MERGED_CODE = '46';

const round = (value) => Number(value.toFixed(DECIMALS));

function segmentDistance([px, py], [ax, ay], [bx, by]) {
  const dx = bx - ax;
  const dy = by - ay;
  const length = dx * dx + dy * dy;
  const t = length === 0 ? 0 : Math.max(0, Math.min(1, ((px - ax) * dx + (py - ay) * dy) / length));
  return Math.hypot(px - (ax + t * dx), py - (ay + t * dy));
}

/** Douglas-Peucker on an open run of points; the ends stay. */
export function simplifyLine(points, tolerance) {
  if (points.length <= 2) return points;
  const keep = new Uint8Array(points.length);
  keep[0] = 1;
  keep[points.length - 1] = 1;
  const stack = [[0, points.length - 1]];
  while (stack.length > 0) {
    const [from, to] = stack.pop();
    let farthest = -1;
    let at = from;
    for (let i = from + 1; i < to; i += 1) {
      const d = segmentDistance(points[i], points[from], points[to]);
      if (d > farthest) { farthest = d; at = i; }
    }
    if (farthest > tolerance) {
      keep[at] = 1;
      stack.push([from, at], [at, to]);
    }
  }
  return points.filter((_p, i) => keep[i] === 1);
}

/** A closed ring, simplified; null when too little is left to be an area. */
export function simplifyRing(ring, tolerance) {
  const open = ring.slice(0, -1);
  const simple = simplifyLine([...open, open[0]], tolerance);
  const closed = simple.map(([x, y]) => [round(x), round(y)]);
  const deduped = closed.filter((p, i) => i === 0 || p[0] !== closed[i - 1][0] || p[1] !== closed[i - 1][1]);
  return deduped.length >= 4 ? deduped : null;
}

const polygonsOf = (geometry) => (geometry.type === 'Polygon' ? [geometry.coordinates] : geometry.coordinates);

const pointKey = ([x, y]) => `${x},${y}`;
const sameVertices = (a, b) => {
  const keys = new Set(a.map(pointKey));
  return a.length === b.length && b.every((point) => keys.has(pointKey(point)));
};

/** 전남 with 광주's hole filled. When no hole matches, 광주 stays as a polygon of its own. */
export function mergeGwangjuIntoJeonnam(jeonnamPolygons, gwangjuPolygons) {
  const outline = gwangjuPolygons[0]?.[0];
  let filled = 0;
  const polygons = jeonnamPolygons.map(([outer, ...holes]) => [outer, ...holes.filter((hole) => {
    const matches = outline !== undefined && sameVertices(hole, outline);
    if (matches) filled += 1;
    return !matches;
  })]);
  return filled > 0 ? polygons : [...polygons, ...gwangjuPolygons];
}

export function buildProvinces(source, tolerance = SIMPLIFY_TOLERANCE) {
  const rows = source.features.filter((feature) => feature.properties?.iso_a2 === 'KR');
  const byIso = new Map(rows.map((feature) => [feature.properties.iso_3166_2, feature]));
  const features = [];
  for (const province of KOREA_PROVINCES) {
    const iso = `KR-${province.code}`;
    const feature = byIso.get(iso);
    if (!feature) throw new Error(`Natural Earth has no ${iso} (${province.name})`);
    let polygons = polygonsOf(feature.geometry);
    if (iso === JEONNAM) {
      const gwangju = byIso.get(GWANGJU);
      if (!gwangju) throw new Error('Natural Earth has no KR-29 (광주) to merge');
      polygons = mergeGwangjuIntoJeonnam(polygons, polygonsOf(gwangju.geometry));
    }
    const simplified = polygons
      .map(([outer, ...holes]) => {
        const shell = simplifyRing(outer, tolerance);
        return shell ? [shell, ...holes.map((hole) => simplifyRing(hole, tolerance)).filter(Boolean)] : null;
      })
      .filter(Boolean);
    features.push({
      type: 'Feature',
      properties: { code: province.code, name: province.name, nameEn: feature.properties.name },
      geometry: simplified.length === 1
        ? { type: 'Polygon', coordinates: simplified[0] }
        : { type: 'MultiPolygon', coordinates: simplified },
    });
  }
  return { type: 'FeatureCollection', features };
}

if (process.argv[1] && pathToFileURL(path.resolve(process.argv[1])).href === import.meta.url) {
  const [input, output = DEFAULT_OUTPUT] = process.argv.slice(2);
  if (!input) {
    console.error('usage: node scripts/build-korea-provinces.mjs <ne_10m_admin_1_states_provinces.geojson> [output]');
    process.exit(2);
  }
  const result = buildProvinces(JSON.parse(readFileSync(input, 'utf8')));
  const text = JSON.stringify(result);
  writeFileSync(output, `${text}\n`);
  const points = text.match(/\],\[/g)?.length ?? 0;
  console.log(`${result.features.length} provinces, ~${points} points, ${(text.length / 1024).toFixed(1)} KB -> ${output}`);
}
