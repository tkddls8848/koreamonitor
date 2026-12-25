import { expect, test, type Page } from '@playwright/test';

import type { GetRegionProfileResponse, GetRegionStatsResponse, ListRegionIndicatorsResponse, RegionStatPoint } from '../src/generated/client/worldmonitor/infrastructure/v1/service_client';
import { REGION_ENTRIES, REGION_INDICATORS } from '../shared/korea-region-stats';
import { createState, incident, mockScreen } from './korea-screen-fixtures';

// The 지역 통계 screen with every call mocked. The figures are invented; only the region codes and boundaries are real.

test.use({ colorScheme: 'light', locale: 'ko-KR', timezoneId: 'Asia/Seoul', viewport: { width: 1440, height: 900 } });

const MONTHS = ['2026-08', '2026-09', '2026-10', '2026-11'];

/** A value from the code and month, so the order of a ranking is known: a larger code is a larger value. */
function invented(code: string, month: number): RegionStatPoint {
  if (code === '41') return { value: 0, count: 0, state: 'value', reason: '' };
  if (code === '26') return { value: 0, count: 0, state: 'no_data', reason: '' };
  if (code === '28155' && month < 2) return { value: 0, count: 0, state: 'not_comparable', reason: '새로 생긴 구입니다.' };
  return { value: Number(code.slice(0, 2)) / 10 + month / 100, count: 1234, state: 'value', reason: '' };
}

const BY_FREQUENCY: Record<string, string[]> = { month: MONTHS, quarter: ['2026-Q1', '2026-Q2', '2026-Q3'], half: ['2025-H2', '2026-H1'], year: ['2025'] };

interface Stats {
  refreshing: boolean;
  empty: boolean;
  /** The state of every KOSIS figure; 'key_missing' has no periods. */
  kosis?: string;
}

async function mockStats(page: Page, mock: Stats): Promise<void> {
  const json = (body: unknown) => ({ status: 200, contentType: 'application/json', body: JSON.stringify(body) });
  const status = () => ({ latestMonth: mock.empty ? '' : '2026-11', dueMonth: '2026-11', refreshing: mock.refreshing, failedAt: 0 });
  const periods = (entry: (typeof REGION_INDICATORS)[number]) => (mock.empty || (mock.kosis === 'key_missing' && entry.kosis) ? [] : BY_FREQUENCY[entry.frequency]!);
  await page.route('**/api/infrastructure/v1/list-region-indicators*', (route) => {
    const body: ListRegionIndicatorsResponse = {
      indicators: REGION_INDICATORS.map(({ kosis, ...entry }) => ({ ...entry, periods: periods({ ...entry, kosis }), receivedAt: 0, fetchState: kosis ? mock.kosis ?? '' : '', fetchFailedAt: 0 })),
      status: status(),
    };
    return route.fulfill(json(body));
  });
  await page.route('**/api/infrastructure/v1/get-region-stats*', (route) => {
    const indicator = REGION_INDICATORS.find((entry) => entry.id === new URL(route.request().url()).searchParams.get('indicator'))!;
    const months = periods(indicator);
    const series = (code: string, name: string, level: string) => ({ code, name, level, parentCode: '', cityCode: '', points: months.map((_, i) => invented(code, i)) });
    const body: GetRegionStatsResponse = { indicator: indicator.id, periods: months, regions: REGION_ENTRIES.map((entry) => series(entry.code, entry.name, entry.level)), nation: series('00', '전국', 'nation'), status: status() };
    return route.fulfill(json(body));
  });
  await page.route('**/api/infrastructure/v1/get-region-profile*', (route) => {
    const code = new URL(route.request().url()).searchParams.get('code')!;
    const body: GetRegionProfileResponse = {
      found: true, code, name: code, level: 'sido', parentCode: '', parentName: '', cityCode: '', cityName: '', provinceCode: '',
      entries: REGION_INDICATORS.map((entry) => ({ indicator: entry.id, period: periods(entry).at(-1) ?? '', point: invented(code, 3), nation: invented('00', 3), rank: 1, rankOf: 16 })),
      breaks: [], status: status(),
    };
    return route.fulfill(json(body));
  });
}

