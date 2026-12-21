import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import type { RoadCamera } from '../../shared/road-cctv';

const players = vi.hoisted(() => [] as Array<{ id: string; destroyed: boolean }>);

vi.mock('@/components/road-camera-player', () => ({
  mountRoadCameraPlayer: (_host: HTMLElement, camera: { id: string }) => {
    const player = { id: camera.id, destroyed: false };
    players.push(player);
    return { destroy: () => { player.destroyed = true; } };
  },
}));

const { MapPopup } = await import('@/components/MapPopup');

const camera = (id: string, name: string): RoadCamera => ({ id, name, agency: '가상센터', type: 'urban', lat: 37.5, lon: 127 });
const A = camera('utic-L1', '가상 <A>');
const B = camera('utic-L2', '가상 B');

let popup: InstanceType<typeof MapPopup>;

beforeEach(() => {
  players.length = 0;
  popup = new MapPopup(document.body);
});

afterEach(() => {
  popup.hide();
  document.body.innerHTML = '';
});

const open = () => players.filter((player) => !player.destroyed).map((player) => player.id);

describe('road camera popup', () => {
  it('plays one camera at a time and cuts it when the popup closes', () => {
    popup.show({ type: 'roadCamera', data: A, x: 10, y: 10 });
    popup.show({ type: 'roadCamera', data: B, x: 20, y: 20 });
    expect(open()).toEqual(['utic-L2']);
    document.querySelector<HTMLButtonElement>('.map-popup .popup-close')!.click();
    expect(open()).toEqual([]);
    expect(document.querySelector('.map-popup')).toBeNull();
  });

  it('closes only its own kind of popup when the layer is switched off', () => {
    popup.show({ type: 'roadCamera', data: A, x: 10, y: 10 });
    popup.hideIfType('reservoirLevel');
    expect(open()).toEqual(['utic-L1']);
    popup.hideIfType('roadCamera', 'roadCameraCluster');
    expect(open()).toEqual([]);
    expect(document.querySelector('.map-popup')).toBeNull();
  });

  it('shows a camera name as text and starts the player only once one is picked from a list', () => {
    popup.show({ type: 'roadCameraCluster', data: { cameras: [A, B], total: 2 }, x: 10, y: 10 });
    expect(players).toHaveLength(0);
    const buttons = document.querySelectorAll<HTMLButtonElement>('[data-road-camera-index]');
    expect([...buttons].map((button) => button.querySelector('span')!.textContent)).toEqual(['가상 <A>', '가상 B']);
    buttons[1]!.click();
    expect(open()).toEqual(['utic-L2']);
    expect(document.querySelectorAll('.map-popup')).toHaveLength(1);
  });
});

describe('road camera marks on the SVG map', () => {
  it('asks for a redraw when the zoom crosses a grouping step, and only with the layer on', async () => {
    const { MapComponent } = await import('@/components/Map');
    const changed = (zoom: number, on: boolean) => {
      // The two layers that already redraw on zoom are off and marked hidden, so they report no change.
      const wrapper = document.createElement('div');
      wrapper.setAttribute('data-layer-hidden-bases', 'true');
      wrapper.setAttribute('data-layer-hidden-nuclear', 'true');
      const map = Object.assign(Object.create(MapComponent.prototype), {
        state: { zoom, layers: { roadCctv: on, bases: false, nuclear: false } },
        roadCameras: [A],
        roadCameraZoomStep: 0,
        layerZoomOverrides: {},
        wrapper,
        worldOverviewView: null,
      }) as { updateZoomLayerVisibility(): boolean };
      return map.updateZoomLayerVisibility();
    };
    expect(changed(1, true)).toBe(false);
    expect(changed(4, true)).toBe(true);
    expect(changed(4, false)).toBe(false);
  });
});
