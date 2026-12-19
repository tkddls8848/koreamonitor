import { describe, expect, it, vi } from 'vitest';
import { WorldAlertList } from '../../src/components/world/WorldAlertList';
import type { Alert, GetAlertsResponse } from '../../src/services/alerts';

const NOW = Date.parse('2026-12-19T12:00:00Z');
const H = 3_600_000;
const source = (label: string, sourceClass: string, extra: Partial<Alert['sources'][number]> = {}) => ({
  family: label.toLowerCase(), label, url: `https://example.test/${label}`, title: `${label} report`, publishedAt: NOW - 2 * H,
  sourceClass, stance: 'supports', aiExtracted: true, independent: true, inWindow: true, ...extra,
});
const alert = (id: string, status: string, kind: string, extra: Partial<Alert> = {}): Alert => ({
  id, kind, claimKo: `${id} 주장`, claimOriginal: `${id} claim`, place: { name: '우크라이나', iso2: 'UA', lat: 49, lon: 31, precision: 'country' },
  occurredAt: 0, firstSeenAt: NOW - 3 * H, lastSeenAt: NOW - 2 * H, actors: [], sources: [source('Reuters World', 'wire'), source('Meduza', 'regional')],
  status, statusRule: 'R-CONFIRM-2FAM', reasonKo: `${id} 이유`, disputed: false,
  counts: { independentFamilies: 2, tier1Families: 1, contradictingFamilies: 0, partySources: 0, unknownSources: 0, physicalMatches: 0 }, history: [], signalCount: 1, ...extra,
});
const response = (alerts: Alert[]): GetAlertsResponse => ({
  generatedAt: NOW - 60_000, alerts,
  summary: { total: alerts.length, byStatus: Object.fromEntries([...new Set(alerts.map((a) => a.status))].map((s) => [s, alerts.filter((a) => a.status === s).length])), byKind: {} },
  sources: [{ id: 'ukmto', status: 'missing' }],
});
const rows = (panel: WorldAlertList) => [...panel.element.querySelectorAll<HTMLElement>('.wfs-alerts-item')].map((row) => row.dataset.status);

