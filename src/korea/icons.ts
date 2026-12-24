/**
 * The eight incident marks and the three route shields (DESIGN.md sections 5 and 5.1). Each mark differs in outline and
 * inner symbol, so colour is never the only thing telling kinds apart. Colours come from CSS variables, so a theme
 * change repaints them.
 */
import { svg } from './dom.ts';
import type { Kind } from './model.ts';

/** Marker size on the map, px (DESIGN.md section 5). */
export const MARK_SIZE: Readonly<Record<Kind, number>> = {
  교통사고: 22, 고장: 19, 통제: 21, 공사: 22, 기상: 20, 지진: 28, 대기: 20, 재난: 22,
};

const KIND_KEY: Readonly<Record<Kind, string>> = {
  교통사고: 'accident', 고장: 'breakdown', 통제: 'control', 공사: 'construction', 기상: 'weather', 지진: 'earthquake', 대기: 'air', 재난: 'disaster',
};

export const kindKey = (kind: Kind): string => KIND_KEY[kind];

const WHITE = '#fff';

/** One mark. `outlined` adds the white edge a marker on the map needs over any basemap. */
export function kindIcon(kind: Kind, size: number, outlined = false): SVGSVGElement {
  const fill = `var(--kind-${KIND_KEY[kind]}-fill)`;
  const edge = outlined ? { stroke: WHITE, 'stroke-width': 1.6, 'paint-order': 'stroke', 'stroke-linejoin': 'round' } : {};
  const shape = <K extends keyof SVGElementTagNameMap>(tag: K, attrs: Record<string, string | number>) =>
    svg(tag, { attrs: { fill, ...edge, ...attrs } });
  const mark = (tag: 'path' | 'line' | 'rect' | 'circle' | 'polygon', attrs: Record<string, string | number>) =>
    svg(tag, { attrs: { fill: 'none', stroke: WHITE, ...attrs } });
  const solid = (tag: 'path' | 'rect' | 'circle', attrs: Record<string, string | number>) => svg(tag, { attrs: { fill: WHITE, ...attrs } });
  const root = svg('svg', { attrs: { width: size, height: size, viewBox: '0 0 16 16', 'aria-hidden': 'true', focusable: 'false' }, class: 'kr-mark' });
  switch (kind) {
    case '교통사고':
      root.append(shape('path', { d: 'M8 1.4L15 14H1L8 1.4Z' }), mark('path', { d: 'M8 5.5v4.3M8 11.8h.01', 'stroke-width': 1.8, 'stroke-linecap': 'round' }));
      break;
    case '고장':
      root.append(shape('rect', { x: 1.5, y: 1.5, width: 13, height: 13, rx: 3 }),
        solid('path', { d: 'M10.8 4.4a2.4 2.4 0 0 0-3 2.9L4.6 10.5a1.1 1.1 0 1 0 1.5 1.5l3.2-3.2a2.4 2.4 0 0 0 2.9-3l-1.4 1.4-1.4-1.4 1.4-1.4Z' }));
      break;
    case '통제':
      root.append(shape('polygon', { points: '5.2,1.4 10.8,1.4 14.6,5.2 14.6,10.8 10.8,14.6 5.2,14.6 1.4,10.8 1.4,5.2' }),
        solid('rect', { x: 4, y: 6.8, width: 8, height: 2.4, rx: 0.8 }));
      break;
    case '공사':
      root.append(shape('polygon', { points: '8,1 15,8 8,15 1,8' }),
        mark('path', { d: 'M6.4 10.6L8 5.2l1.6 5.4M5.4 10.6h5.2', 'stroke-width': 1.5, 'stroke-linecap': 'round', 'stroke-linejoin': 'round' }));
      break;
    case '기상':
      root.append(shape('circle', { cx: 8, cy: 8, r: 6.6 }),
        mark('path', { d: 'M4.5 6.3h7M3.8 8.8h8.4M5.2 11.3h5.6', 'stroke-width': 1.5, 'stroke-linecap': 'round' }));
      break;
    case '지진':
      root.append(svg('circle', { attrs: { cx: 8, cy: 8, r: 6.4, fill: outlined ? 'rgba(255,255,255,0.72)' : 'none', stroke: fill, 'stroke-width': 1.8 } }),
        svg('circle', { attrs: { cx: 8, cy: 8, r: 3.4, fill, ...edge } }), solid('circle', { cx: 8, cy: 8, r: 1.2 }));
      break;
    case '대기':
      root.append(shape('polygon', { points: '8,1.2 14,4.6 14,11.4 8,14.8 2,11.4 2,4.6' }),
        solid('circle', { cx: 6, cy: 7, r: 1.2 }), solid('circle', { cx: 10.2, cy: 6.6, r: 1.2 }), solid('circle', { cx: 8.2, cy: 10.3, r: 1.2 }));
      break;
    case '재난':
      root.append(shape('path', { d: 'M1.2 2.4H14.8L8 14.4L1.2 2.4Z' }),
        mark('path', { d: 'M8.6 4.4L6.4 8.2h2.2l-1.2 3.2', 'stroke-width': 1.5, 'stroke-linecap': 'round', 'stroke-linejoin': 'round' }));
      break;
  }
  return root;
}

export type RoadClass = 'expressway' | 'national' | 'provincial';

const SHIELD_NAMES: Readonly<Record<RoadClass, string>> = { expressway: '고속국도', national: '일반국도', provincial: '지방도' };

/** A route shield, or null unless the class and the number are both certain. */
export function routeShield(roadClass: string, roadNo: string): HTMLElement | null {
  if (!/^[1-9]\d{0,3}$/.test(roadNo)) return null;
  if (roadClass !== 'expressway' && roadClass !== 'national' && roadClass !== 'provincial') return null;
  const label = `${SHIELD_NAMES[roadClass]} 제${roadNo}호선`;
  const holder = document.createElement('span');
  holder.className = `kr-shield kr-shield-${roadClass}`;
  holder.setAttribute('role', 'img');
  holder.setAttribute('aria-label', label);
  holder.title = label;
  if (roadClass === 'expressway') {
    const size = roadNo.length >= 3 ? 10 : 11;
    const root = svg('svg', { attrs: { viewBox: '0 0 30 24', width: 28, height: 23, 'aria-hidden': 'true' } });
    root.append(
      svg('path', { attrs: { d: 'M3 1.5h24a1.5 1.5 0 0 1 1.5 1.5v4H1.5V3A1.5 1.5 0 0 1 3 1.5Z', fill: 'var(--shield-express-top)' } }),
      svg('path', { attrs: { d: 'M1.5 7h27v7.4c0 3.7-4.5 6.8-13.5 8.4C6 21.2 1.5 18.1 1.5 14.4V7Z', fill: 'var(--shield-express-body)' } }),
      svg('line', { attrs: { x1: 1.5, y1: 7, x2: 28.5, y2: 7, stroke: WHITE, 'stroke-width': 1 } }),
      svg('text', { attrs: { x: 15, y: 17.2, 'text-anchor': 'middle', fill: WHITE, 'font-size': size, 'font-weight': 800 }, text: roadNo }),
    );
    holder.append(root);
  } else {
    holder.textContent = roadNo;
  }
  return holder;
}
