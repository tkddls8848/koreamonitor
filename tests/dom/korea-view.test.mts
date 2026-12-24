// @vitest-environment happy-dom
import { describe, expect, it } from 'vitest';

import { kindIcon, routeShield } from '../../src/korea/icons.ts';
import { ALL_KINDS } from '../../src/korea/model.ts';
import { renderDetailBody, renderDetailHead, renderRow } from '../../src/korea/view.ts';

const kst = (y: number, mo: number, d: number, h = 0, mi = 0) => Date.UTC(y, mo - 1, d, h - 9, mi);
const NOW = kst(2026, 12, 24, 6, 0);

function make(over: Record<string, unknown> = {}) {
  return {
    id: 'a', kind: '교통사고', subtype: '', title: '수도권제1순환선 교통사고', text: '(갓길)승용차 관련 사고 처리중',
    startedAt: kst(2026, 12, 24, 5, 50), expectedEndAt: 0, updatedAt: kst(2026, 12, 24, 5, 50), hasCoordinates: true,
    lat: 37.48, lon: 127.13, provinces: [] as string[], areaNames: [] as string[], unmappedAreas: [] as string[],
    roadName: '수도권제1순환선', direction: '종점방향', magnitude: 0, level: '', construction: false, locationUnknown: false,
    sources: [{ source: 'its', reportId: '1', reportedAt: 0, text: '(갓길)승용차 관련 사고 처리중' }], roadNo: '100', roadClass: 'expressway',
    dateOnly: false, summary: '', stretch: false,
    ...over,
  } as never;
}

describe('list row', () => {
  it('shows the kind, the shield, the title, how long ago, the text and the sources', () => {
    const row = renderRow(make(), NOW);
    expect(row.getAttribute('role')).toBe('option');
    expect(row.dataset.id).toBe('a');
    expect(row.querySelector('.kr-kind')?.textContent).toBe('교통사고');
    expect(row.querySelector('.kr-shield-expressway')?.getAttribute('aria-label')).toBe('고속국도 제100호선');
    expect(row.querySelector('.kr-row-title')?.textContent).toBe('수도권제1순환선 교통사고');
    expect(row.querySelector('.kr-elapsed')?.textContent).toBe('10분 전');
    expect(row.querySelector('.kr-row-body')?.textContent).toBe('(갓길)승용차 관련 사고 처리중');
    expect(row.querySelector('.kr-place')?.textContent).toBe('종점방향');
    expect([...row.querySelectorAll('.kr-chip')].map((chip) => chip.textContent)).toEqual(['국토부 ITS']);
  });

  it('never turns agency text into markup', () => {
    const hostile = '<img src=x onerror="window.__pwned=1"><script>window.__pwned=2</script>';
    const entry = make({ title: hostile, text: hostile, summary: '', areaNames: [hostile], sources: [{ source: 'its', reportId: '1', reportedAt: 0, text: hostile }] });
    const row = renderRow(entry, NOW);
    expect(row.querySelector('img')).toBeNull();
    expect(row.querySelector('script')).toBeNull();
    expect(row.querySelector('.kr-row-title')?.textContent).toBe(hostile);
    const detail = document.createElement('div');
    detail.append(...renderDetailHead(entry), ...renderDetailBody(entry, false, NOW));
    expect(detail.querySelector('img')).toBeNull();
    expect(detail.querySelector('script')).toBeNull();
    expect(detail.textContent).toContain(hostile);
    expect((window as unknown as { __pwned?: number }).__pwned).toBeUndefined();
  });

  it('shows the date, not "hours ago", when the agency gave only a date', () => {
    const row = renderRow(make({ kind: '공사', construction: true, startedAt: kst(2026, 12, 21), dateOnly: true, roadClass: '', roadNo: '' }), NOW);
    expect(row.querySelector('.kr-elapsed')?.textContent).toBe('12.21 시작');
    expect(row.textContent).not.toMatch(/시간 전/);
  });

  it('puts the plain reading in the row and keeps the agency text for the detail', () => {
    const original = '<통제>::에스케이로::외북동335::평동교차로::3,4차로::방류수 관로 설치';
    const entry = make({ text: original, summary: '외북동335에서 평동교차로 구간, 3,4차로. 방류수 관로 설치', roadClass: '', roadNo: '', sources: [{ source: 'its', reportId: '1', reportedAt: 0, text: original }] });
    expect(renderRow(entry, NOW).querySelector('.kr-row-body')?.textContent).toBe('외북동335에서 평동교차로 구간, 3,4차로. 방류수 관로 설치');
    const detail = document.createElement('div');
    detail.append(...renderDetailBody(entry, false, NOW));
    expect(detail.querySelector('.kr-text')?.textContent).toBe('외북동335에서 평동교차로 구간, 3,4차로. 방류수 관로 설치');
    expect(detail.querySelector('.kr-original')?.textContent).toContain('<통제>::에스케이로::외북동335::평동교차로::3,4차로::방류수 관로 설치');
  });

  it('marks a warning with its level and shows the areas, with no shield', () => {
    const row = renderRow(make({
      kind: '기상', title: '풍랑주의보', level: '주의보', hasCoordinates: false, startedAt: 0, roadClass: '', roadNo: '', roadName: '', direction: '',
      provinces: ['44'], areaNames: ['서해중부먼바다', '충남'], text: '풍랑주의보 : 서해중부먼바다',
      sources: [{ source: 'kma-warning', reportId: '1', reportedAt: 0, text: 'x' }],
    }), NOW);
    expect(row.querySelector('.kr-tag')?.textContent).toBe('주의보');
    expect(row.querySelector('.kr-tag')?.getAttribute('data-level')).toBe('주의보');
    expect(row.querySelector('.kr-shield')).toBeNull();
    expect(row.querySelector('.kr-place')?.textContent).toBe('서해중부먼바다, 충남');
    expect(row.querySelector('.kr-elapsed')?.textContent).toMatch(/^발표/);
  });
});

