import { defineConfig, devices } from '@playwright/test';

// The browser specs are the KoreaMonitor screen (e2e/korea-screen.spec.ts and korea-tour.spec.ts) with every call mocked. The live
// checks, a real camera playing and the agencies answering, are done by hand against `npm run start:personal`.
export default defineConfig({
  testDir: './e2e',
  forbidOnly: Boolean(process.env.CI),
  preserveOutput: 'always',
  // Locally one worker keeps the order and the machine load predictable; CI overlaps the settle windows.
  workers: process.env.CI ? 2 : 1,
  fullyParallel: true,
  timeout: 90000,
  expect: {
    timeout: 30000,
  },
  // One retry in CI. The crash reporter below counts browser process exits per run, so a crash the retry
  // absorbs is still reported, whatever the outcome.
  retries: process.env.CI ? 1 : 0,
  reporter: [
    ['list'],
    ['./e2e/browser-crash-reporter.ts'],
  ],
  use: {
    baseURL: 'http://127.0.0.1:4173',
    viewport: { width: 1280, height: 720 },
    colorScheme: 'light',
    locale: 'ko-KR',
    timezoneId: 'Asia/Seoul',
    trace: 'retain-on-failure',
    screenshot: 'only-on-failure',
    video: 'on-first-retry',
  },
  projects: [
    {
      name: 'chromium',
      use: {
        ...devices['Desktop Chrome'],
        launchOptions: {
          // Playwright passes --disable-breakpad by default and it must stay: the headless shell that CI runs
          // has no crashpad handler, and the browser would abort at launch instead of leaving a minidump.
          args: ['--use-angle=swiftshader', '--use-gl=swiftshader'],
        },
      },
    },
  ],
  webServer: {
    command: 'npm run dev -- --host 127.0.0.1 --port 4173',
    env: { VITE_E2E: '1' },
    url: 'http://127.0.0.1:4173/korea.html',
    reuseExistingServer: false,
    timeout: 120000,
  },
});
