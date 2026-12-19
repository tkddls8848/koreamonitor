import { afterEach, describe, expect, it, vi } from 'vitest';
import { WorldAlertScreen, type AlertScreenHooks } from '../../src/app/world-alert-screen';
import { evidenceAxes } from '../../src/components/world/WorldAlertEvidence';
import type { Alert, GetAlertsResponse } from '../../src/services/alerts';

const NOW = Date.parse('2026-12-19T12:00:00Z');
const H = 3_600_000;
const source = (label: string, sourceClass: string, extra: Partial<Alert['sources'][number]> = {}) => ({
  family: label.toLowerCase(), label, url: `https://example.test/${label}`, title: `${label} report`, publishedAt: NOW - 2 * H,
  sourceClass, stance: 'supports', aiExtracted: true, independent: true, inWindow: true, ...extra,
});
const alert = (id: string, status: string, kind: string, extra: Partial<Alert> = {}): Alert => ({
  id, kind, claimKo: `${id} 주장`, claimOriginal: `${id} claim`,
  place: { name: '하르키우', iso2: 'UA', lat: 49.98, lon: 36.25, precision: 'city' },
  occurredAt: 0, firstSeenAt: NOW - 3 * H, lastSeenAt: NOW - 2 * H, actors: [], sources: [source('Reuters World', 'wire'), source('Meduza', 'regional')],
  status, statusRule: 'R-CONFIRM-2FAM', reasonKo: `${id} 이유`, disputed: false, signalCount: 1,
  counts: { independentFamilies: 2, tier1Families: 1, contradictingFamilies: 0, partySources: 0, unknownSources: 0, physicalMatches: 0 }, history: [], ...extra,
});
const response = (alerts: Alert[]): GetAlertsResponse => ({
  generatedAt: NOW - 60_000, alerts,
  summary: { total: alerts.length, byStatus: {}, byKind: {} }, sources: [{ id: 'ukmto', status: 'missing' }],
});
function setup(project: AlertScreenHooks['projector'] = () => null) {
  const hooks = {
    projector: vi.fn(project), focus: vi.fn(), endFocus: vi.fn(), openAnalysis: vi.fn(), retry: vi.fn(),
  };
  const screen = new WorldAlertScreen(hooks);
  const host = document.createElement('div');
  host.append(screen.bar.element, screen.footer, screen.pins.element, screen.list.element, screen.evidence.element);
  document.body.append(host);
  return { screen, hooks, host };
}
const rowIds = (host: HTMLElement) => [...host.querySelectorAll<HTMLElement>('.wfs-alert-row')].map((row) => row.dataset.alertId);
const chip = (host: HTMLElement, status: string) => host.querySelector<HTMLButtonElement>(`.wfs-alert-chip[data-status="${status}"]`)!;

afterEach(() => { document.body.replaceChildren(); vi.useRealTimers(); });

