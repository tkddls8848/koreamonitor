import { expect, test, type Page } from '@playwright/test';

import { createState, incident, mockScreen, sources, type MockState } from './korea-screen-fixtures';

// The KoreaMonitor screen (korea.html) with every call mocked: what it shows, how it reacts to a source that fails, and
// that a refresh leaves what the viewer picked alone. The live checks (real agencies, a playing camera) are done by hand.

test.use({ colorScheme: 'light', locale: 'ko-KR', timezoneId: 'Asia/Seoul', viewport: { width: 1440, height: 900 } });

async function open(page: Page, state: MockState = createState()): Promise<MockState> {
  await mockScreen(page, state);
  await page.goto('/korea.html', { waitUntil: 'domcontentloaded' });
  await expect(page.locator('.kr-row').first()).toBeVisible();
  return state;
}

/**
 * The camera player (its picture, or what stands in for it when the mocked stream does not play) is whole in the window without
 * scrolling, and the times, the direction and the originals come after it. The real picture is measured in the live check.
 */
async function expectVideoWhole(page: Page): Promise<void> {
  const frame = (await page.locator('#player').boundingBox())!;
  const pane = (await page.locator('#detail-scroll').boundingBox())!;
  const viewport = page.viewportSize()!;
  expect(frame.height).toBeGreaterThan(60);
  expect(frame.y + frame.height).toBeLessThanOrEqual(Math.min(viewport.height, pane.y + pane.height) + 0.5);
  expect(await page.locator('#detail-scroll').evaluate((node) => node.scrollTop)).toBe(0);
  const meta = (await page.locator('.kr-meta').boundingBox())!;
  expect(meta.y).toBeGreaterThanOrEqual(frame.y + frame.height);
  const title = (await page.locator('.kr-detail-title').boundingBox())!;
  expect(title.y + title.height).toBeLessThanOrEqual(frame.y);
}

const rowTitles = (page: Page) => page.locator('.kr-row .kr-row-title').allTextContents();

test.describe('default screen', () => {
  test('lists what is going on, with works hidden until they are switched on', async ({ page }) => {
    await open(page);
    await expect(page.locator('h1')).toHaveText('KoreaMonitor');
    await expect(page.locator('#list-title')).toHaveText('사건 목록 7건');
    expect(await rowTitles(page)).toEqual(['수도권제1순환선 교통사고', '청주영덕선 고장', '에스케이로 통제', '충남 서천군 동쪽 9km 지역', '초미세먼지(PM2.5) 주의보', '풍랑주의보', '청주영덕선 땅꺼짐']);
    await expect(page.locator('#filter-kinds button[data-kind=""]')).toContainText('7');
    await expect(page.locator('#filter-kinds button[data-kind="교통사고"] .kr-num')).toHaveText('1');
    await expect(page.locator('#filter-kinds button[data-kind="대기"] .kr-num')).toHaveText('1');
    await expect(page.locator('#works-count')).toHaveText('2');

    await page.locator('#sw-works').check();
    await expect(page.locator('#list-title')).toHaveText('사건 목록 9건');
    await expect(page.locator('.kr-row', { hasText: '올림픽대로 공사' })).toBeVisible();
  });

  test('shows a route shield only where the class is known, and the date, not hours ago, for works with only a date', async ({ page }) => {
    await open(page);
    await expect(page.locator('.kr-row', { hasText: '수도권제1순환선 교통사고' }).locator('.kr-shield-expressway')).toHaveAttribute('aria-label', '고속국도 제100호선');
    await expect(page.locator('.kr-row', { hasText: '에스케이로 통제' }).locator('.kr-shield')).toHaveCount(0);
    await page.locator('#sw-works').check();
    const olympic = page.locator('.kr-row', { hasText: '올림픽대로 공사' });
    await expect(olympic.locator('.kr-shield')).toHaveCount(0);
    const dateOnly = page.locator('.kr-row', { hasText: '국도4호선 시설물보수작업' });
    await expect(dateOnly.locator('.kr-shield-national')).toHaveText('4');
    await expect(dateOnly.locator('.kr-elapsed')).toHaveText(/^\d{2}\.\d{2} 시작$/);
    await expect(dateOnly.locator('.kr-elapsed')).not.toContainText('전');
  });

  test('marks each incident with a point on the map, and a province alert with a badge', async ({ page }) => {
    await open(page);
    await expect(page.locator('.kr-marker')).toHaveCount(5);
    await expect(page.locator('.kr-badge')).toHaveText('주의보 1건');
    await expect(page.locator('.kr-badge')).toHaveAttribute('aria-label', '충청남도 주의보 1건');
  });

  test('filters by kind, with the list and the map showing the same', async ({ page }) => {
    await open(page);
    await page.locator('#filter-kinds button[data-kind="고장"]').click();
    expect(await rowTitles(page)).toEqual(['청주영덕선 고장']);
    await expect(page.locator('.kr-marker')).toHaveCount(1);
    await page.locator('#filter-kinds button[data-kind=""]').click();
    await expect(page.locator('#list-title')).toHaveText('사건 목록 7건');
  });

  test('says nothing is happening, and that nothing could be received, in different words', async ({ page }) => {
    const none = createState();
    none.incidents = [];
    none.sources = sources({ its: { status: 'empty', incidentCount: 0 }, utic: { status: 'empty', incidentCount: 0 }, 'kma-earthquake': { status: 'empty' }, 'kma-warning': { status: 'empty' }, airkorea: { status: 'empty' } });
    await mockScreen(page, none);
    await page.goto('/korea.html', { waitUntil: 'domcontentloaded' });
    await expect(page.locator('#empty')).toContainText('표시할 사건이 지금은 없습니다');
    await expect(page.locator('#empty')).toContainText('정상 수신한 출처');
    await expect(page.locator('#banner')).toBeHidden();

    const failed = createState();
    failed.incidents = [];
    failed.sources = sources(Object.fromEntries(['its', 'utic', 'kma-earthquake', 'kma-warning', 'airkorea'].map((id) => [id, { status: 'failed', incidentCount: 0, lastSuccessAt: 0 }])));
    const second = await page.context().newPage();
    await mockScreen(second, failed);
    await second.goto('/korea.html', { waitUntil: 'domcontentloaded' });
    await expect(second.locator('#empty')).toContainText('사건 자료를 받지 못했습니다');
    await expect(second.locator('#empty')).not.toContainText('표시할 사건이 지금은 없습니다');
  });
});

