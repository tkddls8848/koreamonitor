import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { mountRoadCameraPlayer, type RoadCameraPlayer } from '@/components/road-camera-player';
import { LIVE_VIDEO_TIMING } from '@/services/live-video/model';
import type { RoadCamera } from '../../shared/road-cctv';

const hlsjs = vi.hoisted(() => {
  type Listener = (event: string, data: unknown) => void;
  const instances: FakeHls[] = [];

  /** Stands in for hls.js: the test plays the part of the playlist loader. */
  class FakeHls {
    static readonly Events = { LEVEL_LOADED: 'hlsLevelLoaded', ERROR: 'hlsError', BUFFER_CREATED: 'hlsBufferCreated' } as const;
    static isSupported(): boolean {
      return true;
    }

    readonly listeners = new Map<string, Listener>();
    destroyed = false;
    source = '';

    constructor() {
      instances.push(this);
    }

    on(event: string, listener: Listener): void {
      this.listeners.set(event, listener);
    }

    loadSource(url: string): void {
      this.source = url;
    }

    attachMedia(): void {}

    destroy(): void {
      this.destroyed = true;
    }

    emit(event: string, data: unknown): void {
      this.listeners.get(event)?.(event, data);
    }
  }

  return { FakeHls, instances };
});

vi.mock('hls.js', () => ({ default: hlsjs.FakeHls }));

const lastHls = () => hlsjs.instances[hlsjs.instances.length - 1]!;

const CAMERA: RoadCamera = { id: 'utic-L010174', name: '가상 <교차로>', agency: '서울교통정보센터', type: 'urban', lat: 37.5, lon: 127 };
const STREAM = 'https://city.example.test/live/1.stream/playlist.m3u8';
const ok = { streamUrl: STREAM, reason: '' };

let player: RoadCameraPlayer | undefined;

beforeEach(() => {
  vi.useFakeTimers();
  hlsjs.instances.length = 0;
});

afterEach(() => {
  player?.destroy();
  player = undefined;
  document.body.innerHTML = '';
  vi.useRealTimers();
});

function mount(fetchStream: (id: string, signal: AbortSignal) => Promise<{ streamUrl: string; reason: string }>) {
  const host = document.createElement('div');
  document.body.appendChild(host);
  player = mountRoadCameraPlayer(host, CAMERA, fetchStream);
  const status = () => host.querySelector<HTMLElement>('[role="status"]')!;
  return { host, status, video: () => host.querySelector('video'), retry: () => host.querySelector<HTMLButtonElement>('button') };
}

const settle = () => vi.advanceTimersByTimeAsync(0);

/** The playlist loads and the media clock moves, which is what the player counts as live. */
async function playThrough(video: HTMLVideoElement): Promise<void> {
  lastHls().emit('hlsLevelLoaded', { details: { live: true } });
  Object.defineProperty(video, 'paused', { configurable: true, value: false });
  for (let second = 0; second < 3; second += 1) {
    video.currentTime += 1;
    await vi.advanceTimersByTimeAsync(LIVE_VIDEO_TIMING.pollMs);
  }
}

describe('road camera player', () => {
  it('looks up the address, plays it muted, and says live only once the video advances', async () => {
    const fetchStream = vi.fn(async () => ok);
    const view = mount(fetchStream);
    expect(view.status().dataset.state).toBe('resolving');
    await settle();

    expect(fetchStream).toHaveBeenCalledWith('utic-L010174', expect.any(AbortSignal));
    const video = view.video()!;
    expect(video.muted).toBe(true);
    expect(lastHls().source).toBe(STREAM);
    expect(view.status().dataset.state).toBe('connecting');
    expect(view.retry()).toBeNull();

    await playThrough(video);
    expect(view.status().dataset.state).toBe('live');
  });

  it('plays through hls.js even where the browser claims to play HLS itself', async () => {
    // Chrome's own HLS player never started the Busan streams that hls.js plays.
    vi.spyOn(HTMLMediaElement.prototype, 'canPlayType').mockReturnValue('maybe');
    const view = mount(async () => ok);
    await settle();
    expect(lastHls().source).toBe(STREAM);
    expect(view.video()!.getAttribute('src')).toBeNull();
  });

  it('explains an agency without HLS and offers a retry, with no video', async () => {
    const fetchStream = vi.fn(async () => ({ streamUrl: '', reason: 'not_supported' }));
    const view = mount(fetchStream);
    await settle();

    expect(view.status().dataset.state).toBe('failed');
    expect(view.status().dataset.reason).toBe('not_supported');
    expect(view.video()).toBeNull();

    view.retry()!.click();
    await settle();
    expect(fetchStream).toHaveBeenCalledTimes(2);
  });

  it('shows a failed lookup as an upstream error', async () => {
    const view = mount(async () => { throw new Error('HTTP 500'); });
    await settle();
    expect(view.status().dataset.reason).toBe('upstream_error');
    expect(view.retry()).not.toBeNull();
  });

  it('drops a stream that dies, removes its video, and retries with a fresh address', async () => {
    const fetchStream = vi.fn(async () => ok);
    const view = mount(fetchStream);
    await settle();
    lastHls().emit('hlsError', { fatal: true, details: 'manifestLoadError', response: { code: 404 } });
    // The shared session reads a failure on its next poll.
    await vi.advanceTimersByTimeAsync(LIVE_VIDEO_TIMING.pollMs);

    expect(view.status().dataset.state).toBe('failed');
    expect(view.status().dataset.reason).toBe('stream_unavailable');
    expect(view.video()).toBeNull();

    view.retry()!.click();
    await settle();
    expect(fetchStream).toHaveBeenCalledTimes(2);
    expect(view.video()).not.toBeNull();
    expect(view.status().dataset.state).toBe('connecting');
  });

  it('cuts the connection the moment it is destroyed', async () => {
    const view = mount(async () => ok);
    await settle();
    const hls = lastHls();
    player!.destroy();
    expect(hls.destroyed).toBe(true);
    expect(view.video()).toBeNull();
  });

  it('mounts nothing when it is destroyed while still looking up', async () => {
    let signal: AbortSignal | undefined;
    let answer: (value: typeof ok) => void = () => {};
    const view = mount((_id, given) => {
      signal = given;
      return new Promise((resolve) => { answer = resolve; });
    });
    player!.destroy();
    answer(ok);
    await settle();
    expect(signal!.aborted).toBe(true);
    expect(view.video()).toBeNull();
    expect(hlsjs.instances).toHaveLength(0);
  });
});