describe('WorldAlertScreen', () => {
  it('lists the newest update first, and the state chips are the filters with their counts', () => {
    const { screen, host } = setup();
    screen.setData(response([
      alert('old', 'confirmed', 'strike', { lastSeenAt: NOW - 20 * H }),
      alert('new', 'single', 'outage', { lastSeenAt: NOW - 1 * H }),
      alert('mid', 'likely', 'strike', { lastSeenAt: NOW - 5 * H }),
      alert('gone', 'contradicted', 'strike'),
    ]));
    expect(rowIds(host)).toEqual(['new', 'mid', 'old']);
    expect(chip(host, 'contradicted').textContent).toBe('✕ 반박됨 1');
    expect(chip(host, 'contradicted').getAttribute('aria-pressed')).toBe('false');
    chip(host, 'contradicted').click();
    expect(rowIds(host)).toContain('gone');
    chip(host, 'confirmed').click();
    expect(rowIds(host)).not.toContain('old');
    expect(host.querySelector('.wfs-alert-list-count')?.textContent).toBe('3건');
  });

  it('filters by kind group and keeps the chip counts in step with it', () => {
    const { screen, host } = setup();
    screen.setData(response([alert('a', 'confirmed', 'strike'), alert('b', 'likely', 'clash'), alert('c', 'confirmed', 'maritime'), alert('d', 'confirmed', 'policy')]));
    const kind = (label: string) => [...host.querySelectorAll<HTMLButtonElement>('.wfs-alert-kind')].find((button) => button.textContent === label)!;
    kind('분쟁·타격').click();
    expect(rowIds(host).sort()).toEqual(['a', 'b']);
    expect(chip(host, 'confirmed').textContent).toBe('● 확인 1');
    kind('정책·제재').click();
    expect(rowIds(host)).toEqual(['d']);
    kind('전체').click();
    expect(rowIds(host)).toHaveLength(4);
  });

  it('opens the evidence panel with claim, reason, rule, source timeline, five axes and history', () => {
    const { screen, host, hooks } = setup();
    screen.setData(response([alert('a', 'confirmed', 'strike', { history: [
      { at: NOW - 3 * H, from: '', to: 'single', ruleId: 'R-SINGLE' }, { at: NOW - 2 * H, from: 'single', to: 'confirmed', ruleId: 'R-CONFIRM-2FAM' },
    ], sources: [source('Meduza', 'regional', { publishedAt: NOW - 3 * H }), source('Reuters World', 'wire', { publishedAt: NOW - 2 * H })] })]));
    const row = host.querySelector<HTMLButtonElement>('.wfs-alert-row')!;
    row.click();
    const panel = host.querySelector<HTMLElement>('.wfs-alert-evidence')!;
    expect(panel.hidden).toBe(false);
    expect(host.querySelector<HTMLElement>('.wfs-alert-list')!.dataset.hidden).toBe('true');
    expect(panel.querySelector('.wfs-alert-evidence-claim')?.textContent).toBe('a 주장');
    expect(panel.textContent).toContain('원문: a claim');
    expect(panel.querySelector('.wfs-alert-reason')?.textContent).toBe('a 이유');
    expect(panel.textContent).toContain('규칙 R-CONFIRM-2FAM');
    expect(panel.textContent).toContain('하르키우 · 도시 단위');
    const names = [...panel.querySelectorAll('.wfs-alert-sources .wfs-alert-source-name')].map((n) => n.textContent);
    expect(names).toEqual(['Meduza', 'Reuters World']);
    expect(panel.querySelectorAll('.wfs-alert-axis')).toHaveLength(5);
    expect(panel.querySelector('.wfs-alert-history-summary')?.textContent).toBe('상태 이력 2건');
    expect(panel.textContent).toContain('독립 출처로 계산');
    expect(panel.textContent).toContain('AI 추출');
    expect(hooks.focus).toHaveBeenCalledWith([36.25, 49.98], panel);
    expect(row.getAttribute('aria-pressed')).toBe('true');
  });

  it('closing the panel returns the list, ends the map focus and returns focus to the row', () => {
    const { screen, host, hooks } = setup();
    screen.setData(response([alert('a', 'single', 'strike')]));
    const row = host.querySelector<HTMLButtonElement>('.wfs-alert-row')!;
    row.focus();
    row.click();
    host.querySelector<HTMLButtonElement>('.wfs-alert-close')!.click();
    expect(host.querySelector<HTMLElement>('.wfs-alert-evidence')!.hidden).toBe(true);
    expect(host.querySelector<HTMLElement>('.wfs-alert-list')!.dataset.hidden).toBeUndefined();
    expect(hooks.endFocus).toHaveBeenCalled();
    expect(document.activeElement).toBe(row);
    expect(screen.selected).toBeNull();
  });

  it('an alert with no location opens its evidence, says so, and never moves the map', () => {
    const { screen, host, hooks } = setup();
    screen.setData(response([alert('a', 'confirmed', 'policy', { place: { name: '', iso2: '', lat: 0, lon: 0, precision: 'none' } })]));
    expect(host.querySelector('.wfs-alert-meta')?.textContent).toContain('지도에 표시 안 됨');
    host.querySelector<HTMLButtonElement>('.wfs-alert-row')!.click();
    expect(host.querySelector('.wfs-alert-where')?.textContent).toContain('위치 없음');
    expect(hooks.focus).not.toHaveBeenCalled();
    expect(host.querySelector('.wfs-alert-foot-text')?.textContent).toContain('위치 없음 1건(목록만)');
  });

  it('shows a merged alert\'s signal count and the dispute block of a disputed alert', () => {
    const { screen, host } = setup();
    screen.setData(response([alert('a', 'confirmed', 'outage', { signalCount: 4, disputed: true, sources: [
      source('Reuters World', 'wire'), source('Meduza', 'regional'), source('AP', 'wire', { stance: 'contradicts', independent: false }),
    ] })]));
    expect(host.querySelector('.wfs-alert-row .wfs-alert-signals')?.textContent).toContain('신호 4회');
    expect(host.querySelector('.wfs-alert-row .wfs-alert-disputed')?.textContent).toBe('논쟁 중');
    host.querySelector<HTMLButtonElement>('.wfs-alert-row')!.click();
    const disputes = host.querySelector('.wfs-alert-disputes')!;
    expect(disputes).not.toBeNull();
    expect(disputes.textContent).toContain('AP');
  });

  it('the five axes tell a match, an observed absence and missing data apart', () => {
    const maritime = evidenceAxes(alert('m', 'confirmed', 'maritime', { sources: [source('UKMTO', 'official')], counts: { independentFamilies: 0, tier1Families: 0, contradictingFamilies: 0, partySources: 0, unknownSources: 0, physicalMatches: 0 } }));
    const byId = Object.fromEntries(maritime.map((axis) => [axis.id, axis]));
    expect(byId.maritime!.result).toBe('match');
    expect(byId.reports!.result).toBe('nodata');
    expect(byId.firms!.result).toBe('nodata');
    expect(byId.firms!.text).toContain('자료 없음');
    const news = Object.fromEntries(evidenceAxes(alert('n', 'confirmed', 'strike')).map((axis) => [axis.id, axis]));
    expect(news.reports!.text).toBe('일치 2건 · 독립 계열 2곳');
    expect(news.maritime!.result).toBe('nodata');
    // A policy notice has no physical axes at all and says why.
    expect(evidenceAxes(alert('p', 'confirmed', 'policy'))).toEqual([]);
    expect(Object.fromEntries(evidenceAxes(alert('o', 'confirmed', 'outage', { sources: [source('IODA', 'official')] })).map((axis) => [axis.id, axis.result])).outage).toBe('match');
  });

  it('explains in the evidence panel that a policy notice is its own official record', () => {
    const { screen, host } = setup();
    screen.setData(response([alert('p', 'confirmed', 'policy', { sources: [source('미국 연방관보', 'official', { independent: true })] })]));
    host.querySelector<HTMLButtonElement>('.wfs-alert-row')!.click();
    expect(host.querySelectorAll('.wfs-alert-axis')).toHaveLength(0);
    expect(host.querySelector('.wfs-alert-axis-note')?.textContent).toContain('공식 1차 출처가 곧 근거');
  });

  it('draws state-shaped pins at the projected place and marks approximate places with a dashed ring', async () => {
    const frames: FrameRequestCallback[] = [];
    vi.stubGlobal('requestAnimationFrame', (cb: FrameRequestCallback) => { frames.push(cb); return frames.length; });
    const project = (lat: number, lon: number) => ({ x: 400 + lon * 4, y: 300 - lat * 4 });
    const { screen, host } = setup(() => project);
    host.querySelector('.wfs-pins')!.getBoundingClientRect = () => ({ width: 1600, height: 600, left: 0, top: 0, right: 1600, bottom: 600, x: 0, y: 0, toJSON() {} });
    screen.setData(response([
      alert('conf', 'confirmed', 'strike'),
      alert('like', 'likely', 'strike', { place: { name: '키이우', iso2: 'UA', lat: 50.45, lon: 30.52, precision: 'city' } }),
      alert('sing', 'single', 'strike', { place: { name: '독일', iso2: 'DE', lat: 51, lon: 10, precision: 'country' } }),
      alert('part', 'party-only', 'strike', { place: { name: '러시아', iso2: 'RU', lat: 60, lon: 90, precision: 'region' } }),
      alert('none', 'confirmed', 'policy', { place: { name: '', iso2: '', lat: 0, lon: 0, precision: 'none' } }),
    ]));
    while (frames.length) frames.shift()!(0);
    const pins = [...host.querySelectorAll<SVGGElement>('.wfs-pin')];
    expect(pins.map((p) => p.dataset.alertId).sort()).toEqual(['conf', 'like', 'part', 'sing']);
    const pin = (id: string) => host.querySelector<SVGGElement>(`.wfs-pin[data-alert-id="${id}"]`)!;
    expect(pin('conf').querySelector('.wfs-pin-filled')).not.toBeNull();
    expect(pin('like').querySelector('.wfs-pin-half')).not.toBeNull();
    expect(pin('sing').querySelector('.wfs-pin-dashed')).not.toBeNull();
    expect(pin('part').querySelector('.wfs-pin-dot')).not.toBeNull();
    expect(pin('conf').querySelector('.wfs-pin-approx')).toBeNull();
    expect(pin('sing').querySelector('.wfs-pin-approx')?.getAttribute('r')).toBe('22');
    expect(pin('part').querySelector('.wfs-pin-approx')?.getAttribute('r')).toBe('15');
    expect(pin('conf').getAttribute('transform')).toBe(`translate(${400 + 36.25 * 4} ${300 - 49.98 * 4})`);
    // A pin opens the same evidence panel as its row.
    pin('like').dispatchEvent(new MouseEvent('click', { bubbles: true }));
    expect(host.querySelector<HTMLElement>('.wfs-alert-evidence')!.hidden).toBe(false);
    expect(host.querySelector('.wfs-alert-evidence-claim')?.textContent).toBe('like 주장');
    expect(pin('like').classList.contains('wfs-pin-selected')).toBe(true);
    vi.unstubAllGlobals();
  });

  it('a crowd of alerts at one place becomes a count badge that filters the list to that place', () => {
    const frames: FrameRequestCallback[] = [];
    vi.stubGlobal('requestAnimationFrame', (cb: FrameRequestCallback) => { frames.push(cb); return frames.length; });
    const project = (lat: number, lon: number) => ({ x: 400 + lon * 4, y: 300 - lat * 4 });
    const { screen, host } = setup(() => project);
    host.querySelector('.wfs-pins')!.getBoundingClientRect = () => ({ width: 1600, height: 600, left: 0, top: 0, right: 1600, bottom: 600, x: 0, y: 0, toJSON() {} });
    const us = { name: '미국', iso2: 'US', lat: 39, lon: -98, precision: 'country' };
    screen.setData(response([...Array.from({ length: 8 }, (_, i) => alert(`us${i}`, 'confirmed', 'policy', { place: us })), alert('ua', 'single', 'strike')]));
    while (frames.length) frames.shift()!(0);
    const badge = host.querySelector<SVGGElement>('.wfs-pin-cluster')!;
    expect(badge.querySelector('.wfs-pin-count')?.textContent).toBe('8');
    expect(host.querySelectorAll('.wfs-pin:not(.wfs-pin-cluster)')).toHaveLength(1);
    badge.dispatchEvent(new MouseEvent('click', { bubbles: true }));
    expect(rowIds(host)).toHaveLength(8);
    expect(host.querySelector('.wfs-alert-place-filter')?.textContent).toBe('미국 8건 ✕');
    host.querySelector<HTMLButtonElement>('.wfs-alert-place-filter')!.click();
    expect(rowIds(host)).toHaveLength(9);
    vi.unstubAllGlobals();
  });

  it('links only http(s) sources and never renders source text as markup', () => {
    const { screen, host } = setup();
    screen.setData(response([alert('a', 'confirmed', 'strike', { claimKo: '<b>주장</b>', sources: [
      source('Safe', 'wire'), source('Bad', 'regional', { url: 'javascript:alert(1)', title: '<img src=x onerror=alert(1)>' }),
    ] })]));
    host.querySelector<HTMLButtonElement>('.wfs-alert-row')!.click();
    const links = [...host.querySelectorAll<HTMLAnchorElement>('a.wfs-alert-source-name')];
    expect(links.map((link) => link.textContent)).toEqual(['Safe']);
    expect(links[0]?.rel).toBe('noopener noreferrer');
    expect(host.querySelector('img')).toBeNull();
    expect(host.querySelector('b')).toBeNull();
    expect(host.textContent).toContain('<img src=x onerror=alert(1)>');
  });

  it('says so when there is nothing, offers retry only before any data arrived, and keeps the last list on a failed refresh', () => {
    const { screen, host, hooks } = setup();
    expect(host.querySelector('.wfs-alert-notice')?.textContent).toBe('경보 불러오는 중');
    screen.showError();
    host.querySelector<HTMLButtonElement>('.wfs-alert-retry')!.click();
    expect(hooks.retry).toHaveBeenCalledTimes(1);
    screen.setData({ generatedAt: 0, alerts: [], summary: { total: 0, byStatus: {}, byKind: {} }, sources: [] });
    expect(host.querySelector('.wfs-alert-notice')?.textContent).toBe('아직 수집된 경보가 없습니다');
    screen.setData(response([alert('a', 'confirmed', 'strike')]));
    chip(host, 'confirmed').click();
    expect(host.querySelector('.wfs-alert-notice')?.textContent).toBe('이 조건에 맞는 경보가 없습니다');
    chip(host, 'confirmed').click();
    screen.showError();
    expect(rowIds(host)).toEqual(['a']);
    expect(host.querySelector('.wfs-alert-foot-text')?.textContent).toContain('마지막으로 받은 목록');
  });

  it('closes the evidence when the selected alert disappears from the data, and the footer opens 세계 분석', () => {
    const { screen, host, hooks } = setup();
    screen.setData(response([alert('a', 'confirmed', 'strike')]));
    host.querySelector<HTMLButtonElement>('.wfs-alert-row')!.click();
    expect(screen.selected).toBe('a');
    screen.setData(response([alert('b', 'confirmed', 'strike')]));
    expect(screen.selected).toBeNull();
    expect(host.querySelector<HTMLElement>('.wfs-alert-evidence')!.hidden).toBe(true);
    host.querySelector<HTMLButtonElement>('.wfs-alert-analysis')!.click();
    expect(hooks.openAnalysis).toHaveBeenCalledTimes(1);
    expect(host.querySelector('.wfs-alert-foot-text')?.textContent).toContain('GeoNames');
  });
});
