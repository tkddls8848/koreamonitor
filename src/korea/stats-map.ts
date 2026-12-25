/**
 * The 지역 통계 screen's map: the 시도 or 시군구 boundaries as SVG, painted by step, with names where there is room. It
 * draws from the boundary files alone, with no tiles and no WebGL, so it works when those do not. It lives only while
 * the screen is shown: destroy() releases it.
 */
import { cityOf, KOREA_CITIES } from '../../shared/korea-regions.ts';
import { el, svg } from './dom.ts';
import type { Position, ProvinceShape } from './geo.ts';
import { isInside, labelPoint, placeLabels, sidoOf, type LabelWish } from './stats-model.ts';

export interface RegionPaint {
  /** A colour step (`s2`, `d1`, …) or `none` (no data) or `broken` (cannot be compared). */
  readonly key: string;
  /** The name written on the map and the short value under it. */
  readonly label: string;
  readonly value: string;
  /** Shown on pointing and focus, and read by screen readers. */
  readonly title: string;
  readonly detail: string;
}

export interface MapView {
  /** `sido`: the 16 시도. `all`: every 시군구. Else the 시도 code whose 시군구 are shown. */
  readonly view: 'sido' | 'all' | string;
  readonly cityLevel: boolean;
  readonly selected: string;
  readonly paint: (code: string) => RegionPaint;
}

/** Far islands drawn closer, in a marked box, so the mainland can be larger. */
const MOVED = [
  { name: '백령·대청 (위치 옮김)', holds: (lon: number, lat: number) => lon < 125.3 && lat > 37, shift: 0.72 },
  { name: '울릉 (위치 옮김)', holds: (lon: number) => lon > 130.3 && lon <= 131.4, shift: -0.95 },
  { name: '독도 (위치 옮김)', holds: (lon: number) => lon > 131.4, shift: -1.65 },
] as const;

/** 인천's far islands would shrink the city to a corner, so its 시군구 map is framed on the city, 강화 and 영종. */
const FOCUS: Readonly<Record<string, { west: number; east: number; south: number; north: number }>> = {
  '28': { west: 126.1, east: 126.82, south: 37.22, north: 37.84 },
};

const COS = Math.cos((36 * Math.PI) / 180);

/** Which box a moved outline belongs in. */
const movedInto = new WeakMap<readonly Position[], (typeof MOVED)[number]>();

function moveIslands(shape: ProvinceShape): ProvinceShape {
  return {
    ...shape,
    polygons: shape.polygons.map((polygon) => {
      const [lon, lat] = polygon[0]![0]!;
      const move = MOVED.find((entry) => entry.holds(lon, lat));
      if (!move) return polygon;
      const moved = polygon.map((ring) => ring.map(([x, y]): Position => [x + move.shift, y]));
      movedInto.set(moved[0]!, move);
      return moved;
    }),
  };
}

interface Drawn {
  readonly shape: ProvinceShape;
  readonly path: SVGPathElement;
  readonly point: Position;
}

const phone = (): boolean => window.matchMedia('(max-width: 768px)').matches;

export class StatsMap {
  private readonly sido: readonly ProvinceShape[];
  private readonly sgg: readonly ProvinceShape[];
  private readonly drawing = svg('svg', { class: 'kr-st-svg', attrs: { role: 'group' } });
  private readonly labels = el('div', { class: 'kr-st-labels', attrs: { 'aria-hidden': 'true' } });
  private readonly tip = el('div', { class: 'kr-st-tip', attrs: { 'aria-hidden': 'true' } });
  private readonly points = new Map<ProvinceShape, Position>();
  private drawn = new Map<string, Drawn>();
  private readonly observer: ResizeObserver;
  private view: MapView | null = null;
  private geometry = '';
  private project: (point: Position) => [number, number] = () => [0, 0];
  private width = 0;
  private height = 0;
  private cursor = '';

  constructor(
    private readonly container: HTMLElement,
    sido: readonly ProvinceShape[],
    sgg: readonly ProvinceShape[],
    private readonly onSelect: (code: string) => void,
  ) {
    this.sido = sido.map(moveIslands);
    this.sgg = sgg.map(moveIslands);
    this.tip.hidden = true;
    container.replaceChildren(this.drawing, this.labels, this.tip);
    this.observer = new ResizeObserver(() => {
      if (this.view) this.show(this.view);
    });
    this.observer.observe(container);
    this.drawing.addEventListener('keydown', (event) => this.onKey(event));
  }