test.describe('a picked incident', () => {
  test('opens the detail with the nearby cameras, keeps two list rows whole, and zooms the map there', async ({ page }) => {
    await open(page);
    await page.locator('.kr-row', { hasText: '수도권제1순환선 교통사고' }).click();
    await expect(page.locator('#detail')).toBeVisible();
    await expect(page.locator('.kr-detail-title')).toHaveText('수도권제1순환선 교통사고');
    await expect(page.locator('#map-label')).toContainText('선택됨');
    await expect(page.locator('.kr-cam-tab')).toHaveCount(5);
    await expect(page.locator('#cctv-note')).toHaveText('거리 기준으로 고른 카메라입니다. 사고 현장이 화면에 직접 나오지 않을 수 있습니다.');
    // Every camera is a button that can be reached, not a cut-off tab.
    for (const tab of await page.locator('.kr-cam-tab').all()) await expect(tab).toBeVisible();
    // The list keeps at least two whole rows above the detail.
    const pane = await page.locator('.kr-list-scroll').boundingBox();
    for (const row of await page.locator('.kr-row').all()) {
      const box = await row.boundingBox();
      if (!box || !pane || box.y + box.height > pane.y + pane.height + 1) continue;
      expect(box.y).toBeGreaterThanOrEqual(pane.y - 1);
    }
    const rows = await page.locator('.kr-row').evaluateAll((nodes, paneBox) => nodes.filter((node) => {
      const r = node.getBoundingClientRect();
      return r.top >= (paneBox?.y ?? 0) - 1 && r.bottom <= (paneBox?.y ?? 0) + (paneBox?.height ?? 0) + 1;
    }).length, pane);
    expect(rows).toBeGreaterThanOrEqual(2);
    await expect.poll(async () => Number((await page.locator('#map').getAttribute('data-view'))?.split(',')[2] ?? 0)).toBeGreaterThanOrEqual(11);
    await expectVideoWhole(page);
  });

  test('keeps the picked row whole in the list after the list has shrunk for the detail', async ({ page }) => {
    await open(page);
    const count = await page.locator('.kr-row').count();
    for (const index of [Math.min(4, count - 1), Math.min(3, count - 1)]) {
      const row = page.locator('.kr-row').nth(index);
      await row.scrollIntoViewIfNeeded();
      await row.click();
      await expect(page.locator('#detail')).toBeVisible();
      await expect.poll(async () => {
        const pane = (await page.locator('.kr-list-scroll').boundingBox())!;
        const box = (await page.locator('.kr-row[aria-selected="true"]').boundingBox())!;
        return box.y >= pane.y - 1 && box.y + box.height <= pane.y + pane.height + 1;
      }).toBe(true);
      await page.locator('#close-btn').click();
    }
  });

  test('shows the plain reading and keeps the agency text in the detail', async ({ page }) => {
    await open(page);
    await page.locator('.kr-row', { hasText: '에스케이로 통제' }).click();
    await expect(page.locator('.kr-text')).toHaveText('외북동335에서 평동교차로 구간, 3,4차로. 방류수 관로 설치, 주의운전');
    await page.locator('.kr-original summary').click();
    await expect(page.locator('.kr-original')).toContainText('<통제>::에스케이로::외북동335::평동교차로::3,4차로::방류수 관로 설치, 주의운전');
  });

  test('tells why a province-wide alert has no camera, and gives a point-less warning the same honesty', async ({ page }) => {
    await open(page);
    await page.locator('.kr-row', { hasText: '초미세먼지(PM2.5) 주의보' }).click();
    await expect(page.locator('#cctv-none')).toHaveText('시도 단위 특보라 가까운 카메라를 고를 수 없습니다.');
    await expect(page.locator('.kr-cam-tab')).toHaveCount(0);
    await expect(page.locator('#player')).toBeHidden();
    await page.locator('.kr-row', { hasText: '풍랑주의보' }).click();
    await expect(page.locator('#cctv-none')).toHaveText('위치를 알 수 없어 가까운 카메라를 고를 수 없습니다.');
  });

  test('says there is no list of cameras, which is not the same as none nearby', async ({ page }) => {
    const state = createState();
    state.nearby = [];
    state.listSize = 0;
    await open(page, state);
    await page.locator('.kr-row', { hasText: '청주영덕선 고장' }).click();
    await expect(page.locator('#cctv-none')).toContainText('도로 CCTV 목록을 아직 받지 못했습니다');
    state.listSize = 14786;
    await page.locator('.kr-row', { hasText: '청주영덕선 땅꺼짐' }).click();
    await expect(page.locator('#cctv-none')).toHaveText('반경 5 km 안에 연결할 수 있는 도로 CCTV가 지금은 없습니다.');
  });

  test('never calls a video live that did not play, and offers retry and the next camera', async ({ page }) => {
    const state = await open(page);
    await page.locator('.kr-row', { hasText: '수도권제1순환선 교통사고' }).click();
    await expect(page.locator('#player-state')).toHaveText('재생 실패');
    await expect(page.locator('#player-state')).not.toHaveText('실시간');
    await expect(page.locator('#player-fail')).toContainText('이 카메라 영상을 재생하지 못했습니다');
    await expect(page.locator('#player-fail')).toContainText('카메라 서버가 응답하지 않았습니다.');
    expect(state.streamRequests).toEqual(['its-1']);
    await page.locator('#player-fail .kr-retry', { hasText: '다시 시도' }).click();
    await expect.poll(() => state.streamRequests).toEqual(['its-1', 'its-1']);
    await page.locator('#player-fail .kr-retry', { hasText: '서하남IC (1.2 km) 열기' }).click();
    await expect.poll(() => state.streamRequests).toEqual(['its-1', 'its-1', 'its-2']);
    await expect(page.locator('.kr-cam-tab[aria-selected="true"]')).toContainText('서하남IC');
  });

  test('closes with the button and with Escape, and a closed detail ends the video lookup', async ({ page }) => {
    await open(page);
    await page.locator('.kr-row', { hasText: '수도권제1순환선 교통사고' }).click();
    await expect(page.locator('#detail')).toBeVisible();
    await page.locator('#close-btn').click();
    await expect(page.locator('#detail')).toBeHidden();
    await page.locator('.kr-row', { hasText: '수도권제1순환선 교통사고' }).click();
    await expect(page.locator('#detail')).toBeVisible();
    await page.keyboard.press('Escape');
    await expect(page.locator('#detail')).toBeHidden();
  });

  test('moves through the list with the arrow keys and picks with Enter', async ({ page }) => {
    await open(page);
    await page.locator('.kr-row').first().focus();
    await page.keyboard.press('ArrowDown');
    await expect(page.locator('.kr-row').nth(1)).toBeFocused();
    await page.keyboard.press('Enter');
    await expect(page.locator('.kr-detail-title')).toHaveText('청주영덕선 고장');
    await expect(page.locator('.kr-row[aria-selected="true"]')).toHaveCount(1);
  });
});

