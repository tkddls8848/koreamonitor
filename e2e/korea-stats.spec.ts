import { expect, test, type Page } from '@playwright/test';

import type { GetRegionStatsResponse, ListRegionIndicatorsResponse, RegionStatPoint } from '../src/generated/client/koreamonitor/infrastructure/v1/service_client';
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
    const part = (code: string, i: number): RegionStatPoint => {
      const count = { natural_change: -14_122, net_migration: code === '00' ? 0 : -6_927, population_change: -20_848 }[indicator.id];
      const point = invented(code, i);
      if (count === undefined || point.state !== 'value') return point;
      return { ...point, count: count - (3 - i), state: indicator.cityLevel && code.startsWith('4311') && code !== '43110' ? 'city' : 'value' };
    };
    const series = (code: string, name: string, level: string) => ({ code, name, level, parentCode: '', cityCode: '', points: months.map((_, i) => part(code, i)) });
    const body: GetRegionStatsResponse = { indicator: indicator.id, periods: months, regions: REGION_ENTRIES.map((entry) => series(entry.code, entry.name, entry.level)), nation: series('00', '전국', 'nation'), status: status() };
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

const more = (page: Page) => page.locator('#st-more-btn');
const tab = (page: Page, name: string) => page.locator('#st-tabs').getByRole('button', { name, exact: true });

