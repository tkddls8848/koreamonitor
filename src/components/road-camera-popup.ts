/** Markup of the two road camera popups: one camera with its player, or the cameras behind one mark. */
import { t } from '@/services/i18n';
import { escapeHtml } from '@/utils/sanitize';

import { roadCameraProvider, type RoadCamera } from '../../shared/road-cctv';

export interface RoadCameraClusterPopupData {
  readonly cameras: readonly RoadCamera[];
  /** How many cameras the mark stands for; the list may hold fewer. */
  readonly total: number;
}

const header = (title: string) =>
  `<div class="popup-header"><span class="popup-title">${escapeHtml(title)}</span><button class="popup-close" aria-label="${escapeHtml(t('common.close'))}">×</button></div>`;

const describe = (camera: RoadCamera) =>
  [t(`components.roadCctv.type.${camera.type}`), camera.agency].filter(Boolean).join(' · ');

export function renderRoadCameraPopup(camera: RoadCamera): string {
  const source = t('components.roadCctv.sourceBy', { name: t(`components.roadCctv.provider.${roadCameraProvider(camera.id)}`) });
  return `<div class="road-cctv-popup">${header(camera.name)}<div class="popup-body">`
    + `<p class="road-cctv-meta">${escapeHtml(describe(camera))}</p>`
    + `<div class="road-cctv-player" data-road-camera-player></div>`
    + `<p class="road-cctv-source">${escapeHtml(source)}</p>`
    + `</div></div>`;
}

export function renderRoadCameraClusterPopup({ cameras, total }: RoadCameraClusterPopupData): string {
  const rows = cameras.map((camera, index) =>
    `<li><button type="button" data-road-camera-index="${index}"><span>${escapeHtml(camera.name)}</span><small>${escapeHtml(describe(camera))}</small></button></li>`,
  ).join('');
  const more = total > cameras.length ? `<p class="road-cctv-meta">${escapeHtml(t('components.roadCctv.zoomForMore'))}</p>` : '';
  return `<div class="road-cctv-popup">${header(t('components.roadCctv.clusterTitle', { count: total }))}<div class="popup-body">`
    + `<ul class="road-cctv-list">${rows}</ul>${more}</div></div>`;
}
