import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import i18next from 'i18next';
import { initTestI18n } from './helpers/i18n.mts';

const mocks = vi.hoisted(() => ({ alerts: vi.fn(), load: vi.fn(), lenses: vi.fn(), profiles: vi.fn(), exposure: vi.fn(), impacts: vi.fn(), mark: vi.fn(), stress: vi.fn(), auctions: vi.fn(), outages: vi.fn(), ecos: vi.fn(), trade: vi.fn(), dart: vi.fn(), federalRegister: vi.fn(), data: {} as Record<string, unknown> }));
vi.mock('@/services/world-overview', () => ({ loadWorldOverview: mocks.load, setWorldMark: mocks.mark }));
vi.mock('@/services/world-overview-view', async (importOriginal) => ({
  ...await importOriginal<typeof import('@/services/world-overview-view')>(),
  buildCountryDrawerData: vi.fn((_s, iso2) => ({ iso2, nameKo: iso2, nameEn: iso2, level: null, conflictLevel: null, ciiScore: null, updatedAt: 1, issue: null, relations: [], blocs: [], isToday: true, aiStatus: 'ok' })),
}));
vi.mock('@/services/impact-links', () => ({ loadImpactLinks: mocks.impacts }));
vi.mock('@/services/alerts', () => ({ loadAlerts: mocks.alerts }));
vi.mock('@/services/world-lenses', async (importOriginal) => ({
  ...await importOriginal<typeof import('@/services/world-lenses')>(),
  loadWorldLenses: mocks.lenses, loadCountryLensProfile: mocks.profiles, loadEventExposure: mocks.exposure,
}));
vi.mock('@/services/world-ticker', async (importOriginal) => ({
  ...await importOriginal<typeof import('@/services/world-ticker')>(),
  loadTickerItems: vi.fn(() => Promise.resolve([])),
}));
vi.mock('@/services/funding-stress', () => ({ loadFundingStress: mocks.stress }));
vi.mock('@/services/bootstrap', () => ({ ensureHydrated: vi.fn((key: string) => Promise.resolve(mocks.data[key])) }));
vi.mock('@/services/treasury-auctions', async (importOriginal) => ({
  ...await importOriginal<typeof import('@/services/treasury-auctions')>(), loadTreasuryAuctions: mocks.auctions,
}));
vi.mock('@/services/internet-outages-ioda', () => ({ loadIodaOutages: mocks.outages }));
vi.mock('@/services/eu-gas-flows', () => ({ loadEuGasFlows: vi.fn(() => Promise.resolve(null)) }));
vi.mock('@/services/kr-ecos', () => ({ loadKrEcosMacro: mocks.ecos }));
vi.mock('@/services/kr-customs-trade', () => ({ loadKrCustomsTrade: mocks.trade }));
vi.mock('@/services/kr-dart', () => ({ loadKrDartDisclosures: mocks.dart }));
vi.mock('@/services/federal-register', async (importOriginal) => ({
  ...await importOriginal<typeof import('@/services/federal-register')>(),
  loadFederalRegister: mocks.federalRegister,
}));
vi.mock('@/services/country-geometry', async (importOriginal) => ({
  ...await importOriginal<typeof import('@/services/country-geometry')>(),
  preloadCountryGeometry: vi.fn(() => new Promise(() => { /* geometry never needed here */ })),
}));
import { mountWorldFirstScreen, type WorldFirstScreenSlots } from '../../src/app/world-first-screen';

const snapshot = { date: '2026-11-22', availableDates: ['2026-11-21', '2026-11-22'], countries: {}, relations: [],
  anchors: { US: [-100, 40], KR: [128, 37] }, blocs: [], ai: { status: 'ok' }, generatedAt: 1 } as never;
const dates = ['2026-11-21', '2026-11-22'];
const reading = (country: string, value?: number, display?: number, rank?: number) =>
  ({ country, value, display, rank, asOf: value === undefined ? 0 : 1, period: '2025', components: {} });
const fixture = (lens: string, date = '') => {
  const catalog = [
    { id: 'pressure', domain: 'security', coverage: 2, partial: true, sources: [] },
    { id: 'fx-pressure', domain: 'economy', coverage: 3, partial: false, sources: [] },
    { id: 'growth', domain: 'economy', cadence: 'Annual', coverage: 3, partial: false, sources: [] },
    { id: 'fixture', domain: 'economy', label: '추가 렌즈', coverage: 0, partial: true, sources: [] },
    { id: 'trade', domain: 'trade-energy', coverage: 0, partial: true, sources: [] },
    { id: 'displacement', domain: 'society', coverage: 0, partial: true, sources: [] },
  ];
  return { lens, date: date || dates[1], catalog, availableDates: dates, movers7d: [], movers30d: [], worldMovers: [], lensesWithBaselines: 0,
    countries: [reading('JP', 6, 100, 1), reading('US', 0, 0, 2), ...(lens === 'pressure' ? [reading('KR')] : [reading('KR', -1, 0, 3)])] };
};
function setup(view: 'alerts' | 'analysis' = 'analysis') {
  localStorage.setItem('worldmonitor-first-screen-view', JSON.stringify(view));
  const root = document.createElement('div');
  const createSlot = (key: keyof Omit<WorldFirstScreenSlots, 'root'>) => {
    const node = document.createElement('div');
    node.dataset.slot = key;
    root.append(node);
    return node;
  };
  const slots: WorldFirstScreenSlots = {
    root,
    masthead: createSlot('masthead'),
    dispatch: createSlot('dispatch'),
    stage: createSlot('stage'),
    shelf: createSlot('shelf'),
  };
  const map = { setWorldOverviewMode: vi.fn(), setWorldOverview: vi.fn(), onWorldProjectionChanged: vi.fn(),
    worldProjector: () => null, zoomBy: vi.fn(), resetWorldView: vi.fn(), focusWorldEvidence: vi.fn(), endWorldEvidenceFocus: vi.fn() };
  document.body.append(root);
  const ctx = { map } as never;
  return { root, slots, map, ctx };
}
afterEach(() => {
  document.body.replaceChildren();
  sessionStorage.clear();
  localStorage.removeItem('worldmonitor-first-screen-view');
  localStorage.removeItem('worldmonitor-workbench-lens');
  localStorage.removeItem('worldmonitor-workbench-mode');
  localStorage.removeItem('worldmonitor-workbench-horizon');
  vi.clearAllMocks();
  vi.useRealTimers();
  mocks.data = {};
});
beforeEach(() => {
  mocks.alerts.mockResolvedValue({ generatedAt: 0, alerts: [], summary: { total: 0, byStatus: {}, byKind: {} }, sources: [] });
  mocks.lenses.mockImplementation(async (lens, date) => fixture(lens, date));
  mocks.profiles.mockImplementation(async (codes: string[], date: string) => ({
    date, catalog: fixture('pressure').catalog, availableDates: dates,
    profiles: codes.map(country => ({ country, lenses: ['pressure', 'growth'].map(lens => ({
      lens, current: fixture(lens).countries.find(row => row.country === country), history: [],
    })) })),
  }));
  mocks.exposure.mockResolvedValue({ countries: [{ country: 'JP', value: 40, asOf: 1, components: [], partial: true }], countriesWithEvidence: 1, countriesRequested: 2, sources: [] });
  mocks.impacts.mockResolvedValue({ generatedAt: 0, links: [], summary: { today: [], byCountry: {} }, sources: [], countryEvents: [] });
  mocks.stress.mockResolvedValue(null); mocks.auctions.mockResolvedValue(null); mocks.outages.mockResolvedValue([]);
  mocks.ecos.mockResolvedValue(null); mocks.trade.mockResolvedValue(null); mocks.dart.mockResolvedValue([]); mocks.federalRegister.mockResolvedValue([]);
});

