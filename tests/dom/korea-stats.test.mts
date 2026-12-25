// @vitest-environment happy-dom
import { describe, expect, it, vi } from 'vitest';

import { gapNotes, renderChart, runs } from '../../src/korea/stats-chart.ts';
import { StatsMap } from '../../src/korea/stats-map.ts';
import { StatsScreen } from '../../src/korea/stats.ts';

// The screen is built from nothing here; the server never answers.
vi.mock('../../src/korea/api.ts', () => {
  const never = () => new Promise(() => {});
  return { fetchIncidents: never, fetchRegionIndicators: never, fetchRegionStats: never };
});

const value = (n: number) => ({ value: n, count: 0, state: 'value', reason: '' });
const broken = { value: 0, count: 0, state: 'not_comparable', reason: '2026년 7월에 신설되었습니다.' };
const indicator = {
  id: 'population_change', name: '인구 증감률', group: '인구', unit: '%', kind: 'change', countUnit: '명', cityLevel: false, annual: false,
  periods: [], meaning: '', limits: '', source: '', publication: '', receivedAt: 0,
  frequency: 'month', sourceUrl: '', basis: '', fetchState: '', fetchFailedAt: 0,
};
const periods = ['2026-05', '2026-06', '2026-07', '2026-08'];

describe('the chart', () => {
  const points = [broken, broken, value(0), value(-0.5)];
  it('breaks the line where there is no value and says why', () => {
    expect(runs([value(1), broken, value(2), value(3)])).toEqual([[0], [2, 3]]);
    expect(gapNotes(periods, points)).toEqual(['2026년 5월 ~ 2026년 6월: 2026년 7월에 신설되었습니다.']);
  });
  it('keeps every value as text, with 0 as a value', () => {
    const chart = renderChart({ indicator, periods, name: '영종구', points, nation: [value(1), value(1), value(1), value(1)], current: 2 });
    const rows = [...chart.querySelectorAll('tbody tr')].map((row) => row.textContent);
    expect(rows).toEqual(['2026년 8월−0.50%+1.00%', '2026년 7월0.00%+1.00%', '2026년 6월비교할 수 없음+1.00%', '2026년 5월비교할 수 없음+1.00%']);
    expect(chart.querySelector('.kr-st-readout')?.textContent).toBe('2026년 7월 · 영종구 0.00% · 전국 +1.00%');
    expect(chart.querySelectorAll('polyline.kr-st-line')).toHaveLength(1);
  });
});

describe('the map', () => {
  const square = (code: string, west: number) => ({ code, name: code, polygons: [[[[west, 36], [west + 1, 36], [west + 1, 37], [west, 37], [west, 36]] as [number, number][]]] });
  it('draws each region with its name read aloud, one tab stop, keys to move and pick, and releases it', () => {
    vi.stubGlobal('matchMedia', () => ({ matches: false }));
    const host = document.body.appendChild(document.createElement('div'));
    const picked: string[] = [];
    const map = new StatsMap(host, [square('11', 126), square('26', 128)], [], (code) => picked.push(code));
    const paint = (code: string) => ({ key: code === '11' ? 's1' : 'none', label: code, value: '1', title: `지역 ${code}`, detail: code === '11' ? '1명' : '자료 없음' });
    map.show({ view: 'sido', cityLevel: false, selected: '11', paint });
    const regions = [...host.querySelectorAll<SVGPathElement>('.kr-st-region')];
    expect(regions.map((path) => path.getAttribute('aria-label'))).toEqual(['지역 11, 1명', '지역 26, 자료 없음']);
    expect(regions.map((path) => path.getAttribute('tabindex'))).toEqual(['0', '-1']);
    expect(regions[1]!.dataset.key).toBe('none');
    regions[0]!.focus();
    regions[0]!.dispatchEvent(new KeyboardEvent('keydown', { key: 'ArrowRight', bubbles: true }));
    expect(document.activeElement).toBe(regions[1]);
    regions[1]!.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', bubbles: true }));
    expect(picked).toEqual(['26']);
    expect(host.querySelectorAll('.kr-st-label')).toHaveLength(2);
    map.destroy();
    expect(host.childElementCount).toBe(0);
    vi.unstubAllGlobals();
  });
});

describe('the screen', () => {
  it('shows five indicators and 더 보기, whose panel opens and closes with the button and Esc', () => {
    vi.stubGlobal('fetch', () => new Promise(() => {}));
    document.body.innerHTML = '<section id="stats" hidden></section>';
    const screen = new StatsScreen({ onAddress: () => {}, onOpenPlace: () => {}, onOpenIncident: () => {}, onOpenProvince: () => {} });
    screen.show({ indicator: null, code: null });
    const panel = document.getElementById('st-more')!;
    const more = document.getElementById('st-more-btn') as HTMLButtonElement;
    expect([...document.querySelectorAll('#st-tabs button')].map((node) => node.textContent)).toEqual(['인구 증감', '고령화', '고용률', '아파트값', '의사 수', '더 보기']);
    expect(panel.hidden).toBe(true);
    more.click();
    expect([panel.hidden, more.getAttribute('aria-expanded'), document.activeElement?.id]).toEqual([false, 'true', 'st-search']);
    document.activeElement!.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true }));
    expect([panel.hidden, more.getAttribute('aria-expanded'), document.activeElement]).toEqual([true, 'false', more]);
    more.click();
    more.click();
    expect(panel.hidden).toBe(true);
    screen.hide();
    vi.unstubAllGlobals();
  });
});
