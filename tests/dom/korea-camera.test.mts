// @vitest-environment happy-dom
import { beforeEach, describe, expect, it, vi } from 'vitest';

const sessions: Array<{ destroyed: boolean; destroy: () => void; emit: (state: unknown) => void; options: { onState: (state: unknown) => void } }> = [];
let initialState: unknown = { phase: 'connecting', attempt: 1, of: 1, ready: false, tapToPlay: false };

vi.mock('../../src/korea/api.ts', () => ({
  fetchStream: vi.fn(async (id: string) => (id === 'pending' ? { streamUrl: '', reason: 'key_pending' } : id === 'nostream' ? { streamUrl: '', reason: 'upstream_error' } : { streamUrl: `https://cam.example/${id}.m3u8`, reason: '' })),
}));

vi.mock('@/services/live-video/session', () => ({
  openLiveVideo: vi.fn((_frame: HTMLElement, options: { onState: (state: unknown) => void }) => {
    const session = {
      destroyed: false,
      destroy() { this.destroyed = true; },
      emit: (state: unknown) => options.onState(state),
      options,
    };
    sessions.push(session);
    // The real session reports its first state before it returns.
    options.onState(initialState);
    return session;
  }),
}));

import { CameraPlayer, type CameraStatus } from '../../src/korea/camera.ts';

const last = <T,>(items: T[]): T | undefined => items[items.length - 1];
const settle = () => new Promise((resolve) => setTimeout(resolve, 0));

function setup() {
  const frame = document.createElement('div');
  const log: string[] = [];
  const player = new CameraPlayer(frame, (status: CameraStatus, camera) => log.push(`${camera.id}:${status.phase}${status.phase === 'failed' ? `:${status.reason}` : ''}`));
  return { frame, log, player };
}

beforeEach(() => {
  sessions.length = 0;
  initialState = { phase: 'connecting', attempt: 1, of: 1, ready: false, tapToPlay: false };
});

describe('the one video', () => {
  it('says an ITS camera cannot be opened until the key is approved', async () => {
    const { log, player } = setup();
    player.open({ id: 'pending', name: 'P' });
    await settle();
    expect(last(log)).toBe('pending:failed:국토부 ITS 인증키가 승인되기 전에는 이 카메라 영상을 열 수 없습니다.');
  });

  it('looks the stream up, connects, and says live only when the session says live', async () => {
    const { log, player } = setup();
    player.open({ id: 'a', name: 'A' });
    expect(log).toEqual(['a:resolving']);
    await settle();
    expect(log).toEqual(['a:resolving', 'a:connecting']);
    expect(log).not.toContain('a:live');
    sessions[0]?.emit({ phase: 'live', via: 'hls', title: null, author: null, watchUrl: null });
    expect(last(log)).toBe('a:live');
  });

  it('ends the video before another opens, so only one ever plays', async () => {
    const { player } = setup();
    player.open({ id: 'a', name: 'A' });
    await settle();
    player.open({ id: 'b', name: 'B' });
    await settle();
    expect(sessions.map((session) => session.destroyed)).toEqual([true, false]);
    expect(sessions.filter((session) => !session.destroyed).length).toBe(1);
  });

  it('ends a lookup that is still running when another camera is picked', async () => {
    const { log, player } = setup();
    player.open({ id: 'slow', name: 'S' });
    player.open({ id: 'b', name: 'B' });
    await settle();
    expect(sessions.length).toBe(1);
    expect(log.filter((line) => line.startsWith('slow:') && !line.endsWith('resolving'))).toEqual([]);
  });

  it('tears the connection down completely on stop and on close', async () => {
    const { frame, player } = setup();
    player.open({ id: 'a', name: 'A' });
    await settle();
    frame.append(document.createElement('video'));
    player.stop();
    expect(sessions[0]?.destroyed).toBe(true);
    expect(frame.childElementCount).toBe(0);
    expect(player.camera?.id).toBe('a');
    player.close();
    expect(player.camera).toBeNull();
  });

  it('opens again from the remembered camera after stop (a tab that comes back)', async () => {
    const { player } = setup();
    player.open({ id: 'a', name: 'A' });
    await settle();
    player.stop();
    player.open(player.camera ?? { id: '', name: '' });
    await settle();
    expect(sessions.length).toBe(2);
    expect(sessions[1]?.destroyed).toBe(false);
  });

  it('ignores a session that reports after the viewer moved on', async () => {
    const { log, player } = setup();
    player.open({ id: 'a', name: 'A' });
    await settle();
    player.open({ id: 'b', name: 'B' });
    await settle();
    const before = log.length;
    sessions[0]?.emit({ phase: 'live', via: 'hls', title: null, author: null, watchUrl: null });
    expect(log.length).toBe(before);
  });

  it('tells why when there is no stream address, and when the player cannot open it', async () => {
    const first = setup();
    first.player.open({ id: 'nostream', name: 'N' });
    await settle();
    expect(last(first.log)).toBe('nostream:failed:카메라 서버가 응답하지 않았습니다.');
    expect(sessions.length).toBe(0);

    const second = setup();
    second.player.open({ id: 'a', name: 'A' });
    await settle();
    last(sessions)?.emit({ phase: 'offline', reason: 'not-live', watchUrl: null });
    expect(last(second.log)).toBe('a:failed:지금은 송출 중이 아닙니다.');
    expect(last(sessions)?.destroyed).toBe(true);
  });

  it('ends the session at once when its very first state is a failure', async () => {
    initialState = { phase: 'offline', reason: 'unavailable', watchUrl: null };
    const { log, player } = setup();
    player.open({ id: 'a', name: 'A' });
    await settle();
    expect(last(log)).toBe('a:failed:영상이 열리지 않았습니다.');
    expect(sessions[0]?.destroyed).toBe(true);
  });

  it('does not call a stream live that the session could not verify', async () => {
    const { log, player } = setup();
    player.open({ id: 'a', name: 'A' });
    await settle();
    sessions[0]?.emit({ phase: 'unverified', reason: 'live-signal-missing', watchUrl: null });
    expect(last(log)).toBe('a:failed:실시간 영상인지 확인하지 못했습니다.');
    expect(log).not.toContain('a:live');
  });
});

describe('held while another screen shows', () => {
  it('plays nothing and looks nothing up, then plays the remembered camera on resume', async () => {
    const { log, player } = setup();
    player.open({ id: 'a', name: 'A' });
    await settle();
    player.hold();
    expect(sessions[0]?.destroyed).toBe(true);
    player.open({ id: 'b', name: 'B' });
    await settle();
    expect(sessions.length).toBe(1);
    expect(log.some((line) => line.startsWith('b:'))).toBe(false);
    player.resume();
    await settle();
    expect(sessions.length).toBe(2);
    expect(log).toContain('b:connecting');
  });
});
