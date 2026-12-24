/**
 * The one video of the 구경 screen: a road camera (its address is looked up when it is opened) or a YouTube live
 * video, both played muted through the shared live-video session. "live" is reported only when that session has
 * confirmed live playback. close() ends the lookup, the player and its timers.
 */
import { openLiveVideo, type LiveVideoSession, type LiveVideoState } from '@/services/live-video/session';

import { fetchStream } from './api.ts';
import { LOOKUP_REASONS, offlineReason } from './camera.ts';
import type { TourPlace } from './tour-places.ts';

export type TourStatus =
  | { readonly phase: 'connecting' }
  | { readonly phase: 'live' }
  /** The player is up, but nothing confirms that the picture is live. */
  | { readonly phase: 'unverified' }
  | { readonly phase: 'off'; readonly reason: string };

export interface TourPlayerHooks {
  readonly onStatus: (status: TourStatus) => void;
  readonly onMuted: (muted: boolean) => void;
  /** The video has a sound track to turn on. */
  readonly onSound: (available: boolean) => void;
}

export class TourPlayer {
  private session: LiveVideoSession | null = null;
  private lookup: AbortController | null = null;
  private token = 0;

  constructor(private readonly frame: HTMLElement, private readonly hooks: TourPlayerHooks) {}

  open(place: TourPlace): void {
    this.close();
    const token = this.token;
    const current = () => token === this.token;
    this.hooks.onStatus({ phase: 'connecting' });
    if (place.video.kind === 'youtube') {
      // A YouTube live stream carries sound; the IFrame API does not say otherwise.
      this.play(token, place, place.video.videoId);
      return;
    }
    const request = new AbortController();
    this.lookup = request;
    fetchStream(place.video.cameraId, request.signal).then((answer) => {
      if (!current()) return;
      if (answer.streamUrl) this.play(token, place, answer.streamUrl);
      else this.fail(LOOKUP_REASONS[answer.reason] ?? '카메라 영상 주소를 받지 못했습니다.');
    }).catch(() => {
      if (current()) this.fail('카메라 서버에 연결하지 못했습니다.');
    });
  }

  setMuted(muted: boolean): void {
    this.session?.setMuted(muted);
  }

  close(): void {
    this.token += 1;
    this.lookup?.abort();
    this.lookup = null;
    this.session?.destroy();
    this.session = null;
    this.frame.replaceChildren();
    this.hooks.onSound(false);
  }

  private play(token: number, place: TourPlace, entry: string): void {
    // The session reports its first state before openLiveVideo returns, when there is no session yet to end.
    let early = '';
    let assigned = false;
    const failWith = (reason: string) => {
      if (assigned) this.fail(reason);
      else early = reason;
    };
    const youtube = place.video.kind === 'youtube';
    this.session = openLiveVideo(this.frame, {
      source: { slot: `tour/${place.id}`, entries: [entry], origin: 'builtin' },
      autoplay: true,
      muted: true,
      preferHlsJs: true,
      presentation: { title: place.name, className: 'kr-video', controls: true },
      onState: (state: LiveVideoState) => {
        if (token !== this.token) return;
        if (state.phase === 'connecting') this.hooks.onStatus({ phase: 'connecting' });
        else if (state.phase === 'live') {
          this.hooks.onStatus({ phase: 'live' });
          if (youtube) this.hooks.onSound(true);
        } else if (state.phase === 'unverified') this.hooks.onStatus({ phase: 'unverified' });
        else if (state.phase === 'offline') failWith(offlineReason(state.reason));
        else failWith('녹화된 영상이라 보여 주지 않습니다.');
      },
      onMutedChange: (muted) => { if (token === this.token) this.hooks.onMuted(muted); },
      onAudioAvailabilityChange: youtube ? undefined : (availability) => {
        if (token === this.token) this.hooks.onSound(availability === 'available');
      },
    });
    assigned = true;
    if (early) this.fail(early);
  }

  private fail(reason: string): void {
    this.close();
    this.hooks.onStatus({ phase: 'off', reason });
  }
}
