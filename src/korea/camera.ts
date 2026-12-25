/**
 * The one video the screen plays. It looks up the camera's stream address, plays it muted through the shared
 * live-video session (hls.js first: Chrome's own player stalls on some road camera streams), and reports "live"
 * only when that session has confirmed live playback. close() ends the connection completely.
 */
import { openLiveVideo, type LiveVideoSession, type LiveVideoState } from '@/services/live-video/session';
import type { OfflineReason } from '@/services/live-video/model';

import { fetchStream } from './api.ts';

export type CameraStatus =
  | { readonly phase: 'resolving' }
  | { readonly phase: 'connecting' }
  | { readonly phase: 'live' }
  | { readonly phase: 'failed'; readonly reason: string };

export interface CameraRef {
  readonly id: string;
  readonly name: string;
}

export const LOOKUP_REASONS: Readonly<Record<string, string>> = {
  not_supported: '이 카메라는 영상 주소를 받을 수 없습니다.',
  upstream_error: '카메라 서버가 응답하지 않았습니다.',
  key_missing: '이 서버에는 카메라 영상 조회용 키가 설정되어 있지 않습니다.',
  key_rejected: '카메라 서버가 키를 받아들이지 않았습니다.',
  key_pending: '국토부 ITS 인증키가 승인되기 전에는 이 카메라 영상을 열 수 없습니다.',
  quota_exceeded: '국토부 ITS의 이번 달 호출 한도를 다 써서 카메라 영상 주소를 받지 못합니다.',
};

export function offlineReason(reason: OfflineReason): string {
  if (reason === 'embed-blocked') return '이 영상은 유튜브 밖에서 재생할 수 없게 되어 있습니다.';
  if (reason === 'stream-ended') return '영상 송출이 끝났습니다.';
  if (reason === 'not-live') return '지금은 송출 중이 아닙니다.';
  return '영상이 열리지 않았습니다.';
}

export class CameraPlayer {
  private session: LiveVideoSession | null = null;
  private lookup: AbortController | null = null;
  private current: CameraRef | null = null;
  private closed = false;
  private held = false;

  constructor(
    private readonly frame: HTMLElement,
    private readonly onStatus: (status: CameraStatus, camera: CameraRef) => void,
  ) {}

  /** Plays `camera`, ending whatever played before. */
  open(camera: CameraRef): void {
    this.stop();
    this.closed = false;
    this.current = camera;
    // Held (another screen is showing): remember the camera, look nothing up and play nothing.
    if (this.held) return;
    this.report({ phase: 'resolving' });
    const request = new AbortController();
    this.lookup = request;
    const live = () => !this.closed && this.lookup === request && this.current?.id === camera.id;
    fetchStream(camera.id, request.signal).then((answer) => {
      if (!live()) return;
      if (!answer.streamUrl) {
        this.fail(LOOKUP_REASONS[answer.reason] ?? '카메라 영상 주소를 받지 못했습니다.');
        return;
      }
      // The session reports its first state before openLiveVideo returns, when there is no session yet to end.
      let assigned = false;
      let early = '';
      const failWith = (reason: string) => {
        if (assigned) this.fail(reason);
        else early = reason;
      };
      this.session = openLiveVideo(this.frame, {
        source: { slot: `road-cctv/${camera.id}`, entries: [answer.streamUrl], origin: 'builtin' },
        autoplay: true,
        muted: true,
        preferHlsJs: true,
        presentation: { title: camera.name, className: 'kr-video', controls: true },
        onState: (state: LiveVideoState) => {
          if (!live()) return;
          if (state.phase === 'connecting') this.report({ phase: 'connecting' });
          else if (state.phase === 'live') this.report({ phase: 'live' });
          else if (state.phase === 'offline') failWith(offlineReason(state.reason));
          else failWith('실시간 영상인지 확인하지 못했습니다.');
        },
      });
      assigned = true;
      if (early) this.fail(early);
    }).catch(() => {
      if (live()) this.fail('카메라 서버에 연결하지 못했습니다.');
    });
  }

  /** Same camera again, after a failure. */
  retry(): void {
    if (this.current) this.open(this.current);
  }

  get camera(): CameraRef | null {
    return this.current;
  }

  /** Ends the lookup and the connection and empties the frame. The camera stays remembered for retry(). */
  stop(): void {
    this.lookup?.abort();
    this.lookup = null;
    this.session?.destroy();
    this.session = null;
    this.frame.replaceChildren();
  }

  /** Ends the video and starts no other until resume(); a camera opened meanwhile is only remembered. */
  hold(): void {
    this.held = true;
    this.stop();
  }

  /** Lifts hold() and plays the remembered camera again. */
  resume(): void {
    if (!this.held) return;
    this.held = false;
    if (this.current) this.open(this.current);
  }

  /** Ends everything and forgets the camera. */
  close(): void {
    this.closed = true;
    this.stop();
    this.current = null;
  }

  private fail(reason: string): void {
    this.stop();
    this.report({ phase: 'failed', reason });
  }

  private report(status: CameraStatus): void {
    if (this.current) this.onStatus(status, this.current);
  }
}
