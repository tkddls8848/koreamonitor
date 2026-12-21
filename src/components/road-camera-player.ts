/**
 * The video of the one road camera a popup is showing: looks up its address, plays it muted through the shared
 * live-video session, and says "live" only when that session confirms it. destroy() cuts the connection.
 */
import { t } from '@/services/i18n';
import type { OfflineReason } from '@/services/live-video/model';
import { openLiveVideo, type LiveVideoSession, type LiveVideoState } from '@/services/live-video/session';
import { fetchRoadCameraStream } from '@/services/road-cctv';

import type { RoadCamera } from '../../shared/road-cctv';

export interface RoadCameraPlayer {
  destroy(): void;
}

/** Why there is no video: the lookup's reason codes, plus what the player found. */
type FailureReason =
  | 'not_supported' | 'upstream_error' | 'key_missing' | 'key_rejected'
  | 'stream_unavailable' | 'stream_not_live' | 'stream_ended';

const LOOKUP_REASONS = new Set<string>(['not_supported', 'upstream_error', 'key_missing', 'key_rejected']);

function streamReason(reason: OfflineReason): FailureReason {
  return reason === 'stream-ended' ? 'stream_ended' : reason === 'not-live' ? 'stream_not_live' : 'stream_unavailable';
}

export function mountRoadCameraPlayer(
  host: HTMLElement,
  camera: RoadCamera,
  fetchStream: typeof fetchRoadCameraStream = fetchRoadCameraStream,
): RoadCameraPlayer {
  const frame = document.createElement('div');
  frame.className = 'road-cctv-frame';
  const status = document.createElement('div');
  status.className = 'road-cctv-status';
  status.setAttribute('role', 'status');
  host.replaceChildren(frame, status);

  let destroyed = false;
  let session: LiveVideoSession | null = null;
  let lookup: AbortController | null = null;

  const show = (state: 'resolving' | 'connecting' | 'live' | 'failed', text: string) => {
    status.dataset.state = state;
    delete status.dataset.reason;
    status.textContent = text;
  };

  const close = () => {
    lookup?.abort();
    lookup = null;
    session?.destroy();
    session = null;
    frame.replaceChildren();
  };

  const fail = (reason: FailureReason) => {
    close();
    show('failed', '');
    status.dataset.reason = reason;
    const title = document.createElement('strong');
    title.textContent = t('components.roadCctv.noVideo');
    const why = document.createElement('p');
    why.textContent = t(`components.roadCctv.reason.${reason}`);
    const retry = document.createElement('button');
    retry.type = 'button';
    retry.className = 'road-cctv-retry';
    retry.textContent = t('common.retry');
    // The popup closes on any click outside it, and this button leaves the popup as it is replaced.
    retry.addEventListener('click', (event) => {
      event.stopPropagation();
      start();
    });
    status.append(title, why, retry);
  };

  const onState = (state: LiveVideoState) => {
    if (state.phase === 'connecting') show('connecting', t('components.roadCctv.connecting'));
    else if (state.phase === 'live') show('live', `● ${t('components.roadCctv.live')}`);
    else if (state.phase === 'offline') fail(streamReason(state.reason));
    else fail('stream_not_live');
  };

  function start(): void {
    close();
    show('resolving', t('components.roadCctv.resolving'));
    const request = new AbortController();
    lookup = request;
    const current = () => !destroyed && lookup === request;
    fetchStream(camera.id, request.signal).then((result) => {
      if (!current()) return;
      if (!result.streamUrl) {
        fail(LOOKUP_REASONS.has(result.reason) ? (result.reason as FailureReason) : 'upstream_error');
        return;
      }
      session = openLiveVideo(frame, {
        source: { slot: `road-cctv/${camera.id}`, entries: [result.streamUrl], origin: 'builtin' },
        autoplay: true,
        muted: true,
        preferHlsJs: true,
        presentation: { title: camera.name, className: 'road-cctv-video', controls: true },
        onState: (state) => { if (current()) onState(state); },
      });
    }).catch(() => {
      if (current()) fail('upstream_error');
    });
  }

  start();

  return {
    destroy() {
      if (destroyed) return;
      destroyed = true;
      close();
      host.replaceChildren();
    },
  };
}
