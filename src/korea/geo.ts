/** Map geometry with no map: province centres and bounds, the 5 km ring, and the zoom that fits it. */

export type Position = readonly [number, number];
export type Ring = readonly Position[];

export interface ProvinceShape {
  readonly code: string;
  readonly name: string;
  /** Each polygon is an outer ring followed by holes. */
  readonly polygons: ReadonlyArray<ReadonlyArray<Ring>>;
}

export interface Bounds {
  readonly west: number;
  readonly south: number;
  readonly east: number;
  readonly north: number;
}

/** The whole of South Korea (DESIGN.md section 9). */
export const KOREA_VIEW: Bounds = { west: 125.7, south: 33.0, east: 129.8, north: 38.7 };

const isRecord = (value: unknown): value is Record<string, unknown> => typeof value === 'object' && value !== null;

function toRing(value: unknown): Ring {
  if (!Array.isArray(value)) return [];
  return value.flatMap((point): Position[] =>
    Array.isArray(point) && typeof point[0] === 'number' && typeof point[1] === 'number' ? [[point[0], point[1]]] : []);
}

/** The shapes in a boundary file; anything that is not a province with a code and a polygon is skipped. */
export function readProvinceShapes(collection: unknown): ProvinceShape[] {
  const features = isRecord(collection) && Array.isArray(collection.features) ? collection.features : [];
  const shapes: ProvinceShape[] = [];
  for (const feature of features) {
    if (!isRecord(feature) || !isRecord(feature.properties) || !isRecord(feature.geometry)) continue;
    const { code, name } = feature.properties;
    const { type, coordinates } = feature.geometry;
    if (typeof code !== 'string' || typeof name !== 'string' || !Array.isArray(coordinates)) continue;
    const polygons = type === 'Polygon' ? [coordinates] : type === 'MultiPolygon' ? coordinates : [];
    const read = polygons.map((polygon) => (Array.isArray(polygon) ? polygon.map(toRing).filter((ring) => ring.length >= 4) : []))
      .filter((polygon) => polygon.length > 0);
    if (read.length > 0) shapes.push({ code, name, polygons: read });
  }
  return shapes;
}

function ringArea(ring: Ring): number {
  let sum = 0;
  for (let index = 0; index < ring.length - 1; index += 1) {
    const [x1, y1] = ring[index] as Position;
    const [x2, y2] = ring[index + 1] as Position;
    sum += x1 * y2 - x2 * y1;
  }
  return sum / 2;
}

/** The centre of the largest outer ring: where a province's badge sits. */
export function provinceCenter(shape: ProvinceShape): Position {
  let best: Ring | null = null;
  let bestArea = 0;
  for (const polygon of shape.polygons) {
    const outer = polygon[0];
    if (!outer) continue;
    const area = Math.abs(ringArea(outer));
    if (area > bestArea) {
      best = outer;
      bestArea = area;
    }
  }
  if (!best) return [0, 0];
  const signed = ringArea(best);
  if (signed === 0) return best[0] as Position;
  let cx = 0;
  let cy = 0;
  for (let index = 0; index < best.length - 1; index += 1) {
    const [x1, y1] = best[index] as Position;
    const [x2, y2] = best[index + 1] as Position;
    const cross = x1 * y2 - x2 * y1;
    cx += (x1 + x2) * cross;
    cy += (y1 + y2) * cross;
  }
  return [cx / (6 * signed), cy / (6 * signed)];
}

export function shapeBounds(shapes: readonly ProvinceShape[]): Bounds | null {
  let west = Infinity;
  let south = Infinity;
  let east = -Infinity;
  let north = -Infinity;
  for (const shape of shapes) {
    for (const polygon of shape.polygons) {
      for (const [lon, lat] of polygon[0] ?? []) {
        west = Math.min(west, lon);
        east = Math.max(east, lon);
        south = Math.min(south, lat);
        north = Math.max(north, lat);
      }
    }
  }
  return Number.isFinite(west) ? { west, south, east, north } : null;
}

const EARTH_RADIUS_M = 6_371_008.8;

/** A polygon approximating the circle of `radiusM` metres round a point. */
export function circleRing(lat: number, lon: number, radiusM: number, steps = 64): Ring {
  const rad = Math.PI / 180;
  const angular = radiusM / EARTH_RADIUS_M;
  const ring: Position[] = [];
  for (let step = 0; step <= steps; step += 1) {
    const bearing = (step / steps) * 2 * Math.PI;
    const latitude = Math.asin(Math.sin(lat * rad) * Math.cos(angular) + Math.cos(lat * rad) * Math.sin(angular) * Math.cos(bearing));
    const longitude = lon * rad + Math.atan2(Math.sin(bearing) * Math.sin(angular) * Math.cos(lat * rad), Math.cos(angular) - Math.sin(lat * rad) * Math.sin(latitude));
    ring.push([longitude / rad, latitude / rad]);
  }
  return ring;
}

/** Metres per pixel at zoom 0 on the equator for MapLibre's 512 px tiles (the 256 px figure is 156543). */
const METERS_PER_PIXEL_ZOOM0 = 78_271.51696;

/**
 * The map zoom at which a circle of `radiusM` metres fills about 90% of the smaller side of a `width` x `height`
 * pane (a strip under 260 px: fills it and runs past): a phone's 144 px strip gets a wider view than a desktop pane, and neither gets one it cannot read.
 */
export function zoomForRadius(lat: number, radiusM: number, width: number, height: number): number {
  const side = Math.min(width, height);
  // A narrow strip (a phone's) is filled with place names rather than left mostly ring: the ring may run past its edges.
  const half = Math.max(40, side * (side < 260 ? 0.8 : 0.45));
  const metersPerPixelAtZoom0 = METERS_PER_PIXEL_ZOOM0 * Math.cos((lat * Math.PI) / 180);
  const zoom = Math.log2((half * metersPerPixelAtZoom0) / radiusM);
  return Math.min(13, Math.max(8, Math.round(zoom * 10) / 10));
}
