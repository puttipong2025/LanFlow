import { defineConfig, devices } from '@playwright/test';
import * as fs from 'fs';
import * as path from 'path';

// Load .env.local so test code can access SUPABASE_SERVICE_ROLE_KEY etc.
const envPath = path.resolve(__dirname, '.env.local');
if (fs.existsSync(envPath)) {
  const envContent = fs.readFileSync(envPath, 'utf8');
  for (const line of envContent.split('\n')) {
    const trimmed = line.trim();
    if (!trimmed || trimmed.startsWith('#')) continue;
    const eqIdx = trimmed.indexOf('=');
    if (eqIdx < 0) continue;
    const key = trimmed.slice(0, eqIdx).trim();
    const val = trimmed.slice(eqIdx + 1).trim();
    if (!process.env[key]) process.env[key] = val;
  }
}

const isPwa = process.env.PW_PROJECT === 'pwa';
const pwaBuildCommand = process.env.PW_PWA_PREBUILT === '1'
  ? 'node scripts/check-service-worker.mjs'
  : 'node --env-file=.env.local node_modules/next/dist/bin/next build && node scripts/write-offline-assets.mjs';

export default defineConfig({
  testDir: './tests',
  fullyParallel: false,
  forbidOnly: !!process.env.CI,
  retries: process.env.CI ? 2 : 0,
  workers: 1,
  reporter: 'list',
  use: {
    baseURL: isPwa ? 'http://127.0.0.1:3001' : 'http://127.0.0.1:3000',
    trace: 'on-first-retry',
    screenshot: 'only-on-failure',
  },
  projects: isPwa ? [
    {
      name: 'setup',
      testMatch: /global\.setup\.ts/,
    },
    {
      // Production-mode tests: uses `npm start` with PWA/SW enabled
      // Run with: PW_PROJECT=pwa npx playwright test --project=chromium-pwa
      name: 'chromium-pwa',
      use: { ...devices['Desktop Chrome'] },
      dependencies: ['setup'],
      testMatch: [
        '**/lao-receipt-pwa.spec.ts',
        '**/income-expense-fresh-form-browser.spec.ts',
        '**/income-expense-scan-browser.spec.ts',
        '**/income-expense-numbering-browser.spec.ts',
        '**/rubber-device-numbering-browser.spec.ts',
        '**/business-cache-browser.spec.ts',
        '**/rubber-immediate-pdf-browser.spec.ts',
        '**/rubber-bills-pwa.spec.ts',
        '**/income-expense-pwa.spec.ts',
        '**/auth-cache-offline.spec.ts',
        '**/pwa-account-partition.spec.ts',
        '**/landscape-ui.spec.ts',
        '**/weighing-queue-ui.spec.ts',
        '**/pwa-connectivity-matrix.spec.ts',
      ],
    }
  ] : [
    {
      name: 'setup',
      testMatch: /global\.setup\.ts/,
    },
    {
      // Dev-mode tests: uses `npm run dev`, PWA/SW disabled
      name: 'chromium',
      use: { ...devices['Desktop Chrome'] },
      dependencies: ['setup'],
      testIgnore: [
        '**/lao-receipt-pwa.spec.ts',
        '**/bill-device-reset-database.spec.ts',
        '**/bill-device-reset-browser.spec.ts',
        '**/time-payroll-attendance-concurrency.spec.ts',
        '**/time-payroll-refresh-ui.spec.ts',
        '**/income-expense-fresh-form-browser.spec.ts',
        '**/income-expense-numbering-browser.spec.ts',
        '**/rubber-bills-pwa.spec.ts',
        '**/income-expense-pwa.spec.ts',
        '**/pwa-connectivity-matrix.spec.ts',
        '**/pwa-version-upgrade.spec.ts',
        '**/pwa-account-partition.spec.ts',
        '**/seed-*.spec.ts',
      ],
    }
  ],
  webServer: isPwa
    ? {
        command: `${pwaBuildCommand} && node --env-file=.env.local node_modules/next/dist/bin/next start -p 3001`,
        url: 'http://127.0.0.1:3001',
        reuseExistingServer: false,
        gracefulShutdown: { signal: 'SIGINT', timeout: 1000 },
        timeout: 180 * 1000,
      }
    : {
        command: 'node node_modules/next/dist/bin/next dev -p 3000',
        url: 'http://127.0.0.1:3000',
        reuseExistingServer: true,
        gracefulShutdown: { signal: 'SIGINT', timeout: 5000 },
        timeout: 120 * 1000,
      },
});
