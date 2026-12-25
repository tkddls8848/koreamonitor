import { expect, test, type Page } from '@playwright/test';

import { placesIn } from '../src/korea/tour-model';
import { PLACES } from '../src/korea/tour-places';
import { createState, mockScreen, type MockState } from './korea-screen-fixtures';

// The 구경 screen with every call mocked. Real videos are checked by hand (see the verify-koreamonitor skill).

test.use({ colorScheme: 'light', locale: 'ko-KR', timezoneId: 'Asia/Seoul', viewport: { width: 1440, height: 900 } });

async function open(page: Page, hash = '#tour', state: MockState = createState()): Promise<MockState> {
  await mockScreen(page, state);
  await page.goto(`/korea.html${hash}`, { waitUntil: 'domcontentloaded' });
  return state;
}

/** The video, the place's name and previous/next are whole in the window without scrolling. */
async function expectAboveTheFold(page: Page): Promise<void> {
  const viewport = page.viewportSize()!;
  for (const selector of ['#tour-stage', '#tour-name', '#tour-prev', '#tour-next']) {
    const box = (await page.locator(selector).boundingBox())!;
    expect(box.y, selector).toBeGreaterThanOrEqual(0);
    expect(box.y + box.height, selector).toBeLessThanOrEqual(viewport.height);
    expect(box.x + box.width, selector).toBeLessThanOrEqual(viewport.width);
  }
  expect(await page.evaluate(() => document.documentElement.scrollWidth - window.innerWidth)).toBeLessThanOrEqual(0);
}

const here = (page: Page) => page.locator('.kr-tm-here');

/** How many places the marks on the map stand for: a counted mark stands for each place in it. */
async function markedPlaces(page: Page): Promise<number> {
  return page.locator('#tour-map .kr-tm').evaluateAll((marks) => marks.reduce((sum, mark) => sum + ((mark as HTMLElement).dataset.ids?.split(' ').length ?? 1), 0));
}

/** Presses the counted mark that holds the place until it stands alone. */
async function zoomToPlace(page: Page, id: string): Promise<void> {
  const own = page.locator(`#tour-map .kr-tm[data-id="${id}"]`);
  for (let step = 0; step < 8 && (await own.count()) === 0; step += 1) {
    const before = await page.locator('#tour-map').getAttribute('data-view');
    await page.locator(`#tour-map .kr-tm-cluster[data-ids~="${id}"]`).dispatchEvent('click');
    await expect(page.locator('#tour-map')).not.toHaveAttribute('data-view', before!);
  }
  await expect(own).toHaveCount(1);
}

test('marks every place on a map of the country, with the playing one lit', async ({ page }) => {
  await open(page);
  await expect(page.locator('#tour-hint')).toHaveText('표시된 곳을 누르면 지금 풍경이 나옵니다');
  await expect.poll(() => markedPlaces(page)).toBe(PLACES.length);
  await expect(here(page)).toHaveText('지금 보는 곳 · 노원 당현천');
  await expect(page.locator('#tour-map .kr-tm[aria-current="true"]')).toHaveCount(1);
  // Every mark is a target of its own.
  const boxes = await page.locator('#tour-map .kr-tm').evaluateAll((marks) => marks.map((mark) => mark.getBoundingClientRect()).map((box) => ({ x: box.x + box.width / 2, y: box.y + box.height / 2, w: box.width })));
  for (const [index, box] of boxes.entries()) {
    expect(box.w).toBeGreaterThanOrEqual(43.9);
    for (const other of boxes.slice(index + 1)) expect(Math.hypot(box.x - other.x, box.y - other.y)).toBeGreaterThanOrEqual(44);
  }
});