test('opens on the country with five indicators and 더 보기 closed, goes into a 시도 and back', async ({ page }) => {
  await open(page);
  await expect(page.locator('#st-tabs button')).toHaveText(['인구 증감', '고령화', '고용률', '아파트값', '의사 수', '더 보기']);
  await expect(tab(page, '인구 증감')).toHaveAttribute('aria-pressed', 'true');
  await expect(page.locator('#st-more')).toBeHidden();
  await expect(page.locator('#st-title')).toHaveText('인구 증감률 2026년 11월');
  await expect(page.locator('#st-map .kr-st-region')).toHaveCount(16);
  await expect(page.locator('#st-map .kr-st-label')).toHaveCount(16);
  await expect(region(page, '26')).toHaveAttribute('data-key', 'none');
  await expect(region(page, '41')).toHaveAttribute('data-key', 'mid');
  await expect(page.locator('#st-legend')).toContainText('자료 없음');
  await more(page).click();
  await expect(page.locator('#st-rank li')).toHaveCount(16);
  await page.locator('#st-rank button[data-code="43"]').click();
  await expect(page.locator('#st-more')).toBeHidden();
  await expect(page).toHaveURL(/#stats=population_change\/43$/);
  await expect(page.locator('#st-detail h2')).toHaveText('충청북도');
  await expect(page.locator('#st-scope')).toContainText('충청북도 시군구');
  await expect(page.locator('#st-map .kr-st-region')).toHaveCount(14);
  await page.goBack();
  await expect(page.locator('#st-map .kr-st-region')).toHaveCount(16);
  await expect(page.locator('#st-detail h2')).toHaveText('전국');
});

test('keeps 더 보기 off the region panel, closes it with Esc, its button and a choice, and names a hidden indicator', async ({ page }) => {
  await open(page);
  await more(page).click();
  await expect(page.getByLabel('지역 이름 검색')).toBeFocused();
  await expect(page.locator('#st-indicators button')).toHaveCount(16);
  const panel = (await page.locator('#st-more').boundingBox())!;
  const detail = (await page.locator('#st-detail').boundingBox())!;
  expect(panel.x + panel.width).toBeLessThanOrEqual(detail.x);
  // Every group and a useful part of the ranking are on screen together.
  await expect(page.locator('#st-indicators').getByRole('button', { name: '범죄 발생' })).toBeInViewport();
  await expect(page.locator('#st-rank li').nth(9)).toBeInViewport();
  await page.keyboard.press('Escape');
  await expect(page.locator('#st-more')).toBeHidden();
  await expect(more(page)).toBeFocused();
  await more(page).click();
  await more(page).click();
  await expect(page.locator('#st-more')).toBeHidden();
  await more(page).click();
  await page.locator('#st-indicators').getByRole('button', { name: '범죄 발생' }).click();
  await expect(page.locator('#st-more')).toBeHidden();
  await expect(more(page)).toHaveText('더 보기: 범죄 발생');
  await expect(page).toHaveURL(/#stats=crimes$/);
  await expect(page.locator('#st-tabs [aria-pressed="true"]')).toHaveCount(0);
  await expect(page.locator('.kr-st-why')).toHaveCount(0);
});

test('says why the population changed, for the months on screen', async ({ page }) => {
  await open(page, '#stats=population_change/47');
  const why = page.locator('.kr-st-why');
  await expect(page.locator('#st-value')).toContainText('1년 사이 20,848명 감소');
  await expect(why.locator('dl div')).toHaveText(['출생 − 사망−14,122', '이사−6,927']);
  await expect(why.locator('p')).toHaveText('그 밖 +201 (해외 이동, 등록 정리 등)');
  await page.locator('#st-slider').fill('0');
  await expect(why.locator('dl div')).toHaveText(['출생 − 사망−14,125', '이사−6,930']);
  await page.goto('/korea.html#stats=population_change', { waitUntil: 'domcontentloaded' });
  await expect(why).toContainText('나라 안 이사는 더하면 0');
  await page.goto('/korea.html#stats=population_change/43111', { waitUntil: 'domcontentloaded' });
  await expect(why.locator('p')).toHaveText('두 줄은 청주시 전체 값입니다.');
  await page.goto('/korea.html#stats=population_change/28155', { waitUntil: 'domcontentloaded' });
  await page.locator('#st-slider').fill('0');
  await expect(page.locator('#st-value')).toHaveText('1년 전과 비교할 수 없음');
  await expect(why).toHaveText('출생 − 사망과 이사도 1년 전과 비교할 수 없습니다.');
});

test('leaves out the move figure and the rest when KOSIS gave nothing', async ({ page }) => {
  await open(page, '#stats=population_change/47', { refreshing: false, empty: false, kosis: 'key_missing' });
  await expect(page.locator('.kr-st-why dl div')).toHaveText(['출생 − 사망−14,122', '이사이 달 값 없음']);
  await expect(page.locator('.kr-st-why p')).toHaveCount(0);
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

test('finds a region by name and tells what is there now in one line', async ({ page }) => {
  await open(page);
  await more(page).click();
  await page.getByLabel('지역 이름 검색').fill('청주 상당');
  await page.keyboard.press('Enter');
  await expect(page.locator('#st-more')).toBeHidden();
  await expect(page.locator('#st-detail h2')).toHaveText('충청북도 청주시 상당구');
  await expect(page.locator('.kr-st-here')).toContainText('사고·재난 1건');
  await expect(page.locator('.kr-st-here')).toContainText('충북 전체 특보 1건');
  await page.getByRole('button', { name: '사고·재난 1건' }).click();
  await expect(page.locator('.kr-main')).toBeVisible();
  await expect(page.locator('#stats')).toBeHidden();
  await expect(page.locator('.kr-row[aria-selected="true"]')).toHaveAttribute('data-id', 'here-1');
  await page.goBack();
  await expect(page.locator('#st-detail h2')).toHaveText('충청북도 청주시 상당구');
});

test('goes to a tour place of the region', async ({ page }) => {
  await open(page, '#stats=population/43111');
  await expect(more(page)).toHaveText('더 보기: 인구');
  await page.locator('.kr-st-here').getByRole('button', { name: /^풍경 \d+곳$/ }).click();
  await expect(page).toHaveURL(/#tour=seongan$/);
  await expect(page.locator('#tour')).toBeVisible();
  await expect(page.locator('#st-map svg')).toHaveCount(0);
});

test('plays the months with a legend that stays put, and stops when the tab is left', async ({ page }) => {
  await open(page);
  await expect(page.locator('#st-legend li').first()).toBeVisible();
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
  await more(page).click();
  await expect(page.locator('#st-rank')).toContainText('청주시 전체');
  await expect(page.locator('#st-rank li')).toHaveCount(11);
});

test('remembers the indicator and keeps the last one on the tab button', async ({ page }) => {
  await open(page);
  await tab(page, '고령화').click();
  await expect(page).toHaveURL(/#stats=age_65_plus$/);
  await page.goto('/korea.html#stats', { waitUntil: 'domcontentloaded' });
  await expect(page.locator('#st-title')).toContainText('65세 이상 비율');
});

test('names the source under the title, with its page and whether the app computed it', async ({ page }) => {
  await open(page);
  await expect(page.locator('#st-source')).toContainText('자료: 행정안전부 주민등록 인구통계 · 전년 같은 달과 비교해 이 앱에서 계산');
  await expect(page.locator('#st-source a')).toHaveAttribute('href', 'https://jumin.mois.go.kr/');
  await expect(page.locator('#st-attribution')).toContainText('지도 경계:');
  await tab(page, '고용률').click();
  await expect(page.locator('#st-source')).toContainText('국가데이터처 「지역별고용조사」 (KOSIS)');
  await expect(page.locator('#st-source a')).toHaveAttribute('href', /kosis\.kr\/statHtml.*DT_1ES3A03_A01S/);
  await expect(page.locator('#st-source')).toBeInViewport();
});

test('moves through half-years and quarters', async ({ page }) => {
  await open(page, '#stats=employment_rate');
  await expect(page.locator('#st-title')).toHaveText('고용률 2026년 상반기');
  await page.locator('#st-slider').fill('0');
  await expect(page.locator('#st-period')).toHaveText('2025년 하반기');
  await tab(page, '아파트값').click();
  await page.locator('#st-slider').fill('0');
  await expect(page.locator('#st-period')).toHaveText('2026년 1분기');
  await expect(page.locator('#st-scope')).toContainText('2026년 1분기 (전년 같은 분기 대비)');
});

test('says that a missing key stops only the KOSIS figures', async ({ page }) => {
  await open(page, '#stats=doctors', { refreshing: false, empty: false, kosis: 'key_missing' });
  await expect(page.locator('#st-notice')).toContainText('KOSIS 키가 없어 이 지표를 받지 못합니다');
  await more(page).click();
  await page.locator('#st-indicators').getByRole('button', { name: '인구', exact: true }).click();
  await expect(page.locator('#st-notice')).toBeHidden();
  await more(page).click();
  await expect(page.locator('#st-rank li')).toHaveCount(16);
});

test('says that the first data is on its way', async ({ page }) => {
  await open(page, '#stats', { refreshing: true, empty: true });
  await expect(page.locator('#st-notice')).toContainText('통계 자료를 처음 받는 중입니다');
});

test.describe('on a phone', () => {
  test.use({ viewport: { width: 390, height: 844 }, hasTouch: true });

  test('fits the three tabs and the map, with the other indicators under 더 보기', async ({ page }) => {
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
    await more(page).click();
    await page.locator('#st-indicators').getByRole('button', { name: '출생', exact: true }).click();
    await expect(page.locator('#st-title')).toContainText('출생');
    expect(await page.evaluate(() => document.documentElement.scrollWidth - window.innerWidth)).toBeLessThanOrEqual(0);
  });
});