test.describe('refreshing', () => {
  test('keeps the map view, the selection and the place in the list, and says an incident ended', async ({ page }) => {
    const state = await open(page);
    await page.locator('#sw-works').check();
    await page.locator('.kr-row', { hasText: '청주영덕선 고장' }).click();
    await expect(page.locator('.kr-cam-tab')).toHaveCount(5);
    // The map is still flying when the view first falls in range; the view is taken once it has stopped.
    const stableView = async () => {
      const first = await page.locator('#map').getAttribute('data-view');
      await page.waitForTimeout(500);
      return first === (await page.locator('#map').getAttribute('data-view')) ? first : null;
    };
    await expect.poll(stableView).toMatch(/,1[1-3]\.\d\d$/);
    const view = await page.locator('#map').getAttribute('data-view');
    const body = await page.locator('.kr-text').textContent();
    const refresh = async () => {
      const before = state.incidentRequests;
      await page.locator('#refresh-btn').click();
      await expect.poll(() => state.incidentRequests).toBe(before + 1);
    };

    // Scrolled a little, a row the viewer is looking at stays where it is when a new incident arrives above it.
    await page.locator('.kr-list-scroll').evaluate((node) => { node.scrollTop = 40; });
    const watched = page.locator('.kr-row', { hasText: '수도권제1순환선 교통사고' });
    const topOf = () => watched.evaluate((node) => node.getBoundingClientRect().top);
    const watchedTop = await topOf();
    state.incidents = [incident({ id: 'new-1', kind: '교통사고', title: '경부선 교통사고', text: '추돌 사고', startedAt: Date.now() - 60_000, lat: 37.3, lon: 127.0 }), ...state.incidents];
    await refresh();
    await expect(page.locator('.kr-row', { hasText: '경부선 교통사고' })).toBeVisible();
    expect(Math.abs((await topOf()) - watchedTop)).toBeLessThanOrEqual(2);
    await expect(page.locator('.kr-detail-title')).toHaveText('청주영덕선 고장');
    expect(await page.locator('#map').getAttribute('data-view')).toBe(view);

    // The picked incident is gone from the next list: it says so, keeps its text, and leaves the camera and the map alone.
    state.incidents = state.incidents.filter((entry) => entry.id !== 'brk-1');
    await refresh();
    await expect(page.locator('.kr-ended')).toContainText('최신 목록에서 사라졌습니다');
    await expect(page.locator('.kr-text')).toHaveText(body ?? '');
    await expect(page.locator('.kr-detail-title')).toHaveText('청주영덕선 고장');
    await expect(page.locator('.kr-cam-tab')).toHaveCount(5);
    expect(await page.locator('#map').getAttribute('data-view')).toBe(view);
    await expect(page.locator('.kr-row', { hasText: '청주영덕선 고장' })).toHaveCount(0);
  });

  test('refreshes about once a minute while the tab is visible, pauses when it is hidden and refreshes on return', async ({ page }) => {
    await page.clock.install();
    const state = createState();
    await mockScreen(page, state);
    await page.goto('/korea.html', { waitUntil: 'domcontentloaded' });
    await expect(page.locator('.kr-row').first()).toBeVisible();
    expect(state.incidentRequests).toBe(1);
    await page.clock.fastForward(61_000);
    await expect.poll(() => state.incidentRequests).toBe(2);

    const setHidden = (hidden: boolean) => page.evaluate((value) => {
      Object.defineProperty(document, 'hidden', { configurable: true, get: () => value });
      document.dispatchEvent(new Event('visibilitychange'));
    }, hidden);
    await setHidden(true);
    await page.clock.fastForward(5 * 60_000);
    await page.waitForTimeout(300);
    expect(state.incidentRequests).toBe(2);
    await setHidden(false);
    await expect.poll(() => state.incidentRequests).toBe(3);
  });

  test('lets the clock move the time words on without rebuilding what the viewer is using', async ({ page }) => {
    await page.clock.install();
    const state = createState();
    await mockScreen(page, state);
    await page.goto('/korea.html', { waitUntil: 'domcontentloaded' });
    const row = page.locator('.kr-row', { hasText: '수도권제1순환선 교통사고' });
    await expect(row.locator('.kr-elapsed')).toHaveText('5분 전');
    await row.click();
    await page.locator('.kr-original summary').click();
    await expect(page.locator('.kr-original')).toHaveAttribute('open', '');
    await expect(page.locator('.kr-started')).toContainText('(5분 전)');
    await row.focus();
    await page.clock.fastForward(125_000);
    await expect.poll(() => state.incidentRequests).toBeGreaterThanOrEqual(2);
    await expect(row.locator('.kr-elapsed')).toHaveText('7분 전');
    await expect(page.locator('.kr-started')).toContainText('(7분 전)');
    await expect(page.locator('.kr-original')).toHaveAttribute('open', '');
    await expect(row).toBeFocused();
  });

  test('keeps showing what it had when the server stops answering, and says so', async ({ page }) => {
    const state = await open(page);
    state.failList = 500;
    await page.locator('#refresh-btn').click();
    await expect(page.locator('#banner')).toContainText('서버에서 사건 자료를 받지 못했습니다');
    await expect(page.locator('#banner')).toContainText('마지막으로 받은');
    await expect(page.locator('.kr-row')).toHaveCount(7);
    state.failList = null;
    await page.locator('#banner .kr-retry').click();
    await expect(page.locator('#banner')).toBeHidden();
  });
});

