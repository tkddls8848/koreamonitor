import { expect, test, type Page } from '@playwright/test';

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
  for (let step = 0; step < 3; step += 1) await page.keyboard.press('ArrowRight');
  await expect(page.locator('#tour-name')).toHaveText('포항 죽도시장 골목 어귀');
  await expect(page.locator('#tour-notice')).toContainText('이 영상은 지금 꺼져 있습니다');
  await expect(page.locator('#tour-state')).toHaveText('꺼져 있음');
  expect(state.streamRequests).toEqual(['utic-L370118']);
  await expect(page.locator('#tour-frame iframe, #tour-frame video')).toHaveCount(0);
  await page.locator('#tour-notice').getByRole('button', { name: '다시 시도' }).click();
  await expect.poll(() => state.streamRequests.length).toBe(2);
  await page.locator('#tour-prev').click();
  await expect(page.locator('#tour-name')).toHaveText('노원 우이천');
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
  for (const button of await page.locator('.kr-mode, .kr-tour-btn:visible, .kr-tour-group, .kr-tour-place').all()) {
    expect((await button.boundingBox())!.height).toBeGreaterThanOrEqual(44);
  }
});