  destroy(): void {
    this.observer.disconnect();
    this.drawn.clear();
    this.points.clear();
    this.view = null;
    this.container.replaceChildren();
  }

  /** Paints the view; the outlines are rebuilt only when what is shown or the size changes. */
  show(view: MapView): void {
    this.view = view;
    const width = this.container.clientWidth || 600;
    const height = this.container.clientHeight || 600;
    const geometry = `${view.view} ${width}x${height}`;
    if (geometry !== this.geometry) {
      const focused = this.drawing.contains(document.activeElement);
      this.geometry = geometry;
      this.width = width;
      this.height = height;
      this.build(view.view);
      if (focused) this.drawn.get(this.cursor)?.path.focus();
    }
    this.paint(view);
    this.label(view);
  }

  private shapesFor(view: string): readonly ProvinceShape[] {
    if (view === 'sido') return this.sido;
    return view === 'all' ? this.sgg : this.sgg.filter((shape) => sidoOf(shape.code) === view);
  }

  private build(view: string): void {
    const shapes = this.shapesFor(view);
    const focus = FOCUS[view];
    let west = focus?.west ?? Infinity;
    let east = focus?.east ?? -Infinity;
    let south = focus?.south ?? Infinity;
    let north = focus?.north ?? -Infinity;
    for (const shape of focus ? [] : shapes) {
      for (const polygon of shape.polygons) {
        for (const [lon, lat] of polygon[0]!) {
          west = Math.min(west, lon);
          east = Math.max(east, lon);
          south = Math.min(south, lat);
          north = Math.max(north, lat);
        }
      }
    }
    // The 16 names stand outside small 시도, so the country keeps a margin for them.
    const pad = view === 'sido' ? Math.min(34, this.width * 0.06) : 14;
    const scale = Math.min((this.width - 2 * pad) / ((east - west) * COS), (this.height - 2 * pad) / (north - south)) || 1;
    const left = (this.width - (east - west) * COS * scale) / 2;
    const top = (this.height - (north - south) * scale) / 2;
    this.project = ([lon, lat]) => [left + (lon - west) * COS * scale, top + (north - lat) * scale];

    const outline = (shape: ProvinceShape) => shape.polygons.flatMap((polygon) => polygon.map((ring) =>
      `M${ring.map((point) => this.project(point).map((value) => value.toFixed(1)).join(',')).join('L')}Z`)).join('');
    const hatch = svg('pattern', { attrs: { id: 'kr-st-none', width: 6, height: 6, patternUnits: 'userSpaceOnUse', patternTransform: 'rotate(45)' } },
      svg('rect', { class: 'kr-st-ground', attrs: { width: 6, height: 6 } }), svg('rect', { class: 'kr-st-ink', attrs: { width: 2, height: 6 } }));
    const dots = svg('pattern', { attrs: { id: 'kr-st-broken', width: 7, height: 7, patternUnits: 'userSpaceOnUse' } },
      svg('rect', { class: 'kr-st-ground', attrs: { width: 7, height: 7 } }), svg('circle', { class: 'kr-st-ink', attrs: { cx: 3.5, cy: 3.5, r: 1.6 } }));

    // The neighbouring 시도 stay as quiet outlines, and pressing one goes there.
    const around = view === 'sido' || view === 'all' ? [] : this.sido.filter((shape) => shape.code !== view).map((shape) => {
      const path = svg('path', { class: 'kr-st-around', attrs: { d: outline(shape), 'fill-rule': 'evenodd' } }, svg('title', { text: shape.name }));
      path.addEventListener('click', () => this.onSelect(shape.code));
      return path;
    });

    this.drawn = new Map(shapes.map((shape) => {
      const path = svg('path', { class: 'kr-st-region', attrs: { d: outline(shape), 'fill-rule': 'evenodd', role: 'button', tabindex: -1 }, data: { code: shape.code } });
      path.addEventListener('click', () => {
        this.cursor = shape.code;
        this.onSelect(shape.code);
      });
      path.addEventListener('pointerenter', (event) => { if (event.pointerType !== 'touch') this.explain(shape.code); });
      path.addEventListener('pointerleave', () => { this.tip.hidden = true; });
      path.addEventListener('focus', () => {
        this.cursor = shape.code;
        this.explain(shape.code);
      });
      path.addEventListener('blur', () => { this.tip.hidden = true; });
      let point = this.points.get(shape);
      if (!point) {
        point = labelPoint(shape);
        this.points.set(shape, point);
      }
      if (focus) {
        // Named on a piece inside the frame.
        const inside = shape.polygons.filter((polygon) => polygon[0]!.every(([lon, lat]) => lon >= west && lon <= east && lat >= south && lat <= north));
        if (inside.length > 0) point = labelPoint({ ...shape, polygons: inside });
      }
      return [shape.code, { shape, path, point }];
    }));

    // Over the 시군구 of the whole country, the 시도 lines say which is which.
    const borders = view === 'all' ? this.sido.map((shape) => svg('path', { class: 'kr-st-border', attrs: { d: outline(shape) } })) : [];
    const boxes = MOVED.flatMap((move) => {
      const points = shapes.flatMap((shape) => shape.polygons.flatMap((polygon) =>
        (movedInto.get(polygon[0]!) === move ? polygon[0]!.map((point) => this.project(point)) : [])));
      if (points.length === 0) return [];
      const xs = points.map(([x]) => x);
      const ys = points.map(([, y]) => y);
      const x = Math.min(...xs) - 4;
      const y = Math.min(...ys) - 4;
      return [svg('rect', { class: 'kr-st-inset', attrs: { x, y, width: Math.max(...xs) - x + 4, height: Math.max(...ys) - y + 4 } }, svg('title', { text: move.name }))];
    });

    this.drawing.setAttribute('viewBox', `0 0 ${this.width} ${this.height}`);
    this.drawing.replaceChildren(svg('defs', {}, hatch, dots), ...around, ...[...this.drawn.values()].map((one) => one.path), ...borders, ...boxes, svg('g', { class: 'kr-st-lines' }), svg('path', { class: 'kr-st-picked' }));
    this.drawing.dataset.view = view;
  }