describe('detail', () => {
  const body = (entry: unknown, ended = false) => {
    const host = document.createElement('div');
    host.append(...renderDetailBody(entry as never, ended, NOW));
    return host;
  };

  it('says an incident ended and keeps its text', () => {
    const host = body(make(), true);
    expect(host.querySelector('.kr-ended')?.textContent).toContain('최신 목록에서 사라졌습니다');
    expect(host.querySelector('.kr-text')?.textContent).toBe('(갓길)승용차 관련 사고 처리중');
    expect(body(make(), false).querySelector('.kr-ended')).toBeNull();
  });

  it('lists when it started, when it should end, and where', () => {
    const host = body(make({ expectedEndAt: kst(2026, 12, 24, 6, 20) }));
    const pairs = [...host.querySelectorAll('dt')].map((dt) => [dt.textContent, dt.nextElementSibling?.textContent]);
    expect(pairs).toContainEqual(['발생', '12.24 05:50 (10분 전)']);
    expect(pairs).toContainEqual(['종료', '06:20 예정']);
    expect(pairs).toContainEqual(['방향', '종점방향']);
  });

  it('writes both agencies\' wording when two agencies reported it', () => {
    const entry = make({ sources: [{ source: 'utic', reportId: 'u', reportedAt: 0, text: '[사고] UTIC wording' }, { source: 'its', reportId: 'i', reportedAt: 0, text: 'ITS wording' }] });
    const host = body(entry);
    expect(host.querySelector('.kr-original summary')?.textContent).toBe('기관별 원문');
    expect([...host.querySelectorAll('.kr-original-item')].map((item) => item.textContent)).toEqual(['경찰청 UTIC[사고] UTIC wording', '국토부 ITSITS wording']);
    expect([...host.querySelectorAll('dd .kr-chip')].map((chip) => chip.textContent)).toEqual(['경찰청 UTIC', '국토부 ITS']);
  });

  it('explains that one stretch was reported at both ends', () => {
    expect(body(make({ stretch: true })).querySelector('.kr-note')?.textContent).toContain('양쪽 끝');
    expect(body(make()).querySelector('.kr-note')).toBeNull();
  });

  it('shows an earthquake\'s magnitude and an alert\'s level', () => {
    const quake = body(make({ kind: '지진', title: '충남 서천군 동쪽 9km 지역 규모 3.6', magnitude: 3.6, level: '확정', roadName: '', direction: '' }));
    expect([...quake.querySelectorAll('dt')].map((dt) => dt.textContent)).toContain('규모');
    expect(quake.querySelector('dd')?.textContent).toBeTruthy();
    const head = document.createElement('div');
    head.append(...renderDetailHead(make({ kind: '지진', title: '충남 서천군 동쪽 9km 지역 규모 3.6', magnitude: 3.6, roadClass: '' })));
    expect(head.querySelector('h2')?.textContent).toBe('충남 서천군 동쪽 9km 지역');
    expect(head.querySelector('.kr-tag')?.textContent).toBe('규모 3.6');
  });
});

describe('route shields', () => {
  it('draws the three classes and nothing when the class or the number is not certain', () => {
    expect(routeShield('expressway', '1')?.querySelector('svg text')?.textContent).toBe('1');
    expect(routeShield('national', '47')?.textContent).toBe('47');
    expect(routeShield('provincial', '508')?.textContent).toBe('508');
    for (const [roadClass, roadNo] of [['', '88'], ['expressway', ''], ['expressway', '0'], ['expressway', '-'], ['urban', '88'], ['national', '12345'], ['expressway', '<b>']]) {
      expect(routeShield(roadClass as string, roadNo as string), `${roadClass}/${roadNo}`).toBeNull();
    }
  });

  it('puts none on a row whose class is empty, as for 올림픽대로', () => {
    expect(renderRow(make({ roadName: '올림픽대로', title: '올림픽대로 교통사고', roadNo: '88', roadClass: '' }), NOW).querySelector('.kr-shield')).toBeNull();
  });
});

describe('marks', () => {
  it('draws eight different marks, each with its own outline', () => {
    const outlines = ALL_KINDS.map((kind) => {
      const icon = kindIcon(kind, 20, true);
      expect(icon.getAttribute('aria-hidden')).toBe('true');
      return [...icon.children].slice(0, 1).map((child) => `${child.tagName}:${child.getAttribute('d') ?? child.getAttribute('points') ?? `${child.getAttribute('r')}${child.getAttribute('rx')}`}`).join();
    });
    expect(new Set(outlines).size).toBe(8);
  });
});