describe('mountWorldFirstScreen', () => {
  it('renders available gauges while the world snapshot and supplemental data are pending', async () => {
    mocks.data = { imfCofer: { latest: { period: '2026-Q2', shares: { USD: 56.7 } } } };
    mocks.load.mockImplementationOnce(() => new Promise(() => {}));
    const { slots, ctx } = setup();
    const mounted = mountWorldFirstScreen(ctx, slots, { openFullView() {}, openCountryBrief() {} });
    try {
      await vi.waitFor(() => expect(slots.shelf.querySelector('[data-gauge="cofer"]')?.textContent).toContain('56.7%'));
      expect(slots.stage.querySelector('.wfs-status-banner')?.getAttribute('data-state')).toBe('loading');
      expect(mocks.stress).not.toHaveBeenCalled();
    } finally {
      mounted.destroy();
    }
  });
  it('shows global gauges and indicator log entries, and links a CLI turn to its country card', async () => {
    const date = new Date().toISOString().slice(0, 10);
    const startOfMonth = new Date(`${date.slice(0, 7)}-01T00:00:00Z`);
    startOfMonth.setUTCDate(0);
    const period = startOfMonth.toISOString().slice(0, 7);
    const gpr = { date, value: 500, average30d: 300, normal: 180, dailySpike: true, sustainedSpike: true };
    const cli = { period, value: 101, phase: 'expansion', change: 0.3, turningPoint: 'trough' };
    mocks.data = {
      oecdCli: { series: { G20: cli, US: cli } },
      gpr: { latest: gpr, countries: { US: { period, value: 3.8 } }, spikes: [gpr] },
      imfCofer: { latest: { period: '2026-Q2', shares: { USD: 56.7 }, usdYoyPp: -0.24 } },
      pinkSheet: { latest: { period, indices: { energy: { yoyPct: 89.3 }, food: { yoyPct: 14.7 } } },
        spikes: [{ period, key: 'energy', momPct: -12 }] },
    };
    mocks.load.mockResolvedValue({ snapshot, archivedDates: [] });
    const { slots, ctx } = setup();
    const mounted = mountWorldFirstScreen(ctx, slots, { openFullView() {}, openCountryBrief() {} });
    try {
      await vi.waitFor(() => expect(slots.shelf.querySelectorAll('[data-gauge]')).toHaveLength(5));
      expect(slots.shelf.querySelector('[data-gauge="cofer"]')?.textContent).toContain('56.7%');
      expect(slots.shelf.querySelector('[data-gauge="gpr"]')?.textContent).toContain('300.0 / 180.0');
      slots.shelf.querySelector<HTMLButtonElement>('#logToggleBtn')?.click();
      const rows = [...slots.stage.querySelectorAll<HTMLElement>('li[data-kind="global-indicator"]')];
      expect(rows).toHaveLength(4);
      const cliRow = rows.find((row) => row.textContent?.includes('CLI'));
      cliRow?.querySelector('button')?.click();
      expect(slots.stage.querySelectorAll('[data-section="country-indicators"] [data-gauge]')).toHaveLength(2);
      expect(slots.stage.querySelector('[data-section="country-indicators"] [data-gauge="gpr"]')?.textContent).toContain('3.80');
    } finally {
      mounted.destroy();
    }
  });
  it('mounts chrome and reports an empty snapshot', async () => {
    mocks.load.mockResolvedValue({ snapshot: null, archivedDates: [] }); const { slots, map, ctx } = setup();
    const mounted = mountWorldFirstScreen(ctx, slots, { openFullView() {}, openCountryBrief() {} }); await vi.waitFor(() => expect(slots.stage.querySelector('.wfs-status-banner')?.getAttribute('data-state')).toBe('empty'));
    expect(slots.masthead.querySelector('[data-threat="0"]')).not.toBeNull();
    expect(slots.shelf.querySelector('.wfs-ops-clocks')).not.toBeNull();
    expect(slots.shelf.querySelectorAll('.bm-counts button')).toHaveLength(3);
    expect(slots.stage.querySelector('.coord-axis-top')).toBeNull();
    const more = slots.shelf.querySelector<HTMLButtonElement>('.bm-more-toggle')!;
    const panel = slots.shelf.querySelector('.bm-more-popover')!;
    expect(more.getAttribute('popovertarget')).toBe(panel.id);
    expect(panel.getAttribute('popover')).toBe('auto');
    expect(panel.contains(slots.shelf.querySelector('#logToggleBtn'))).toBe(true);
    expect(panel.contains(slots.shelf.querySelector('.bm-domestic-toggle'))).toBe(true);
    expect(slots.stage.querySelector('.wfs-ops-event-log')?.getAttribute('data-collapsed')).toBe('true');
    expect(slots.masthead.children.length).toBeGreaterThan(0); expect(slots.dispatch.children.length).toBeGreaterThan(0); expect(slots.shelf.children.length).toBeGreaterThan(0); expect(map.setWorldOverviewMode).toHaveBeenCalledWith(true); mounted.destroy();
    expect(slots.shelf.querySelector('.bm-more-popover')).toBeNull();
  });
  it('recovers from a failed impact request and connects dated evidence to the country brief', async () => {
    localStorage.setItem('worldmonitor-workbench-lens', 'pressure');
    const at = Date.now() - 3_600_000;
    const link = {
      id: 'tariffs:US:KR', actor: 'US', target: 'KR', kind: 'tariffs', magnitude: 73, direction: 'pressure',
      firstSeen: at, lastSeen: at, trend: 'new', headline: '',
      evidence: [{ title: 'Official tariff determination', publishedAt: at, source: 'Federal Register', url: 'https://example.com/order' }],
    };
    const delayed = { ...link, id: 'conflict:RU:UA', actor: 'RU', target: 'UA', kind: 'conflict', lastSeen: at - 22 * 86_400_000 };
    mocks.load.mockResolvedValue({ snapshot, archivedDates: [] });
    mocks.impacts.mockRejectedValueOnce(new Error('offline')).mockResolvedValueOnce({
      generatedAt: at + 1, links: [link, delayed], summary: { today: [link, delayed], byCountry: {} },
      sources: [{ id: 'ucdp', status: 'delayed', dataAsOf: delayed.lastSeen }],
      countryEvents: [{ id: 'country:conflict:KR', country: 'KR', kind: 'conflict', eventCount: 11, magnitude: 42, lastSeen: at, evidence: link.evidence }],
    });
    const { slots, ctx, map } = setup();
    const mounted = mountWorldFirstScreen(ctx, slots, { openFullView() {}, openCountryBrief() {} });
    try {
      const status = slots.stage.querySelector('.bm-status')!;
      await vi.waitFor(() => expect(status.getAttribute('data-state')).toBe('error'));
      status.querySelector('button')!.click();
      const openImpact = async () => {
        slots.shelf.querySelector<HTMLButtonElement>('.bm-list-toggle')!.click();
        const row = slots.stage.querySelector<HTMLButtonElement>('[data-impact-id="tariffs:US:KR"]');
        expect(row?.textContent).toContain('미국 → 대한민국');
        row?.click();
      };
      await vi.waitFor(() => expect(slots.shelf.querySelector('.bm-list-toggle')?.hasAttribute('disabled')).toBe(false));
      expect(slots.shelf.querySelector('.bm-sources')?.textContent).toContain('출처 지연 1/1');
      await openImpact();
      const evidence = slots.stage.querySelector('.bm-link-drawer')!;
      expect(evidence.getAttribute('data-state')).toBe('open');
      expect(evidence.querySelector('a')?.textContent).toBe('Official tariff determination');
      expect(map.focusWorldEvidence).toHaveBeenCalledWith([-100, 40], [126.98, 37.57], expect.any(Object));
      evidence.querySelectorAll<HTMLButtonElement>('.bm-endpoints button')[1]!.click();
      expect(map.endWorldEvidenceFocus).toHaveBeenCalled();
      expect(slots.stage.querySelector('[data-section="impact"]')?.textContent).toContain('수신 1');
      expect(slots.stage.querySelector('[data-section="korea-economy"]')).not.toBeNull();
      expect(slots.stage.querySelector('[data-section="country-events"]')?.textContent).toContain('국내 무력 사건 · 11건');
      slots.stage.querySelector<HTMLButtonElement>('[data-section="country-events"] button')!.click();
      expect(evidence.getAttribute('aria-label')).toBe('국내 사건 근거');
      expect(evidence.querySelector('a')?.textContent).toBe('Official tariff determination');
      document.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape' }));
      slots.stage.querySelector<HTMLButtonElement>('[data-section="impact"] [data-impact-id]')!.click();
      expect(evidence.textContent).toContain('대한민국 브리핑');
      document.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape' }));
      expect(evidence.getAttribute('data-state')).toBe('closed');
      expect(slots.stage.querySelector('.wfs-country-drawer:not(.bm-link-drawer)')?.getAttribute('data-state')).toBe('open');
      document.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape' }));
      expect(slots.stage.querySelector('.wfs-country-drawer:not(.bm-link-drawer)')?.getAttribute('data-state')).toBe('closed');
      await openImpact();
      window.dispatchEvent(new Event('wm:world:empty-map-click'));
      expect(evidence.getAttribute('data-state')).toBe('closed');
    } finally {
      mounted.destroy();
    }
  });
  it('keeps Korean endpoint labels and resets the domestic marker toggle on a fresh mount', async () => {
    const key = 'worldmonitor-battle-domestic-events';
    localStorage.removeItem(key);
    localStorage.setItem('worldmonitor-workbench-lens', 'pressure');
    const at = Date.now();
    const impact = { id: 'tariffs:US:KR', actor: 'US', target: 'KR', kind: 'tariffs', direction: 'pressure', lastSeen: at, magnitude: 50, evidence: [] };
    mocks.load.mockResolvedValue({ snapshot, archivedDates: [] });
    mocks.impacts.mockResolvedValue({
      links: [impact], summary: { today: [impact] }, sources: [],
      countryEvents: ['conflict', 'energy', 'financial'].map((kind) =>
        ({ id: kind, country: 'KR', kind, lastSeen: at, magnitude: 25, eventCount: 1 })),
    });
    try {
      for (let visit = 0; visit < 2; visit++) {
        const { slots, ctx } = setup();
        const mounted = mountWorldFirstScreen(ctx, slots, { openFullView() {}, openCountryBrief() {} });
        try {
          const button = slots.shelf.querySelector<HTMLButtonElement>('.bm-domestic-toggle')!;
          await vi.waitFor(() => expect(slots.stage.querySelector('.bm-story-label')?.textContent).toBe('미국 → 한국 관세'));
          expect([...slots.stage.querySelectorAll('.bm-country-label')].map((label) => label.textContent)).toEqual(['한국', '미국']);
          expect(button.getAttribute('aria-pressed')).toBe('false');
          expect(slots.stage.querySelectorAll('.bm-country-event')).toHaveLength(0);
          button.click();
          expect(slots.stage.querySelectorAll('.bm-country-event')).toHaveLength(3);
          expect(localStorage.getItem(key)).toBeNull();
        } finally {
          mounted.destroy();
        }
      }
    } finally {
      localStorage.removeItem(key);
    }
  });
  it('keeps the existing view on errors and shows an error banner', async () => {
    mocks.load.mockResolvedValue({ snapshot, archivedDates: [] });
    mocks.lenses.mockResolvedValueOnce(fixture('pressure')).mockRejectedValueOnce(new Error('offline'));
    const { slots, map, ctx } = setup();
    const mounted = mountWorldFirstScreen(ctx, slots, { openFullView() {}, openCountryBrief() {} });
    await vi.waitFor(() => expect(slots.shelf.querySelector<HTMLButtonElement>('[aria-label="이전 보관일"]')?.disabled).toBe(false));
    const calls = map.setWorldOverview.mock.calls;
    const previous = calls[calls.length - 1]?.[0];
    slots.shelf.querySelector<HTMLButtonElement>('[aria-label="이전 보관일"]')!.click();
    await vi.waitFor(() => expect(slots.stage.querySelector('.wl-panel')?.textContent).toContain('렌즈 자료를 불러오지 못했습니다.'));
    expect(calls[calls.length - 1]?.[0].countries).toEqual(previous.countries);
    mounted.destroy();
  });
  it('changes impact kinds, opens country drawer, loads archived dates, and removes listeners', async () => {
    mocks.load.mockResolvedValue({ snapshot, archivedDates: [] }); const { slots, ctx } = setup(); const mounted = mountWorldFirstScreen(ctx, slots, { openFullView() {}, openCountryBrief() {} });
    await vi.waitFor(() => expect(slots.shelf.querySelector<HTMLButtonElement>('[aria-label="이전 보관일"]')?.disabled).toBe(false));
    const filter = slots.stage.querySelector<HTMLButtonElement>('.bm-filters [data-kind="conflict"]')!;
    filter.click();
    expect(filter.getAttribute('aria-pressed')).toBe('true');
    window.dispatchEvent(new CustomEvent('wm:world:country-click', { detail: { code: 'JP' } })); expect(slots.stage.querySelector('.wfs-country-drawer')?.getAttribute('data-state')).toBe('open');
    slots.shelf.querySelector<HTMLButtonElement>('[aria-label="이전 보관일"]')!.click();
    await vi.waitFor(() => expect(mocks.lenses).toHaveBeenCalledWith('fx-pressure', '2026-11-21'));
    await vi.waitFor(() => expect(slots.shelf.querySelector('.wl-dock')?.getAttribute('data-archive')).toBe('true'));
    mounted.destroy(); window.dispatchEvent(new CustomEvent('wm:world:country-click', { detail: { code: 'KR' } })); expect(slots.stage.querySelector('.wfs-country-drawer')).toBeNull();
  });
  it('wires counter filters, log toggle, breaking alerts, and lifecycle timers', async () => {
    vi.useFakeTimers();
    mocks.load.mockResolvedValue({ snapshot, archivedDates: [] });
    const { slots, ctx } = setup();
    const mounted = mountWorldFirstScreen(ctx, slots, { openFullView() {}, openCountryBrief() {} });
    await vi.waitFor(() => expect(slots.shelf.querySelector('.bm-counts')).not.toBeNull());
    slots.shelf.querySelectorAll<HTMLButtonElement>('.bm-counts button')[1]?.click();
    expect(slots.stage.querySelector('.bm-windows [aria-pressed="true"]')?.textContent).toBe('24H');
    slots.shelf.querySelector<HTMLButtonElement>('#logToggleBtn')!.click();
    expect(slots.stage.querySelector('.wfs-ops-event-log')?.getAttribute('data-collapsed')).toBe('false');
    const alert = { id: 'alert-1', headline: '긴급 속보', source: '테스트', threatLevel: 'critical', timestamp: new Date(), origin: 'rss_alert', countryCode: 'KR', corroboration: {} };
    document.dispatchEvent(new CustomEvent('wm:breaking-news', { detail: alert }));
    expect(slots.stage.querySelector('.wfs-ops-event-title')?.textContent).toBe('긴급 속보');
    const breaking = [...slots.shelf.querySelectorAll('button')].find(button => button.title === '긴급 속보');
    expect(breaking).toBeDefined();
    breaking?.click();
    expect(slots.stage.querySelector('.bm-link-drawer')?.getAttribute('aria-label')).toBe('속보 근거');
    expect(slots.stage.querySelector('.bm-link-drawer')?.textContent).toContain('긴급 속보');
    mounted.onLeave();
    mounted.destroy();
    expect(vi.getTimerCount()).toBe(0);
  });

  it('words the currency value lens as the currency\u2019s own signed move in %, in movers, ranking and legend', async () => {
    mocks.load.mockResolvedValue({ snapshot, archivedDates: [] });
    mocks.lenses.mockResolvedValue({
      ...fixture('fx-pressure'),
      lensesWithBaselines: 1,
      worldMovers: [
        { lens: 'fx-pressure', country: 'TR', countries: ['TR'], sharedSeries: '', horizon: 7, change: -1.1, value: -4.2 },
        { lens: 'fx-pressure', country: 'BR', countries: ['BR'], sharedSeries: '', horizon: 30, change: -3.5, value: -3.5 },
      ],
      countries: [
        { ...reading('NO', 2.5, 70, 1), change30d: 2.5 }, { ...reading('US', 0, 50, 2), change30d: 0 },
        { ...reading('TR', -4.2, 19, 3), change30d: -4.2 },
      ],
    });
    const { slots, ctx } = setup();
    const mounted = mountWorldFirstScreen(ctx, slots, { openFullView() {}, openCountryBrief() {} });
    try {
      const mover = await vi.waitFor(() => {
        const card = slots.stage.querySelector<HTMLElement>('[data-mover="fx-pressure:TR"]');
        if (!card) throw new Error('Movers are loading');
        return card;
      });
      expect(mover.querySelector('.wl-mover-name')?.textContent).toBe('튀르키예 · 통화 가치');
      const headline = mover.querySelector<HTMLElement>('.wl-mover-delta')!;
      expect(headline.textContent).toBe('−1.1% (7일)');
      expect(headline.dataset.tone).toBe('down');
      expect(mover.querySelector('.wl-mover-level')?.textContent).toBe('30일 −4.2%');
      const month = slots.stage.querySelector('[data-mover="fx-pressure:BR"]')!;
      expect(month.querySelector('.wl-mover-name')?.textContent).toBe('브라질 · 통화 가치');
      expect(month.querySelector('.wl-mover-delta')?.textContent).toBe('−3.5% (30일)');
      expect(month.querySelector('.wl-mover-level')).toBeNull();
      expect(Array.from(slots.stage.querySelectorAll('.wl-rank-list .wl-score'), score => score.textContent))
        .toEqual(['+2.5 %', '0 %', '−4.2 %']);
      expect(Array.from(slots.stage.querySelectorAll('.wl-rank-list .wl-delta'), delta => delta.textContent))
        .toEqual(['+2.5 %', '0 %', '−4.2 %']);
      const legend = slots.stage.querySelector('.wl-legend') ?? document.querySelector('.wl-legend');
      expect(legend?.querySelector('.wl-scale-unit')?.textContent).toBe(' · %');
      expect(legend?.textContent).toContain('≤−4');
    } finally {
      mounted.destroy();
    }
  });

  it('expands a shared currency once in the ranking and keeps its members selectable', async () => {
    mocks.load.mockResolvedValue({ snapshot, archivedDates: [] });
    mocks.lenses.mockResolvedValue({
      ...fixture('fx-pressure'),
      countries: [
        { ...reading('AU', 6, 75, 1), sharedSeries: 'AUD' },
        { ...reading('NF', 6, 75, 1), sharedSeries: 'AUD' },
        reading('JP', 3, 65, 3),
      ],
    });
    const { slots, ctx, map } = setup();
    const mounted = mountWorldFirstScreen(ctx, slots, { openFullView() {}, openCountryBrief() {} });
    try {
      const list = await vi.waitFor(() => {
        const ranking = slots.stage.querySelector('.wl-rank-list');
        if (!ranking?.querySelector('.wl-rank-group')) throw new Error('FX ranking is loading');
        return ranking;
      });
      const group = list.querySelector<HTMLDetailsElement>('.wl-rank-group')!;
      const summary = group.querySelector('summary')!;
      expect(summary.textContent).toContain('호주 달러권 (호주 외 1)');
      expect(summary.querySelector('.wl-row-rank')?.textContent).toBe('1');
      expect(list.querySelector(':scope > .wl-ranking-row .wl-row-rank')?.textContent).toBe('2');
      expect(group.open).toBe(false);
      summary.click();
      expect(group.open).toBe(true);
      const members = Array.from(group.querySelectorAll<HTMLButtonElement>('.wl-rank-group-members [data-country]:not([data-action])'));
      expect(members.map(member => member.dataset.country)).toEqual(['AU', 'NF']);
      const countries = map.setWorldOverview.mock.lastCall?.[0].countries;
      expect(countries.NF.level).toBe(3);
      expect(countries.AU.level).toBe(countries.NF.level);
      members[1]?.click();
      expect(slots.stage.querySelector('.wfs-country-drawer')?.getAttribute('data-state')).toBe('open');
    } finally {
      mounted.destroy();
    }
  });

  it('switches catalog lenses, compares the KR baseline, and shows honest missing and exposure states', async () => {
    mocks.load.mockResolvedValue({ snapshot, archivedDates: [] });
    const { slots, ctx, map } = setup();
    const mounted = mountWorldFirstScreen(ctx, slots, { openFullView() {}, openCountryBrief() {} });
    try {
      const panel = slots.stage.querySelector('.wl-panel')!;
      await vi.waitFor(() => expect(panel.textContent).toContain('기준 데이터 누적 중: 0개 렌즈'));
      const switcher = slots.dispatch.querySelector<HTMLElement>('.wl-switcher')!;
      expect(switcher.dataset.lens).toBe('fx-pressure');
      expect(switcher.dataset.mode).toBe('level');
      expect(switcher.querySelector('.wl-fallback')?.textContent).toBe('비교 기준 없음 · 수준 표시');
      expect(switcher.querySelector('[data-lens-id="fixture"]')?.textContent).toContain('추가 렌즈');
      expect(switcher.querySelector('[data-lens-id="pressure"]')).toBeNull();
      document.dispatchEvent(new KeyboardEvent('keydown', { key: '1' }));
      await vi.waitFor(() => expect(switcher.dataset.lens).toBe('pressure'));
      expect(switcher.querySelector('[data-lens-id="pressure"]')?.textContent).toContain('◐');
      expect(panel.querySelector('.wl-pinned')?.textContent).toContain('자료 없음');
      const missing = panel.querySelector<HTMLDetailsElement>('.wl-missing')!;
      expect(missing.querySelector('[data-country="KR"]')).toBeNull();
      missing.open = true;
      missing.dispatchEvent(new Event('toggle'));
      expect(missing.querySelector('[data-country="KR"]')?.textContent).toContain('자료 없음');
      missing.open = false;
      missing.dispatchEvent(new Event('toggle'));
      expect(missing.querySelector('[data-country="KR"]')).toBeNull();
      document.dispatchEvent(new KeyboardEvent('keydown', { key: '2' }));
      await vi.waitFor(() => expect(switcher.dataset.lens).toBe('fx-pressure'));
      expect(switcher.querySelector('[data-lens-id="growth"]')?.textContent).toContain('연간');
      slots.dispatch.querySelector<HTMLButtonElement>('[data-lens-id="growth"]')?.click();
      await vi.waitFor(() => expect(panel.textContent).toContain('경제 성장 순위'));
      document.dispatchEvent(new KeyboardEvent('keydown', { key: '1' }));
      await vi.waitFor(() => expect(switcher.dataset.lens).toBe('pressure'));
      document.dispatchEvent(new KeyboardEvent('keydown', { key: '2' }));
      await vi.waitFor(() => expect(switcher.dataset.lens).toBe('growth'));
      expect(map.setWorldOverview.mock.lastCall?.[0].countries.US.level).toBe(0);
      expect(slots.stage.querySelector('.wl-impact-controls')?.hasAttribute('hidden')).toBe(true);
      panel.querySelector<HTMLButtonElement>('.wl-ranking-row button[data-country="JP"][data-action="compare"]')?.click();
      await vi.waitFor(() => expect(mocks.profiles).toHaveBeenCalledWith(['KR', 'JP'], dates[1]));
      expect(panel.getAttribute('data-view')).toBe('compare');
      expect(map.setWorldOverview.mock.lastCall?.[0].lens.compare).toEqual(['KR', 'JP']);
      await vi.waitFor(() => expect(panel.querySelector('.wl-matrix-row button')).toBeTruthy());
      expect(panel.querySelectorAll('.wl-domain-group')).toHaveLength(4);
      panel.querySelector<HTMLButtonElement>('.wl-matrix-row .wl-button')?.click();
      await vi.waitFor(() => expect(slots.stage.querySelector('[data-section="lens-profile"] .wl-profile-row')?.textContent).toContain('정책 압박'));
      expect(slots.stage.querySelectorAll('.wl-profile .wl-domain-group')).toHaveLength(4);
      expect(slots.stage.querySelector('[data-section="korea-economy"]')).not.toBeNull();
      const scenarios = [...slots.shelf.querySelectorAll('button')].find(button => button.textContent?.startsWith('시나리오'));
      scenarios?.click();
      [...panel.querySelectorAll('button')].find(button => button.textContent?.includes('호르무즈'))?.click();
      await vi.waitFor(() => expect(panel.textContent).toContain('40점'));
      expect(panel.textContent).toContain('노출 산정 기준');
      expect(map.setWorldOverview.mock.lastCall?.[0].lens.id).toBe('exposure');
    } finally {
      mounted.destroy();
    }
  });
  it('loads the supplemental data after the first map draw and stops its refresh while hidden', async () => {
    vi.useFakeTimers();
    mocks.load.mockResolvedValue({ snapshot, archivedDates: [] });
    mocks.stress.mockResolvedValue({ ofrFsi: null, sofr: null });
    mocks.outages.mockResolvedValue([]);
    mocks.ecos.mockResolvedValue(null); mocks.trade.mockResolvedValue(null); mocks.dart.mockResolvedValue([]);
    const { slots, map, ctx } = setup();
    const mounted = mountWorldFirstScreen(ctx, slots, { openFullView() {}, openCountryBrief() {} });
    await vi.waitFor(() => expect(map.setWorldOverview).toHaveBeenCalled());
    await vi.waitFor(() => expect(mocks.outages).toHaveBeenCalledTimes(1));
    expect(mocks.ecos).toHaveBeenCalledTimes(1); expect(mocks.trade).toHaveBeenCalledTimes(1); expect(mocks.dart).toHaveBeenCalledTimes(1);
    expect(map.setWorldOverview).toHaveBeenCalled();
    await vi.advanceTimersByTimeAsync(10 * 60 * 1000);
    expect(mocks.outages).toHaveBeenCalledTimes(2);
    expect(mocks.ecos).toHaveBeenCalledTimes(2); expect(mocks.trade).toHaveBeenCalledTimes(2); expect(mocks.dart).toHaveBeenCalledTimes(2);
    mounted.onLeave();
    await vi.advanceTimersByTimeAsync(10 * 60 * 1000);
    expect(mocks.outages).toHaveBeenCalledTimes(2);
    expect(mocks.ecos).toHaveBeenCalledTimes(2); expect(mocks.trade).toHaveBeenCalledTimes(2); expect(mocks.dart).toHaveBeenCalledTimes(2);
    mounted.destroy();
    expect(vi.getTimerCount()).toBe(0);
  });

  it('opens the Federal Register country card from an event log entry', async () => {
    const doc = {
      id: '2026-22385', date: '2026-11-02', title: 'Tariffs on <imports>', type: 'Proclamation',
      topic: 'tariff', countries: ['JP', 'US'], url: 'https://www.federalregister.gov/documents/2026/11/02/2026-22385/adjusting-imports',
    };
    mocks.load.mockResolvedValue({ snapshot, archivedDates: [] });
    mocks.federalRegister.mockResolvedValue([
      doc,
      { ...doc, id: '2026-22384', topic: 'other', title: 'Unrelated determination', countries: ['AU'] },
    ]);
    const { slots, ctx } = setup();
    const mounted = mountWorldFirstScreen(ctx, slots, { openFullView() {}, openCountryBrief() {} });
    try {
      const entry = () => slots.stage.querySelector('li[data-kind="federal-register"]');
      await vi.waitFor(() => expect(entry()?.textContent).toContain(doc.title));
      expect(slots.stage.querySelectorAll('li[data-kind="federal-register"]')).toHaveLength(1);
      expect(entry()?.querySelector('time')?.dateTime).toBe(doc.date);
      expect(entry()?.querySelector('.wfs-ops-event-publication')).toBeNull();
      expect(entry()?.querySelector('a')?.href).toBe(doc.url);
      entry()?.querySelector('button')?.click();
      const card = slots.stage.querySelector('[data-section="federal-register"]');
      expect(card?.textContent).toContain(doc.title);
      expect(card?.textContent).not.toContain('Unrelated determination');
      expect(card?.querySelector('imports')).toBeNull();
      expect(card?.querySelector('a')?.href).toBe(doc.url);
      expect(card?.querySelector('a')?.rel).toBe('noopener noreferrer');

      window.dispatchEvent(new CustomEvent('wm:world:country-click', { detail: { code: 'CA' } }));
      expect(slots.stage.querySelector('[data-section="federal-register"]')).toBeNull();
    } finally {
      mounted.destroy();
    }
  });

  it.each([['ko', '사전 공개'], ['en', 'Pre-publication']])('shows the %s inspection marker and scheduled date in both surfaces', async (language, label) => {
    await initTestI18n();
    await i18next.changeLanguage(language);
    const doc = {
      id: '2026-23939', date: '2026-11-24', filedAt: Date.parse('2026-11-23T13:45:00Z'),
      title: 'Antidumping Duty Proceedings on Tires From China', type: 'Notice',
      topic: 'tariff', countries: ['CN'], url: 'https://www.federalregister.gov/public-inspection/2026-23939/tires',
    };
    mocks.load.mockResolvedValue({ snapshot, archivedDates: [] });
    mocks.federalRegister.mockResolvedValue([doc]);
    const { slots, ctx } = setup();
    const mounted = mountWorldFirstScreen(ctx, slots, { openFullView() {}, openCountryBrief() {} });
    try {
      const entry = () => slots.stage.querySelector<HTMLLIElement>('li[data-kind="federal-register"]');
      await vi.waitFor(() => expect(entry()?.querySelector('.wfs-ops-event-publication')?.textContent).toBe(label));
      expect(entry()?.querySelector('time')?.dateTime).toBe(doc.date);
      expect(entry()?.querySelector('a')?.href).toBe(doc.url);
      entry()?.querySelector('button')?.click();
      const card = slots.stage.querySelector('[data-section="federal-register"]');
      expect(card?.querySelector('strong')?.textContent).toBe(label);
      expect(card?.querySelector('time')?.dateTime).toBe(doc.date);
      expect(card?.querySelector('a')?.href).toBe(doc.url);
    } finally {
      mounted.destroy();
      await i18next.changeLanguage('en');
    }
  });

  it('shows weak and strong coupons in the log and a benchmark pair next to funding stress', async () => {
    await initTestI18n();
    await i18next.changeLanguage('ko');
    vi.useFakeTimers();
    vi.setSystemTime(new Date('2026-11-23T23:00:00Z'));
    mocks.load.mockResolvedValue({ snapshot, archivedDates: [] });
    mocks.stress.mockResolvedValue({ sofr: { rate: 4.25, changeBp: 1 } });
    const coupon = { cusip: '91282CRX1', kind: 'note', term: '10-Year', date: '2026-11-10',
      at: Date.parse('2026-11-10T18:00:00Z'), verdict: 'weak', bidToCover: 2.46, resultsFile: 'R_20261110_1.pdf' };
    mocks.auctions.mockResolvedValue({
      coupons: [coupon, { ...coupon, cusip: '91282CRE3', kind: 'tips', verdict: 'strong' },
        { ...coupon, cusip: '912810UY2', kind: 'bond', term: '30-Year', verdict: 'neutral' }],
      nextBenchmarks: [{ kind: 'note', term: '10-Year', date: '2026-12-08', status: 'tentative' }],
    });
    const { slots, ctx } = setup();
    const mounted = mountWorldFirstScreen(ctx, slots, { openFullView() {}, openCountryBrief() {} });
    try {
      slots.shelf.querySelector<HTMLButtonElement>('#logToggleBtn')!.click();
      const entries = () => slots.stage.querySelectorAll('li[data-kind="treasury-auction"]');
      await vi.waitFor(() => expect(entries()).toHaveLength(2));
      expect(slots.stage.querySelector('.wfs-ops-event-log')?.getAttribute('data-collapsed')).toBe('false');
      const weak = Array.from(entries()).find((row) => row.textContent?.includes('수요 약세'));
      expect(weak?.textContent).toContain('미 국채 10년 입찰 · 수요 약세 · 2.46×');
      expect(weak?.querySelector('time')?.textContent).toBe('11-10');
      expect(weak?.querySelector('a')?.href).toContain('R_20261110_1.pdf');
      expect(Array.from(entries()).some((row) => row.textContent?.includes('수요 강세'))).toBe(true);
      const ticker = slots.masthead.querySelector('[data-ticker="treasury-auction-latest"]');
      expect(ticker?.previousElementSibling?.getAttribute('data-ticker')).toBe('sofr');
      expect(ticker?.nextElementSibling?.textContent).toContain('잠정 · 미 국채 10년 입찰12-08 ET');
    } finally {
      mounted.destroy();
      vi.useRealTimers();
      await i18next.changeLanguage('en');
    }
  });

  describe('alert view', () => {
    const NOW = Date.parse('2026-12-19T12:00:00Z');
    const alertRow = (id: string, status: string, extra: Record<string, unknown> = {}) => ({
      id, kind: 'strike', claimKo: `${id} 주장`, claimOriginal: `${id} claim`,
      place: { name: '하르키우', iso2: 'UA', lat: 49.98, lon: 36.25, precision: 'city' },
      occurredAt: 0, firstSeenAt: NOW - 3_600_000, lastSeenAt: NOW - 1_800_000, actors: [], status, statusRule: 'R-SINGLE',
      reasonKo: '단독 보도 · 근거 보강 대기', disputed: false, signalCount: 1, history: [],
      counts: { independentFamilies: 1, tier1Families: 0, contradictingFamilies: 0, partySources: 0, unknownSources: 0, physicalMatches: 0 },
      sources: [{ family: 'meduza', label: 'Meduza', url: 'https://example.test/a', title: 'Meduza report', publishedAt: NOW - 1_800_000, sourceClass: 'regional', stance: 'supports', aiExtracted: true, independent: true, inWindow: true }],
      ...extra,
    });
    const lastPainted = (map: { setWorldOverview: { mock: { calls: unknown[][] } } }) => map.setWorldOverview.mock.calls[map.setWorldOverview.mock.calls.length - 1]![0] as { lens?: unknown; countries: unknown };
    const response = (alerts: unknown[]) => ({ generatedAt: NOW - 60_000, alerts, summary: { total: alerts.length, byStatus: { single: alerts.length }, byKind: {} }, sources: [] });

    it('opens on the alert view with a neutral map, and keeps the lens workbench reachable as 세계 분석', async () => {
      mocks.load.mockResolvedValue({ snapshot, archivedDates: [] });
      mocks.alerts.mockResolvedValue(response([alertRow('a', 'single')]));
      const { root, slots, map, ctx } = setup('alerts');
      const mounted = mountWorldFirstScreen(ctx, slots, { openFullView() {}, openCountryBrief() {} });
      try {
        await vi.waitFor(() => expect(slots.stage.querySelectorAll('.wfs-alert-row')).toHaveLength(1));
        expect(root.classList.contains('wfs-view-alerts')).toBe(true);
        expect(root.classList.contains('wfs-view-analysis')).toBe(false);
        // The map paints no lens in the alert view.
        const painted = lastPainted(map);
        expect(painted.lens).toBeUndefined();
        expect(painted.countries).toEqual({});
        expect(slots.dispatch.querySelector('.wfs-alert-bar')).not.toBeNull();
        expect(slots.shelf.querySelector('.wfs-alert-foot')).not.toBeNull();
        // The workbench stays mounted (frozen, not deleted) behind the view switch.
        expect(slots.dispatch.querySelector('.wl-switcher')).not.toBeNull();
        slots.shelf.querySelector<HTMLButtonElement>('.wfs-alert-analysis')!.click();
        expect(root.classList.contains('wfs-view-analysis')).toBe(true);
        expect(JSON.parse(localStorage.getItem('worldmonitor-first-screen-view')!)).toBe('analysis');
        expect(lastPainted(map).lens).toBeDefined();
        slots.masthead.querySelector<HTMLButtonElement>('.wfs-back-to-alerts')!.click();
        expect(root.classList.contains('wfs-view-alerts')).toBe(true);
        expect(lastPainted(map).lens).toBeUndefined();
      } finally {
        mounted.destroy();
      }
    });

    it('opens the evidence panel from a list row, focuses the map on it, and closes with Escape', async () => {
      mocks.load.mockResolvedValue({ snapshot, archivedDates: [] });
      mocks.alerts.mockResolvedValue(response([alertRow('a', 'single'), alertRow('b', 'confirmed', { place: { name: '', iso2: '', lat: 0, lon: 0, precision: 'none' } })]));
      const { slots, map, ctx } = setup('alerts');
      const mounted = mountWorldFirstScreen(ctx, slots, { openFullView() {}, openCountryBrief() {} });
      try {
        await vi.waitFor(() => expect(slots.stage.querySelectorAll('.wfs-alert-row')).toHaveLength(2));
        const evidence = slots.stage.querySelector<HTMLElement>('.wfs-alert-evidence')!;
        expect(evidence.hidden).toBe(true);
        slots.stage.querySelector<HTMLButtonElement>('.wfs-alert-row[data-alert-id="a"]')!.click();
        expect(evidence.hidden).toBe(false);
        expect(evidence.textContent).toContain('a 주장');
        expect(map.focusWorldEvidence).toHaveBeenCalledWith([36.25, 49.98], [36.25, 49.98], expect.anything());
        document.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true }));
        expect(evidence.hidden).toBe(true);
        expect(map.endWorldEvidenceFocus).toHaveBeenCalled();
        // An alert without a location opens its evidence but never moves the map.
        map.focusWorldEvidence.mockClear();
        slots.stage.querySelector<HTMLButtonElement>('.wfs-alert-row[data-alert-id="b"]')!.click();
        expect(evidence.hidden).toBe(false);
        expect(evidence.textContent).toContain('위치 없음');
        expect(map.focusWorldEvidence).not.toHaveBeenCalled();
      } finally {
        mounted.destroy();
      }
    });

    it('ignores the workbench shortcuts while the alert view is shown', async () => {
      mocks.load.mockResolvedValue({ snapshot, archivedDates: [] });
      const { root, slots, ctx } = setup('alerts');
      const mounted = mountWorldFirstScreen(ctx, slots, { openFullView() {}, openCountryBrief() {} });
      try {
        await vi.waitFor(() => expect(slots.stage.querySelector('.wfs-alert-list')).not.toBeNull());
        const lens = slots.dispatch.querySelector('.wl-switcher')!.getAttribute('data-lens');
        document.dispatchEvent(new KeyboardEvent('keydown', { key: ']', bubbles: true }));
        document.dispatchEvent(new KeyboardEvent('keydown', { key: '2', bubbles: true }));
        expect(slots.dispatch.querySelector('.wl-switcher')!.getAttribute('data-lens')).toBe(lens);
        expect(root.classList.contains('wfs-view-alerts')).toBe(true);
      } finally {
        mounted.destroy();
      }
    });
  });
});
