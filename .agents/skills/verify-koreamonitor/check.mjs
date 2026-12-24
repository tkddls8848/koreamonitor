import { createRequire } from 'node:module';
const require = createRequire(process.cwd() + '/package.json');
const { chromium } = require('@playwright/test');
const base = process.env.BASE || 'http://127.0.0.1:3300/';
const out = process.env.OUT || '.claude/verify-evidence/korea-cleanup/';
const tag = process.env.TAG || 'a';
const b = await chromium.launch({ channel: 'chrome', headless: true });
const errs = [];
const failed = [];
async function run(name, viewport, mobile) {
  const ctx = await b.newContext({ viewport, deviceScaleFactor: mobile ? 2 : 1, isMobile: !!mobile, hasTouch: !!mobile, locale: 'ko-KR', timezoneId: 'Asia/Seoul' });
  const p = await ctx.newPage();
  p.on('pageerror', e => errs.push(name + ' ' + e.message.slice(0, 160)));
  p.on('requestfailed', r => { if (!/tiles\.openfreemap\.org|openfreemap/.test(r.url())) failed.push(name + ' ' + r.url().slice(0, 120) + ' ' + (r.failure()?.errorText || '')); });
  p.on('response', r => { if (r.status() >= 400) failed.push(name + ' ' + r.status() + ' ' + r.url().slice(0, 120)); });
  await p.goto(base, { waitUntil: 'domcontentloaded' });
  await p.waitForFunction(() => /분 전|시간 전|시작/.test(document.body.innerText), null, { timeout: 20000 });
  await p.waitForTimeout(3000);
  await p.screenshot({ path: `${out}${tag}-${name}-1-default.png` });
  // pick an incident that has coordinates: try each visible row until a camera tab shows
  const rows = p.locator('#list [role=option]');
  const n = await rows.count();
  let picked = null;
  for (let i = 0; i < Math.min(n, 12); i++) {
    const row = rows.nth(i);
    if (!(await row.isVisible())) continue;
    await row.scrollIntoViewIfNeeded();
    await row.click();
    await p.waitForTimeout(1500);
    if (await p.locator('#cctv-tabs .kr-cam-tab').count()) { picked = i; break; }
    if (mobile) await p.locator('#back-btn').click(); else await p.locator('#close-btn').click();
    await p.waitForTimeout(300);
  }
  let v = null;
  for (let i = 0; i < 16; i++) { await p.waitForTimeout(1000); v = await p.evaluate(() => { const x = document.querySelector('video'); return x && { t: +x.currentTime.toFixed(1), w: x.videoWidth, h: x.videoHeight, paused: x.paused }; }); if (v && v.w > 0 && v.t > 1) break; }
  await p.waitForTimeout(1500);
  const geo = await p.evaluate(() => {
    const r = (s) => { const e = document.querySelector(s); if (!e) return null; const b = e.getBoundingClientRect(); return { top: Math.round(b.top), bottom: Math.round(b.bottom), h: Math.round(b.height), w: Math.round(b.width) }; };
    const sel = document.querySelector('#list [aria-selected=true]');
    const sc = document.querySelector('#list-scroll');
    let rowOk = null;
    if (sel && sc && sc.offsetParent) { const a = sel.getBoundingClientRect(), c = sc.getBoundingClientRect(); rowOk = { top: Math.round(a.top - c.top), bottomGap: Math.round(c.bottom - a.bottom), visible: a.top >= c.top - 0.5 && a.bottom <= c.bottom + 0.5 }; }
    return { vh: innerHeight, scrollerScrollTop: document.querySelector('#detail-scroll')?.scrollTop, title: r('.kr-detail-title'), text: r('.kr-text'), tabs: r('#cctv-tabs'), frame: r('#frame'), meta: r('.kr-meta'), detailScroll: r('#detail-scroll'), row: rowOk, listRows: [...document.querySelectorAll('#list [role=option]')].filter(e => { const a = e.getBoundingClientRect(), c = sc?.getBoundingClientRect(); return c && a.top >= c.top && a.bottom <= c.bottom; }).length };
  });
  geo.videoFullyVisible = !!geo.frame && geo.frame.bottom <= geo.vh && geo.frame.bottom <= (geo.detailScroll?.bottom ?? 1e9) + 0.5;
  console.log(name, 'picked', picked, 'video', JSON.stringify(v), JSON.stringify(geo));
  await p.screenshot({ path: `${out}${tag}-${name}-2-selected.png` });
  if (process.env.DARK) {
    await p.locator('#theme-btn').click(); await p.waitForTimeout(600);
    await p.screenshot({ path: `${out}${tag}-${name}-3-dark.png` });
  }
  console.log(name, 'hscroll', await p.evaluate(() => document.documentElement.scrollWidth > innerWidth));
  await ctx.close();
}
await run('desktop', { width: 1440, height: 900 });
await run('phone', { width: 390, height: 844 }, true);
console.log('page errors', errs.length, errs.slice(0, 5));
console.log('failed requests', failed.length, failed.slice(0, 8));
await b.close();