  private paint(view: MapView): void {
    const chosen: string[] = [];
    if (!this.drawn.has(this.cursor)) this.cursor = this.drawn.has(view.selected) ? view.selected : this.drawn.keys().next().value ?? '';
    // A figure of a whole city picks all of its 구.
    const city = view.cityLevel ? cityOf(view.selected) : '';
    for (const [code, { path }] of this.drawn) {
      const paint = view.paint(code);
      const picked = code === view.selected || cityOf(code) === view.selected || (city !== '' && cityOf(code) === city);
      path.dataset.key = paint.key;
      path.setAttribute('aria-label', `${paint.title}, ${paint.detail}`);
      path.setAttribute('aria-pressed', String(picked));
      path.setAttribute('tabindex', code === this.cursor ? '0' : '-1');
      if (picked) chosen.push(path.getAttribute('d') ?? '');
    }
    // The picked outline lies over the neighbours, which would otherwise hide half of it.
    this.drawing.querySelector('.kr-st-picked')?.setAttribute('d', chosen.join(''));
    this.drawing.setAttribute('aria-label', view.view === 'sido' ? '전국 시도 지도. 화살표 키로 옮기고 Enter로 고릅니다' : '시군구 지도. 화살표 키로 옮기고 Enter로 고릅니다');
  }