describe('WorldAlertList', () => {
  it('shows state chips, reasons and every source with its publish time', () => {
    vi.useFakeTimers({ now: NOW, toFake: ['Date'] });
    const panel = new WorldAlertList();
    panel.setData(response([alert('가', 'confirmed', 'strike', { disputed: true })]));
    const item = panel.element.querySelector('.wfs-alerts-item')!;
    expect(item.querySelector('.wfs-alerts-state')?.textContent).toBe('● 확인');
    expect(item.querySelector('.wfs-alerts-reason')?.textContent).toBe('가 이유');
    expect(item.querySelector('.wfs-alerts-disputed')?.textContent).toBe('논쟁 중');
    expect(item.querySelector('.wfs-alerts-meta')?.textContent).toBe('타격 · 우크라이나 (국가 단위) · 2시간 전');
    const sources = [...item.querySelectorAll('.wfs-alerts-source')];
    expect(sources).toHaveLength(2);
    expect(sources[0]?.querySelector('.wfs-alerts-source-time')?.textContent).toMatch(/12\. ?19\..*KST|12.*19.*KST/);
    expect(sources[0]?.textContent).toContain('통신사');
    expect(sources[0]?.textContent).toContain('독립 출처로 계산');
    expect(panel.element.querySelector('.wfs-alerts-footer')?.textContent).toContain('입력 1곳 자료 없음');
    vi.useRealTimers();
  });

  it('lists the newest update first and shows a merged alert\'s signal count with first and last seen', () => {
    vi.useFakeTimers({ now: NOW, toFake: ['Date'] });
    const panel = new WorldAlertList();
    panel.setData(response([
      alert('old', 'confirmed', 'strike', { lastSeenAt: NOW - 20 * H }),
      alert('new', 'single', 'outage', { lastSeenAt: NOW - 1 * H, firstSeenAt: NOW - 30 * H, signalCount: 4 }),
      alert('mid', 'likely', 'strike', { lastSeenAt: NOW - 5 * H }),
    ]));
    expect(rows(panel)).toEqual(['single', 'likely', 'confirmed']);
    const items = [...panel.element.querySelectorAll<HTMLElement>('.wfs-alerts-item')];
    const signals = items[0]!.querySelector('.wfs-alerts-signals')?.textContent ?? '';
    expect(signals).toContain('신호 4회');
    expect(signals).toContain('처음');
    expect(signals).toContain('마지막');
    expect(items[1]!.querySelector('.wfs-alerts-signals')).toBeNull();
    vi.useRealTimers();
  });

  it('hides contradicted and expired alerts until their chip is chosen, and still counts them', () => {
    const panel = new WorldAlertList();
    panel.setData(response([alert('a', 'confirmed', 'strike'), alert('b', 'contradicted', 'strike'), alert('c', 'expired', 'maritime')]));
    expect(rows(panel)).toEqual(['confirmed']);
    const chip = (status: string) => panel.element.querySelector<HTMLButtonElement>(`.wfs-alerts-chip[data-status="${status}"]`)!;
    expect(chip('contradicted').textContent).toBe('✕ 반박됨 1');
    chip('contradicted').click();
    expect(rows(panel)).toEqual(['confirmed', 'contradicted']);
    expect(chip('contradicted').getAttribute('aria-pressed')).toBe('true');
    chip('confirmed').click();
    expect(rows(panel)).toEqual(['contradicted']);
  });

  it('filters by kind group', () => {
    const panel = new WorldAlertList();
    panel.setData(response([alert('a', 'confirmed', 'strike'), alert('b', 'likely', 'clash'), alert('c', 'confirmed', 'maritime'), alert('d', 'confirmed', 'policy')]));
    const kind = (label: string) => [...panel.element.querySelectorAll<HTMLButtonElement>('.wfs-alerts-kind')].find((button) => button.textContent === label)!;
    kind('분쟁·타격').click();
    expect(rows(panel)).toEqual(['confirmed', 'likely']);
    kind('정책·제재').click();
    expect(panel.element.querySelectorAll('.wfs-alerts-item')).toHaveLength(1);
    kind('전체').click();
    expect(panel.element.querySelectorAll('.wfs-alerts-item')).toHaveLength(4);
  });

  it('links only http(s) sources and never renders source text as markup', () => {
    const panel = new WorldAlertList();
    panel.setData(response([alert('a', 'confirmed', 'strike', { sources: [
      source('Safe', 'wire'),
      source('Bad', 'regional', { url: 'javascript:alert(1)', title: '<img src=x onerror=alert(1)>' }),
    ] })]));
    const links = [...panel.element.querySelectorAll<HTMLAnchorElement>('a.wfs-alerts-source-name')];
    expect(links.map((link) => link.textContent)).toEqual(['Safe']);
    expect(links[0]?.rel).toBe('noopener noreferrer');
    expect(panel.element.querySelector('img')).toBeNull();
    expect(panel.element.textContent).toContain('<img src=x onerror=alert(1)>');
  });

  it('says so when there is nothing, and offers retry only before any data arrived', () => {
    const retry = vi.fn();
    const panel = new WorldAlertList(retry);
    expect(panel.element.querySelector('.wfs-alerts-notice')?.textContent).toBe('경보 불러오는 중');
    panel.showError();
    panel.element.querySelector<HTMLButtonElement>('.wfs-alerts-retry')!.click();
    expect(retry).toHaveBeenCalledTimes(1);
    panel.setData(response([]));
    expect(panel.element.querySelector('.wfs-alerts-notice')?.textContent).toBe('이 조건에 맞는 경보가 없습니다');
    panel.setData({ generatedAt: 0, alerts: [], summary: { total: 0, byStatus: {}, byKind: {} }, sources: [] });
    expect(panel.element.querySelector('.wfs-alerts-notice')?.textContent).toBe('아직 수집된 경보가 없습니다');
  });

  it('keeps the last list when a refresh fails, and collapses without losing it', () => {
    const panel = new WorldAlertList();
    panel.setData(response([alert('a', 'confirmed', 'strike')]));
    panel.showError();
    expect(rows(panel)).toEqual(['confirmed']);
    expect(panel.element.querySelector('.wfs-alerts-footer')?.textContent).toContain('마지막으로 받은 목록');
    const toggle = panel.element.querySelector<HTMLButtonElement>('.wfs-alerts-toggle')!;
    toggle.click();
    expect(panel.element.dataset.collapsed).toBe('true');
    expect(toggle.getAttribute('aria-expanded')).toBe('false');
    toggle.click();
    expect(rows(panel)).toEqual(['confirmed']);
  });
});