test('zooms into a counted mark, plays the place pressed, and returns to the whole country', async ({ page }) => {
  await open(page);
  await expect.poll(() => markedPlaces(page)).toBe(PLACES.length);
  const home = await page.locator('#tour-map').getAttribute('data-view');
  await zoomToPlace(page, 'seokchon');
  const mark = page.locator('#tour-map .kr-tm[data-id="seokchon"]');
  await expect(mark).toHaveAttribute('aria-label', /석촌호수, 관광지: 호수와 산책로/);
  await mark.focus();
  await page.keyboard.press('Enter');
  await expect(page.locator('#tour-name')).toHaveText('석촌호수');
  await expect(mark).toHaveAttribute('aria-current', 'true');
  await expect(here(page)).toHaveText('지금 보는 곳 · 석촌호수');
  await expect(page.locator('#tour-frame iframe')).toHaveCount(1);
  await page.getByRole('button', { name: '전국' }).click();
  await expect(page.locator('#tour-map')).toHaveAttribute('data-view', home!);
});

test('keeps the highlight with next, and brings a place outside the view into it', async ({ page }) => {
  await open(page, '#tour=seokchon');
  await expect.poll(() => markedPlaces(page)).toBe(PLACES.length);
  await zoomToPlace(page, 'seokchon');
  const view = await page.locator('#tour-map').getAttribute('data-view');
  await page.goto('/korea.html#tour=namwon');
  await expect(page.locator('#tour-name')).toHaveText('서귀포 남원 감귤밭');
  await expect(page.locator('#tour-map')).not.toHaveAttribute('data-view', view!);
  await expect(here(page)).toBeInViewport();
  await page.locator('#tour-next').click();
  await expect(here(page)).toHaveText(`지금 보는 곳 · ${PLACES[PLACES.findIndex((place) => place.id === 'namwon') + 1]!.name}`);
});

test('shows and hides the two groups with switches on the map', async ({ page }) => {
  await open(page);
  await page.locator('#tour-filters input[data-group="동네"]').click();
  await expect.poll(() => markedPlaces(page)).toBe(placesIn('관광지').length);
  await page.locator('#tour-filters input[data-group="관광지"]').click();
  await expect(page.locator('#tour-map .kr-tm')).toHaveCount(0);
  await expect(page.locator('#tour-hint')).toContainText('표시할 곳이 없습니다');
  await expect(page.locator('#tour-next')).toBeDisabled();
});

test('still marks the places, and takes a press, when the background map fails', async ({ page }) => {
  // The mock aborts every tile.
  await open(page);
  await expect(page.locator('#tour-map-note')).toContainText('배경 지도를 받지 못해');
  await zoomToPlace(page, 'gyeongbok');
  await page.locator('#tour-map .kr-tm[data-id="gyeongbok"]').click();
  await expect(page.locator('#tour-name')).toHaveText('경복궁과 북악산');
});

test('releases the tour map when the screen is left', async ({ page }) => {
  await open(page);
  await expect(page.locator('#tour-map canvas')).toHaveCount(1);
  for (let round = 0; round < 3; round += 1) {
    await page.getByRole('button', { name: '사고·재난' }).click();
    await expect(page.locator('#tour-map canvas')).toHaveCount(0);
    await page.getByRole('button', { name: '구경', exact: true }).click();
    await expect(page.locator('#tour-map canvas')).toHaveCount(1);
  }
});