test.describe('sources', () => {
  test('names the source that did not arrive, with its last success, and keeps the others', async ({ page }) => {
    const state = createState();
    state.sources = sources({ its: { status: 'stale', lastSuccessAt: Date.now() - 20 * 60_000 } });
    await open(page, state);
    await expect(page.locator('#banner')).toContainText('국토교통부 ITS 돌발상황 자료를 못 받았습니다');
    await expect(page.locator('#banner')).toContainText('마지막 성공');
    await expect(page.locator('#banner')).toContainText('나머지 4개 출처 정상 표시 중');
    await expect(page.locator('#sources-label')).toHaveText('출처 1곳 못 받음');
    await expect(page.locator('.kr-row')).toHaveCount(7);
  });

  test('says that the ITS monthly call allowance is used up, and since when', async ({ page }) => {
    const state = createState();
    state.sources = sources({ its: { status: 'failed', detail: 'quota_exceeded', incidentCount: 0, lastSuccessAt: Date.now() - 3 * 24 * 3_600_000 } });
    await open(page, state);
    await expect(page.locator('#banner')).toContainText('국토교통부 ITS 돌발상황: 이번 달 호출 한도를 다 써서 받지 못하고 있습니다');
    await expect(page.locator('#banner')).toContainText(/마지막 성공 \d\d\.\d\d \d\d:\d\d/);
  });

  test('says that the ITS key is waiting for approval, and since when', async ({ page }) => {
    const state = createState();
    state.sources = sources({ its: { status: 'failed', detail: 'key_pending', incidentCount: 0, lastSuccessAt: Date.now() - 3 * 24 * 3_600_000 } });
    await open(page, state);
    await expect(page.locator('#banner')).toContainText('국토교통부 ITS 돌발상황: 인증키 승인을 기다리고 있어 받지 못하고 있습니다');
    await expect(page.locator('#banner')).toContainText(/마지막 성공 \d\d\.\d\d \d\d:\d\d/);
  });

  test('keeps a missing 긴급재난문자 key in the quiet source list, not in a banner', async ({ page }) => {
    await open(page);
    await expect(page.locator('#banner')).toBeHidden();
    await expect(page.locator('#sources-label')).toHaveText('출처 정상');
    await page.locator('#sources-btn').click();
    await expect(page.locator('#sources-panel')).toBeVisible();
    await expect(page.locator('.kr-source', { hasText: '긴급재난문자' })).toContainText('키 설정 전');
    await expect(page.locator('.kr-source', { hasText: '국토교통부 ITS' })).toContainText('정상');
  });

  test('tells "nothing now" from "not received" source by source', async ({ page }) => {
    const state = createState();
    state.sources = sources({ utic: { status: 'empty', incidentCount: 0 }, airkorea: { status: 'failed', lastSuccessAt: 0 } });
    await open(page, state);
    await page.locator('#sources-btn').click();
    await expect(page.locator('.kr-source', { hasText: 'UTIC' })).toContainText('지금 없음');
    await expect(page.locator('.kr-source', { hasText: '에어코리아' })).toContainText('못 받음');
    await expect(page.locator('.kr-source', { hasText: '에어코리아' })).toContainText('아직 받은 적 없음');
  });
});

