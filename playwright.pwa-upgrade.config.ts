import { defineConfig } from '@playwright/test';

export default defineConfig({
  testDir: './tests',
  fullyParallel: false,
  workers: 1,
  retries: 0,
  reporter: 'list',
  use: { baseURL: 'http://127.0.0.1:3001' },
  projects: [
    { name: 'setup', testMatch: /global\.setup\.ts/ },
    { name: 'pwa-upgrade', dependencies: ['setup'], testMatch: /pwa-version-upgrade\.spec\.ts/ },
  ],
});