  private label(view: MapView): void {
    const compact = phone();
    const groups = new Map<string, Drawn[]>();
    for (const [code, one] of this.drawn) {
      // A figure of a whole city is written once, not on each of its 구.
      const key = view.cityLevel && cityOf(code) ? cityOf(code) : code;
      groups.set(key, [...(groups.get(key) ?? []), one]);
    }
    const sido = view.view === 'sido';
    const all = view.view === 'all';
    const items = [...groups].map(([key, members]) => {
      const points = members.map((one) => this.project(one.point));
      const mx = points.reduce((sum, [x]) => sum + x, 0) / points.length;
      const my = points.reduce((sum, [, y]) => sum + y, 0) / points.length;
      const [x, y] = points.reduce((best, point) => (Math.hypot(point[0] - mx, point[1] - my) < Math.hypot(best[0] - mx, best[1] - my) ? point : best));
      const paint = view.paint(members[0]!.shape.code);
      const name = KOREA_CITIES.has(key) && view.cityLevel ? KOREA_CITIES.get(key)! : paint.label;
      let area = 0;
      let box = { width: 0, height: 0 };
      for (const { shape } of members) {
        const xy = shape.polygons.flatMap((polygon) => polygon[0]!.map((point) => this.project(point)));
        const width = Math.max(...xy.map(([px]) => px)) - Math.min(...xy.map(([px]) => px));
        const height = Math.max(...xy.map(([, py]) => py)) - Math.min(...xy.map(([, py]) => py));
        area += width * height;
        box = { width: Math.max(box.width, width), height: Math.max(box.height, height) };
      }
      const picked = key === view.selected || members.some((one) => one.shape.code === view.selected);
      const letter = compact ? 10.5 : 11.5;
      const width = Math.ceil(Math.max(name.length * letter, paint.value.length * letter * 0.62) + 8);
      return { key, name, value: paint.value, x, y, width, height: compact ? 27 : 30, area, box, picked };
    }).sort((a, b) => Number(b.picked) - Number(a.picked) || (sido ? a.area - b.area : b.area - a.area));

    const wishes: LabelWish[] = items
      // On the map of every 시군구 a name stays inside its own region, or is left to pointing and focus.
      .filter((item) => !all || item.picked || (item.box.width >= item.width * 0.9 && item.box.height >= item.height * 0.9))
      .map((item) => ({ id: item.key, x: item.x, y: item.y, width: item.width, height: item.height, reach: sido ? 160 : all ? (item.picked ? 60 : 0) : compact ? 42 : 90 }));
    const placed = placeLabels(wishes, this.width, this.height);
    const byKey = new Map(items.map((item) => [item.key, item]));

    this.drawing.querySelector('.kr-st-lines')?.replaceChildren(...placed.filter((one) => one.leader).flatMap((one) => {
      const item = byKey.get(one.id)!;
      return [
        svg('line', { attrs: { x1: item.x, y1: item.y, x2: one.x, y2: one.y } }),
        svg('circle', { attrs: { cx: item.x, cy: item.y, r: 2.2 } }),
      ];
    }));
    this.labels.replaceChildren(...placed.map((one) => {
      const item = byKey.get(one.id)!;
      const label = el('div', { class: 'kr-st-label', data: { code: one.id, picked: String(item.picked) } },
        el('span', { text: item.name }), el('strong', { text: item.value }));
      label.style.left = `${one.x}px`;
      label.style.top = `${one.y}px`;
      const shown = this.drawn.has(one.id) ? one.id : groups.get(one.id)![0]!.shape.code;
      label.addEventListener('pointerenter', (event) => { if (event.pointerType !== 'touch') this.explain(shown); });
      label.addEventListener('pointerleave', () => { this.tip.hidden = true; });
      label.addEventListener('click', () => this.onSelect(shown));
      return label;
    }));
  }

  private explain(code: string): void {
    const one = this.drawn.get(code);
    if (!one || !this.view) return;
    const paint = this.view.paint(code);
    this.tip.replaceChildren(el('strong', { text: paint.title }), el('span', { text: paint.detail }));
    this.tip.hidden = false;
    const [x, y] = this.project(one.point);
    const left = Math.max(4, Math.min(x - this.tip.offsetWidth / 2, this.width - this.tip.offsetWidth - 4));
    const above = y - this.tip.offsetHeight - 20;
    this.tip.style.left = `${left}px`;
    this.tip.style.top = `${above >= 4 ? above : y + 20}px`;
  }

  /** Arrow keys move to the nearest region that way; Enter and space pick it. */
  private onKey(event: KeyboardEvent): void {
    const code = (event.target as SVGElement).dataset?.code;
    const from = code ? this.drawn.get(code) : undefined;
    if (!code || !from) return;
    if (event.key === 'Enter' || event.key === ' ') {
      event.preventDefault();
      this.onSelect(code);
      return;
    }
    const way = { ArrowLeft: [-1, 0], ArrowRight: [1, 0], ArrowUp: [0, -1], ArrowDown: [0, 1] }[event.key];
    if (!way) return;
    event.preventDefault();
    event.stopPropagation();
    const [x, y] = this.project(from.point);
    let best: Drawn | null = null;
    let cost = Infinity;
    for (const one of this.drawn.values()) {
      if (one === from || isInside(one.shape, from.point[0], from.point[1])) continue;
      const [px, py] = this.project(one.point);
      const along = (px - x) * way[0]! + (py - y) * way[1]!;
      const across = Math.abs((px - x) * way[1]!) + Math.abs((py - y) * way[0]!);
      if (along > 1 && along + across * 2 < cost) {
        best = one;
        cost = along + across * 2;
      }
    }
    if (!best) return;
    from.path.setAttribute('tabindex', '-1');
    best.path.setAttribute('tabindex', '0');
    best.path.focus();
  }
}
