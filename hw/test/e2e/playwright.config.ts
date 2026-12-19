import { defineConfig, devices } from '@playwright/test';

/**
 * ชุดทดสอบ E2E ของ ReceiptRush (โจทย์ 8 · แทร็ก B · โหมดจำลอง)
 * - ทุก test ใช้สถานะร่วมของเซิร์ฟเวอร์ (reset · dispatcher · คิว) จึงรันทีละ test (workers: 1)
 * - วิดีโอ 960 × 540 ทุก test → scripts/to-gif.sh แปลงเป็น hw/evidence/gif/TC-*.gif
 */
const BASE_URL = process.env.BASE_URL ?? 'http://127.0.0.1:3430';
const VIEW = { width: 960, height: 540 };

export default defineConfig({
  testDir: './specs',
  fullyParallel: false,
  workers: 1,
  retries: 0,
  forbidOnly: !!process.env.CI,
  timeout: 180_000,
  expect: { timeout: 10_000 },
  outputDir: 'test-results',
  reporter: [
    ['list'],
    ['json', { outputFile: 'test-results/results.json' }],
  ],
  use: {
    baseURL: BASE_URL,
    viewport: VIEW,
    video: { mode: 'on', size: VIEW },
    trace: 'retain-on-failure',
    screenshot: 'only-on-failure',
    actionTimeout: 15_000,
    navigationTimeout: 30_000,
    acceptDownloads: true,
    locale: 'th-TH',
    timezoneId: 'Asia/Bangkok',
  },
  projects: [
    { name: 'chromium', use: { ...devices['Desktop Chrome'], viewport: VIEW } },
  ],
});