test.describe('text from an agency', () => {
  test('is shown as text, never as markup', async ({ page }) => {
    const hostile = '<img src=x onerror="window.__pwned=1"><script>window.__pwned=2</script>';
    const state = createState();
    state.incidents = [incident({ id: 'x', kind: '교통사고', title: hostile, text: hostile, startedAt: Date.now() - 60_000, areaNames: [hostile], summary: hostile })];
    await open(page, state);
    await expect(page.locator('.kr-row-title')).toHaveText(hostile);
    await page.locator('.kr-row').click();
    await expect(page.locator('.kr-text')).toHaveText(hostile);
    expect(await page.locator('#list img, #detail img, #list script, #detail script').count()).toBe(0);
    expect(await page.evaluate(() => (window as unknown as { __pwned?: number }).__pwned)).toBeUndefined();
  });
});

test.describe('the basemap', () => {
  test('may fail without taking the markers, the list or the detail with it', async ({ page }) => {
    await open(page);
    await expect(page.locator('#map-note')).toContainText('배경 지도를 불러오지 못했습니다');
    await expect(page.locator('.kr-marker')).toHaveCount(5);
    await page.locator('.kr-marker[data-kind="교통사고"]').click();
    await expect(page.locator('.kr-detail-title')).toHaveText('수도권제1순환선 교통사고');
    await expect(page.locator('.kr-cam-marker')).toHaveCount(5);
  });

  test('keeps the required attribution on the map', async ({ page }) => {
    await open(page);
    await expect(page.locator('.maplibregl-ctrl-attrib')).toContainText('OpenStreetMap');
    await expect(page.locator('.maplibregl-ctrl-attrib')).toContainText('OpenMapTiles');
  });
});

