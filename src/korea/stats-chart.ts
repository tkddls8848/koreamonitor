/**
 * The line of one region over the months, with the nation beside it for a ratio or a change. A month with no value
 * breaks the line, and why is written under it. Every value is also in a table.
 */
import type { RegionIndicator, RegionStatPoint } from '@/generated/client/koreamonitor/infrastructure/v1/service_client';

import { el, svg } from './dom.ts';
import { hasValue, periodText, periodTick, pointText, valueText } from './stats-model.ts';

const WIDTH = 340;
const HEIGHT = 150;
const LEFT = 52;
const RIGHT = 8;
const TOP = 10;
const BOTTOM = 22;

export interface ChartInput {
  readonly indicator: RegionIndicator;
  readonly periods: readonly string[];
  readonly name: string;
  readonly points: readonly RegionStatPoint[];
  /** Left out for counts, which a region cannot be laid over. */
  readonly nation: readonly RegionStatPoint[] | null;
  readonly current: number;
}

/** The runs of months that have a value, as index lists. */
export function runs(points: readonly RegionStatPoint[]): number[][] {
  const result: number[][] = [];
  let open: number[] | null = null;
  points.forEach((point, index) => {
    if (!hasValue(point)) {
      open = null;
      return;
    }
    if (!open) {
      open = [];
      result.push(open);
    }
    open.push(index);
  });
  return result;
}

/** One sentence per stretch without a value: which months, and why. */
export function gapNotes(periods: readonly string[], points: readonly RegionStatPoint[]): string[] {
  const notes: { from: number; to: number; why: string }[] = [];
  points.forEach((point, index) => {
    if (hasValue(point)) return;
    const why = point.state === 'not_comparable' ? point.reason || '비교할 수 없습니다.' : '자료가 없습니다.';
    const last = notes[notes.length - 1];
    if (last && last.to === index - 1 && last.why === why) last.to = index;
    else notes.push({ from: index, to: index, why });
  });
  return notes.map(({ from, to, why }) => `${periodText(periods[from] ?? '')}${to > from ? ` ~ ${periodText(periods[to] ?? '')}` : ''}: ${why}`);
}

export function renderChart(input: ChartInput): HTMLElement {
  const { indicator, periods, points, nation, current, name } = input;
  const values = [...points, ...(nation ?? [])].filter(hasValue).map((point) => point.value);
  const figure = el('figure', { class: 'kr-st-chart' });
  const notes = gapNotes(periods, points).map((text) => el('p', { class: 'kr-st-gap', text }));
  if (!points.some(hasValue)) {
    figure.append(el('p', { class: 'kr-st-gap', text: '그래프로 그릴 값이 없습니다.' }), ...notes);
    return figure;
  }
  let low = Math.min(...values);
  let high = Math.max(...values);
  const room = (high - low) * 0.12 || Math.abs(high) * 0.02 || 1;
  low -= room;
  high += room;
  const x = (index: number) => LEFT + (periods.length < 2 ? 0.5 : index / (periods.length - 1)) * (WIDTH - LEFT - RIGHT);
  const y = (value: number) => TOP + ((high - value) / (high - low)) * (HEIGHT - TOP - BOTTOM);
  const lines = (series: readonly RegionStatPoint[], cls: string) => runs(series).map((run) => (run.length === 1
    ? svg('circle', { class: `${cls}-dot`, attrs: { cx: x(run[0]!), cy: y(series[run[0]!]!.value), r: 2 } })
    : svg('polyline', { class: cls, attrs: { points: run.map((index) => `${x(index).toFixed(1)},${y(series[index]!.value).toFixed(1)}`).join(' ') } })));
  const axisValue = (value: number) => (indicator.kind === 'level' && Math.abs(value) >= 10_000
    ? `${(value / 10_000).toLocaleString('ko-KR', { maximumFractionDigits: 1 })}만`
    : valueText(indicator, value));
  const ticks = [high - room, (high + low) / 2, low + room];
  const at = points[current];
  const readout = el('p', { class: 'kr-st-readout', attrs: { 'aria-live': 'off' } });
  const describe = (index: number) => {
    const parts = [`${periodText(periods[index] ?? '')}`, `${name} ${pointText(indicator, points[index])}`];
    if (nation) parts.push(`전국 ${pointText(indicator, nation[index])}`);
    readout.textContent = parts.join(' · ');
  };
  describe(current);
  const drawing = svg('svg', { attrs: { viewBox: `0 0 ${WIDTH} ${HEIGHT}`, role: 'img', 'aria-label': `${name} ${indicator.name} ${periodText(periods[0] ?? '')}부터 ${periodText(periods[periods.length - 1] ?? '')}까지 그래프. 값은 아래 표에 있습니다` } },
    ...ticks.flatMap((value) => [
      svg('line', { class: 'kr-st-grid', attrs: { x1: LEFT, x2: WIDTH - RIGHT, y1: y(value), y2: y(value) } }),
      svg('text', { class: 'kr-st-tick', text: axisValue(value), attrs: { x: LEFT - 6, y: y(value) + 4, 'text-anchor': 'end' } }),
    ]),
    low < 0 && high > 0 ? svg('line', { class: 'kr-st-zero', attrs: { x1: LEFT, x2: WIDTH - RIGHT, y1: y(0), y2: y(0) } }) : null,
    ...[0, Math.floor((periods.length - 1) / 2), periods.length - 1].filter((value, i, all) => all.indexOf(value) === i).map((index, i, all) =>
      svg('text', { class: 'kr-st-tick', text: periodTick(periods[index] ?? ''), attrs: { x: x(index), y: HEIGHT - 6, 'text-anchor': i === 0 ? 'start' : i === all.length - 1 ? 'end' : 'middle' } })),
    svg('line', { class: 'kr-st-now', attrs: { x1: x(current), x2: x(current), y1: TOP, y2: HEIGHT - BOTTOM } }),
    ...(nation ? lines(nation, 'kr-st-nation') : []),
    ...lines(points, 'kr-st-line'),
    hasValue(at) ? svg('circle', { class: 'kr-st-line-dot', attrs: { cx: x(current), cy: y(at.value), r: 4 } }) : null,
  );
  drawing.addEventListener('pointermove', (event) => {
    const box = drawing.getBoundingClientRect();
    const share = (((event.clientX - box.left) / box.width) * WIDTH - LEFT) / (WIDTH - LEFT - RIGHT);
    describe(Math.max(0, Math.min(periods.length - 1, Math.round(share * (periods.length - 1)))));
  });
  drawing.addEventListener('pointerleave', () => describe(current));
  const legend = nation
    ? el('p', { class: 'kr-st-keys' }, el('span', { class: 'kr-st-key', data: { line: 'region' }, text: name }), el('span', { class: 'kr-st-key', data: { line: 'nation' }, text: '전국' }))
    : null;
  const table = el('details', { class: 'kr-st-table' }, el('summary', { text: '시점별 값 표' }),
    el('table', {},
      el('thead', {}, el('tr', {}, el('th', { text: '시점' }), el('th', { text: name }), nation ? el('th', { text: '전국' }) : null)),
      el('tbody', {}, ...periods.map((period, index) => el('tr', {},
        el('th', { text: periodText(period), attrs: { scope: 'row' } }),
        el('td', { text: pointText(indicator, points[index]) }),
        nation ? el('td', { text: pointText(indicator, nation[index]) }) : null)).reverse())));
  figure.append(...[legend, drawing, readout, ...notes, table].filter((node): node is NonNullable<typeof node> => node !== null));
  return figure;
}