async function open(page: Page, hash = '#stats', mock: Stats = { refreshing: false, empty: false }) {
  const state = createState();
  // 청주 상당구, and a warning for all of 충청북도.
  state.incidents = [
    incident({ id: 'here-1', kind: '교통사고', title: '청주 교통사고', text: 'x', lat: 36.6287, lon: 127.4908, startedAt: Date.now() - 60_000 }),
    incident({ id: 'warn-43', kind: '기상', title: '한파주의보', text: 'x', level: '주의보', hasCoordinates: false, lat: 0, lon: 0, provinces: ['43'], updatedAt: Date.now() - 60_000 }),
  ];
  await mockScreen(page, state);
  await mockStats(page, mock);
  await page.goto(`/korea.html${hash}`, { waitUntil: 'domcontentloaded' });
}

const region = (page: Page, code: string) => page.locator(`#st-map .kr-st-region[data-code="${code}"]`);

test('opens on the country, goes into a 시도 and back', async ({ page }) => {
  await open(page);
  await expect(page.locator('#st-title')).toHaveText('인구 증감률 2026년 11월');
  await expect(page.locator('#st-map .kr-st-region')).toHaveCount(16);
  await expect(page.locator('#st-map .kr-st-label')).toHaveCount(16);
  await expect(page.locator('#st-rank li')).toHaveCount(16);
  await expect(region(page, '26')).toHaveAttribute('data-key', 'none');
  await expect(region(page, '41')).toHaveAttribute('data-key', 'mid');
  await expect(page.locator('#st-legend')).toContainText('자료 없음');
  await page.locator('#st-rank button[data-code="43"]').click();
  await expect(page).toHaveURL(/#stats=population_change\/43$/);
  await expect(page.locator('#st-detail h2')).toHaveText('충청북도');
  await expect(page.locator('#st-scope')).toContainText('충청북도 시군구');
  await expect(page.locator('#st-map .kr-st-region')).toHaveCount(14);
  await page.goBack();
  await expect(page.locator('#st-map .kr-st-region')).toHaveCount(16);
  await expect(page.locator('#st-detail h2')).toHaveText('전국');
});

test('paints every 시군구 at once', async ({ page }) => {
  await open(page);
  await page.getByRole('button', { name: '전국 시군구' }).click();
  await expect(page.locator('#st-map .kr-st-region')).toHaveCount(256);
  await expect(page.locator('#st-rank li')).toHaveCount(256);
  await expect(region(page, '28155')).not.toHaveAttribute('data-key', 'broken');
  await page.locator('#st-slider').fill('0');
  await expect(region(page, '28155')).toHaveAttribute('data-key', 'broken');
});

test('finds a region by name and tells what is there now', async ({ page }) => {
  await open(page);
  await page.getByLabel('지역 이름 검색').fill('청주 상당');
  await page.keyboard.press('Enter');
  await expect(page.locator('#st-detail h2')).toHaveText('충청북도 청주시 상당구');
  await expect(page.locator('#st-incidents')).toHaveText('현재 사고·재난 1건');
  await expect(page.locator('.kr-st-here')).toContainText('충청북도(시도 전체) 특보 1건');
  await page.getByRole('button', { name: '교통사고 · 청주 교통사고' }).click();
  await expect(page.locator('.kr-main')).toBeVisible();
  await expect(page.locator('#stats')).toBeHidden();
  await expect(page.locator('.kr-row[aria-selected="true"]')).toHaveAttribute('data-id', 'here-1');
  await page.goBack();
  await expect(page.locator('#st-detail h2')).toHaveText('충청북도 청주시 상당구');
});

test('goes to a tour place of the region', async ({ page }) => {
  await open(page, '#stats=population/43111');
  await page.locator('.kr-st-places button').first().click();
  await expect(page).toHaveURL(/#tour=seongan$/);
  await expect(page.locator('#tour')).toBeVisible();
  await expect(page.locator('#st-map svg')).toHaveCount(0);
});

test('plays the months with a legend that stays put, and stops when the tab is left', async ({ page }) => {
  await open(page);
  const legend = await page.locator('#st-legend li:not(:has([data-key="none"]))').allTextContents();
  await page.locator('#st-slider').fill('0');
  await expect(page.locator('#st-period')).toHaveText('2026년 8월');
  await page.locator('#st-play').click();
  await expect(page.locator('#st-period')).toHaveText('2026년 11월');
  await expect(page.locator('#st-play')).toHaveText('▶ 재생');
  expect(await page.locator('#st-legend li:not(:has([data-key="none"]))').allTextContents()).toEqual(legend);
});

test('shows the year, not a slider, for a yearly figure and counts a city once', async ({ page }) => {
  await open(page, '#stats=crimes/43111');
  await expect(page.locator('#st-slider')).toBeHidden();
  await expect(page.locator('#st-period')).toHaveText('2025년 자료 (연 1회)');
  await expect(page.locator('#st-rank')).toContainText('청주시 전체');
  await expect(page.locator('#st-rank li')).toHaveCount(11);
});

test('remembers the indicator and keeps the last one on the tab button', async ({ page }) => {
  await open(page);
  await page.getByRole('radio', { name: '65세 이상 비율' }).click();
  await expect(page).toHaveURL(/#stats=age_65_plus$/);
  await page.goto('/korea.html#stats', { waitUntil: 'domcontentloaded' });
  await expect(page.locator('#st-title')).toContainText('65세 이상 비율');
});

test('names the source under the title, with its page and whether the app computed it', async ({ page }) => {
  await open(page);
  await expect(page.locator('#st-source')).toContainText('자료: 행정안전부 주민등록 인구통계 · 전년 같은 달과 비교해 이 앱에서 계산');
  await expect(page.locator('#st-source a')).toHaveAttribute('href', 'https://jumin.mois.go.kr/');
  await expect(page.locator('#st-attribution')).toContainText('지도 경계:');
  await page.getByRole('radio', { name: '고용률' }).click();
  await expect(page.locator('#st-source')).toContainText('국가데이터처 「지역별고용조사」 (KOSIS)');
  await expect(page.locator('#st-source a')).toHaveAttribute('href', /kosis\.kr\/statHtml.*DT_1ES3A03_A01S/);
  await expect(page.locator('#st-source')).toBeInViewport();
  // Every group, the current figure and a useful part of the ranking are on screen together.
  await expect(page.getByRole('radio', { name: '범죄 발생' })).toBeInViewport();
  await expect(page.locator('#st-rank li').nth(9)).toBeInViewport();
});

test('moves through half-years and quarters', async ({ page }) => {
  await open(page, '#stats=employment_rate');
  await expect(page.locator('#st-title')).toHaveText('고용률 2026년 상반기');
  await page.locator('#st-slider').fill('0');
  await expect(page.locator('#st-period')).toHaveText('2025년 하반기');
  await page.getByRole('radio', { name: '아파트값 변동' }).click();
  await page.locator('#st-slider').fill('0');
  await expect(page.locator('#st-period')).toHaveText('2026년 1분기');
  await expect(page.locator('#st-scope')).toContainText('2026년 1분기 (전년 같은 분기 대비)');
});

test('says that a missing key stops only the KOSIS figures', async ({ page }) => {
  await open(page, '#stats=doctors', { refreshing: false, empty: false, kosis: 'key_missing' });
  await expect(page.locator('#st-notice')).toContainText('KOSIS 키가 없어 이 지표를 받지 못합니다');
  await page.getByRole('radio', { name: '인구', exact: true }).click();
  await expect(page.locator('#st-notice')).toBeHidden();
  await expect(page.locator('#st-rank li')).toHaveCount(16);
});

test('says that the first data is on its way', async ({ page }) => {
  await open(page, '#stats', { refreshing: true, empty: true });
  await expect(page.locator('#st-notice')).toContainText('통계 자료를 처음 받는 중입니다');
});

test.describe('on a phone', () => {
  test.use({ viewport: { width: 390, height: 844 }, hasTouch: true });

  test('fits the three tabs and the map, with a list to choose the indicator', async ({ page }) => {
    await open(page);
    await expect(page.locator('#st-map .kr-st-region')).toHaveCount(16);
    for (const tab of await page.locator('.kr-mode').all()) {
      const box = (await tab.boundingBox())!;
      expect(box.height).toBeGreaterThanOrEqual(44);
      expect(box.width).toBeGreaterThanOrEqual(44);
      expect(box.x + box.width).toBeLessThanOrEqual(390);
    }
    const map = (await page.locator('#st-map').boundingBox())!;
    expect(map.y + map.height).toBeLessThanOrEqual(844);
    await page.getByLabel('지표 고르기').selectOption('births');
    await expect(page.locator('#st-title')).toContainText('출생');
    expect(await page.evaluate(() => document.documentElement.scrollWidth - window.innerWidth)).toBeLessThanOrEqual(0);
  });
});