test('switches between the two screens, and back returns to the incidents', async ({ page }) => {
  await open(page, '');
  await expect(page.locator('.kr-row').first()).toBeVisible();
  await page.getByRole('button', { name: '구경', exact: true }).click();
  await expect(page.locator('#tour-name')).toHaveText('노원 당현천');
  await expect(page).toHaveURL(/#tour=danghyeon$/);
  await expect(page.locator('.kr-main')).toBeHidden();
  await expect(page.locator('#tour-frame iframe')).toHaveCount(1);
  await page.goBack();
  await expect(page.locator('.kr-main')).toBeVisible();
  await expect(page.locator('#tour')).toBeHidden();
  // Leaving the screen removes its player.
  await expect(page.locator('#tour-frame iframe')).toHaveCount(0);
});

test('opens a place from the address without loading the incidents, and remembers it', async ({ page }) => {
  const state = await open(page, '#tour=seokchon');
  await expect(page.locator('#tour-name')).toHaveText('석촌호수');
  await expect(page.locator('#tour-weather')).toHaveText('2° 맑음');
  await expect(page.locator('#tour-sunrise')).toHaveText('07:44');
  await expect(page.locator('#tour-credit a').first()).toHaveAttribute('href', 'https://open-meteo.com/');
  expect(state.incidentRequests).toBe(0);
  await page.goto('/korea.html#tour', { waitUntil: 'domcontentloaded' });
  await expect(page.locator('#tour-name')).toHaveText('석촌호수');
  await page.getByRole('button', { name: '사고·재난' }).click();
  await expect(page.locator('.kr-row').first()).toBeVisible();
  await expect.poll(() => page.locator('#map canvas').evaluate((node) => (node as HTMLCanvasElement).clientWidth)).toBeGreaterThan(700);
});

test('moves with the arrows and buttons, and says a camera is off without skipping it', async ({ page }) => {
  const state = await open(page, '#tour=danghyeon');
  await expect(page.locator('#tour-frame iframe')).toHaveCount(1);
  await page.goto('/korea.html#tour=hangang');
  await page.keyboard.press('ArrowRight');
  await expect(page.locator('#tour-name')).toHaveText('여의도에서 본 한강');
  await expect(page.locator('#tour-notice')).toContainText('이 영상은 지금 꺼져 있습니다');
  await expect(page.locator('#tour-state')).toHaveText('꺼져 있음');
  expect(state.streamRequests).toEqual(['utic-L010003']);
  await expect(page.locator('#tour-frame iframe, #tour-frame video')).toHaveCount(0);
  await page.locator('#tour-notice').getByRole('button', { name: '다시 시도' }).click();
  await expect.poll(() => state.streamRequests.length).toBe(2);
  await page.locator('#tour-prev').click();
  await expect(page.locator('#tour-name')).toHaveText('한강 마포와 여의도');
});

test('shows the video even when the weather does not arrive', async ({ page }) => {
  const state = createState();
  state.weather = false;
  await open(page, '#tour', state);
  await expect(page.locator('#tour-weather')).toHaveText('받지 못했습니다');
  await expect(page.locator('#tour-frame iframe')).toHaveCount(1);
  await expect(page.locator('#tour-state')).not.toHaveText('실시간');
});

test('ends the incident video while the tour is shown', async ({ page }) => {
  const state = await open(page, '');
  await page.locator('.kr-row').first().click();
  await expect.poll(() => state.streamRequests.length).toBeGreaterThan(0);
  const before = state.streamRequests.length;
  await page.getByRole('button', { name: '구경', exact: true }).click();
  await expect(page.locator('#frame video')).toHaveCount(0);
  await expect(page.locator('#tour-frame iframe')).toHaveCount(1);
  expect(state.streamRequests.length).toBe(before);
});

test('keeps the video, the name and the buttons on one screen at both sizes', async ({ page }) => {
  await open(page);
  await expect(page.locator('#tour-weather')).toHaveText('2° 맑음');
  await expectAboveTheFold(page);
  await page.setViewportSize({ width: 390, height: 844 });
  await expectAboveTheFold(page);
  // A useful part of the map is on the first screen under the buttons.
  const map = (await page.locator('.kr-tour-map-pane').boundingBox())!;
  expect(844 - map.y).toBeGreaterThanOrEqual(280);
  expect(map.width).toBe(390);
  for (const button of await page.locator('.kr-mode, .kr-tour-btn:visible, #tour-filters .kr-switch, .kr-map-controls button:visible, #tour-map .kr-tm').all()) {
    expect((await button.boundingBox())!.height).toBeGreaterThanOrEqual(44);
  }
});
