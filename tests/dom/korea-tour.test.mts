// @vitest-environment happy-dom
import { readFileSync } from 'node:fs';
import path from 'node:path';

import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

interface Session {
  destroyed: boolean;
  entry: string;
  emit: (state: unknown) => void;
}
const sessions: Session[] = [];
const lookups: string[] = [];

vi.mock('../../src/korea/api.ts', () => ({
  fetchStream: vi.fn(async (id: string) => {
    lookups.push(id);
    return { streamUrl: `https://cam.example/${id}.m3u8`, reason: '' };
  }),
  fetchPlaceWeather: vi.fn(async () => ({ available: true, temperatureC: 2.2, weatherCode: 0, observedAt: 0, sunriseAt: 0, sunsetAt: 0 })),
}));

vi.mock('@/services/live-video/session', () => ({
  openLiveVideo: vi.fn((frame: HTMLElement, options: { source: { entries: string[] }; onState: (state: unknown) => void }) => {
    const session = { destroyed: false, entry: options.source.entries[0] ?? '', emit: (state: unknown) => options.onState(state) };
    sessions.push(session);
    frame.append(document.createElement('video'));
    options.onState({ phase: 'connecting', attempt: 1, of: 1, ready: false, tapToPlay: false });
    return { destroy: () => { session.destroyed = true; }, setMuted: () => {}, setPaused: () => {}, retry: () => {} };
  }),
}));

import { SETTLE_MS, TourScreen } from '../../src/korea/tour.ts';
import { DWELL_MS, placesIn, SKIP_MS } from '../../src/korea/tour-model.ts';

const LIVE = { phase: 'live', via: 'video', title: null, author: null, watchUrl: null };
const OFF = { phase: 'offline', reason: 'not-live', watchUrl: null };
const byId = (id: string) => document.getElementById(id) as HTMLElement;
const open = () => sessions.filter((session) => !session.destroyed);
const settle = () => vi.advanceTimersByTimeAsync(SETTLE_MS);
const last = () => sessions[sessions.length - 1] as Session;

let screen: TourScreen;
const shown: string[] = [];

function setHidden(hidden: boolean): void {
  Object.defineProperty(document, 'hidden', { configurable: true, get: () => hidden });
  document.dispatchEvent(new Event('visibilitychange'));
}

beforeEach(() => {
  vi.useFakeTimers();
  sessions.length = 0;
  lookups.length = 0;
  shown.length = 0;
  localStorage.clear();
  const html = readFileSync(path.resolve(__dirname, '../../korea.html'), 'utf8');
  document.body.innerHTML = /<body>([\s\S]*)<\/body>/.exec(html)![1]!.replace(/<script[\s\S]*?<\/script>/g, '');
  setHidden(false);
  screen = new TourScreen({ onPlace: (id) => shown.push(id) });
});

afterEach(() => {
  screen.hide();
  vi.useRealTimers();
});

describe('the 구경 screen', () => {
  it('starts at the first neighbourhood and says 실시간 only when the player does', async () => {
    screen.show(null);
    expect(byId('tour-name').textContent).toBe(placesIn('동네')[0]!.name);
    await settle();
    expect(byId('tour-state').textContent).toBe('연결 중');
    last().emit(LIVE);
    expect(byId('tour-state').textContent).toBe('실시간');
    expect(byId('tour-weather').textContent).toBe('2° 맑음');
    expect(open()).toHaveLength(1);
  });

  it('looks up only the camera the viewer stops on', async () => {
    const list = placesIn('동네');
    screen.show(list[0]!.id);
    await settle();
    const next = byId('tour-next');
    for (let step = 1; step <= 4; step += 1) {
      next.click();
      await vi.advanceTimersByTimeAsync(100);
    }
    await settle();
    expect(list[4]!.video.kind).toBe('camera');
    expect(lookups).toEqual(['utic-L370119']);
    expect(open()).toHaveLength(1);
    expect(shown[shown.length - 1]).toBe(list[4]!.id);
  });

  it('keeps an off place the viewer picked, and offers retry and the next one', async () => {
    screen.show(null);
    await settle();
    byId('tour-auto').click();
    last().emit(OFF);
    await vi.advanceTimersByTimeAsync(DWELL_MS * 2);
    expect(byId('tour-name').textContent).toBe(placesIn('동네')[0]!.name);
    expect(byId('tour-notice').hidden).toBe(false);
    expect([...byId('tour-notice').querySelectorAll('button')].map((button) => button.textContent)).toEqual(['다시 시도', '다음 장소']);
  });

  it('moves on by itself, skipping what is off, and stops after a round with nothing live', async () => {
    const list = placesIn('동네');
    screen.show(list[0]!.id);
    await settle();
    byId('tour-auto').click();
    last().emit(LIVE);
    await vi.advanceTimersByTimeAsync(DWELL_MS);
    expect(byId('tour-name').textContent).toBe(list[1]!.name);
    for (let step = 0; step < list.length; step += 1) {
      await settle();
      last().emit(OFF);
      await vi.advanceTimersByTimeAsync(SKIP_MS);
    }
    expect(byId('tour-auto').getAttribute('aria-pressed')).toBe('false');
    expect(byId('tour-auto-note').textContent).toContain('멈췄습니다');
  });

  it('ends the video and the timers when the page is hidden, and opens again on return', async () => {
    screen.show(null);
    await settle();
    byId('tour-auto').click();
    last().emit(LIVE);
    setHidden(true);
    expect(open()).toHaveLength(0);
    await vi.advanceTimersByTimeAsync(DWELL_MS * 3);
    expect(vi.getTimerCount()).toBe(0);
    expect(byId('tour-name').textContent).toBe(placesIn('동네')[0]!.name);
    setHidden(false);
    await settle();
    expect(open()).toHaveLength(1);
  });

  it('ends everything when the screen is left', async () => {
    screen.show(null);
    await settle();
    last().emit(LIVE);
    screen.hide();
    expect(open()).toHaveLength(0);
    expect(byId('tour-frame').childElementCount).toBe(0);
    expect(vi.getTimerCount()).toBe(0);
    screen.hide();
  });

  it('links the official pages once each, in a new window', () => {
    screen.show(null);
    const links = [...byId('tour-official').querySelectorAll('a')];
    expect(links.length).toBe(4);
    for (const link of links) {
      expect(link.getAttribute('target')).toBe('_blank');
      expect(link.getAttribute('rel')).toBe('noopener noreferrer');
    }
  });
});