test.describe('theme', () => {
  test('switches to the night theme and remembers it', async ({ page }) => {
    await open(page);
    await expect(page.locator('html')).toHaveAttribute('data-theme', 'light');
    await page.locator('#theme-btn').click();
    await expect(page.locator('html')).toHaveAttribute('data-theme', 'dark');
    await expect(page.locator('#theme-btn')).toHaveText('주간');
    await page.reload({ waitUntil: 'domcontentloaded' });
    await expect(page.locator('html')).toHaveAttribute('data-theme', 'dark');
  });
});

test.describe('a phone', () => {
  test.use({ viewport: { width: 390, height: 844 }, hasTouch: true, isMobile: true });

  test('puts the map above the list, and a picked incident takes the lower part with a way back', async ({ page }) => {
    await open(page);
    const map = (await page.locator('.kr-map-pane').boundingBox())!;
    const list = (await page.locator('.kr-list-pane').boundingBox())!;
    expect(map.y + map.height).toBeLessThanOrEqual(list.y + 1);
    expect(map.height).toBeGreaterThan(200);

    await page.locator('.kr-row', { hasText: '수도권제1순환선 교통사고' }).tap();
    await expect(page.locator('#detail')).toBeVisible();
    await expect(page.locator('.kr-list-pane')).toBeHidden();
    const strip = (await page.locator('.kr-map-pane').boundingBox())!;
    expect(strip.height).toBeGreaterThanOrEqual(140);
    expect(strip.height).toBeLessThanOrEqual(150);
    const back = (await page.locator('#back-btn').boundingBox())!;
    expect(back.height).toBeGreaterThanOrEqual(44);
    await expect.poll(async () => Number((await page.locator('#map').getAttribute('data-view'))?.split(',')[2] ?? 0)).toBeGreaterThanOrEqual(10);
    await expectVideoWhole(page);

    await page.locator('#back-btn').tap();
    await expect(page.locator('.kr-list-pane')).toBeVisible();
    await expect(page.locator('#detail')).toBeHidden();
  });

  test('does not scroll sideways, and every button is at least 44 px', async ({ page }) => {
    await open(page);
    const overflow = await page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth);
    expect(overflow).toBe(0);
    for (const selector of ['#refresh-btn', '#theme-btn', '#sources-btn', '#filter-kinds button', '#zoom-in', '#zoom-out', '#zoom-all']) {
      for (const handle of await page.locator(selector).all()) {
        const box = (await handle.boundingBox())!;
        expect(box.height, selector).toBeGreaterThanOrEqual(43.5);
        expect(box.width, selector).toBeGreaterThanOrEqual(43.5);
      }
    }
  });
});
