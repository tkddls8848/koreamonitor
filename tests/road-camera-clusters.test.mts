import assert from 'node:assert/strict';
import { describe, it } from 'node:test';

import { createRoadCameraIndex, gridRoadCameras, ROAD_CAMERA_CLUSTER_MAX_ZOOM } from '../src/components/road-camera-clusters.ts';
import type { RoadCamera } from '../shared/road-cctv.ts';

const camera = (id: string, lat: number, lon: number): RoadCamera => ({ id, name: id, agency: 'a', type: 'urban', lat, lon });
// Three cameras around one junction and one far away.
const CAMERAS = [camera('a', 37.5, 127), camera('b', 37.5005, 127.0005), camera('c', 37.501, 127.001), camera('d', 35.1, 129)];
const KOREA: [number, number, number, number] = [124, 33, 132, 39];

describe('road camera clusters', () => {
  it('groups nearby cameras with their count when zoomed out, and keeps a lone one as a camera', () => {
    const index = createRoadCameraIndex(CAMERAS);
    const markers = index.markers(KOREA, 6);
    assert.deepEqual(markers.map((marker) => marker.kind).sort(), ['camera', 'cluster']);
    const cluster = markers.find((marker) => marker.kind === 'cluster');
    assert.ok(cluster && cluster.kind === 'cluster');
    assert.equal(cluster.count, 3);
    assert.deepEqual(index.members(cluster.clusterId, 10).map((entry) => entry.id).sort(), ['a', 'b', 'c']);
    assert.ok(index.expansionZoom(cluster.clusterId) > 6);
  });

  it('shows every camera on its own when zoomed in, and only those in view', () => {
    const index = createRoadCameraIndex(CAMERAS);
    const markers = index.markers([126.99, 37.49, 127.01, 37.51], ROAD_CAMERA_CLUSTER_MAX_ZOOM + 1);
    assert.deepEqual(markers.map((marker) => marker.id).sort(), ['a', 'b', 'c']);
    assert.ok(markers.every((marker) => marker.kind === 'camera'));
  });

  it('finds the cameras that share one spot, which no zoom could tell apart', () => {
    const twin = camera('a2', 37.50002, 127.00002);
    const index = createRoadCameraIndex([...CAMERAS, twin]);
    assert.deepEqual(index.sharing(CAMERAS[0]!).map((entry) => entry.id), ['a', 'a2']);
    assert.deepEqual(index.sharing(CAMERAS[3]!).map((entry) => entry.id), ['d']);
  });

  it('groups screen points by cell for the SVG map', () => {
    const groups = gridRoadCameras([
      { camera: CAMERAS[0]!, x: 10, y: 10 }, { camera: CAMERAS[1]!, x: 12, y: 14 }, { camera: CAMERAS[3]!, x: 200, y: 200 },
    ], 36);
    assert.deepEqual(groups.map((group) => [group.cameras.length, group.x, group.y]), [[2, 11, 12], [1, 200, 200]]);
  });
});
