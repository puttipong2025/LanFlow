import { defineConfig } from "@playwright/test";

// Run after npm run verify/build: no database fixtures or authenticated writes.
export default defineConfig({
  testDir: "./tests",
  testMatch: "**/lao-receipt-pwa.spec.ts",
  workers: 1,
  retries: 0,
  forbidOnly: !!process.env.CI,
  reporter: "list",
  timeout: 120_000,
  use: { baseURL: "http://127.0.0.1:3008", browserName: "chromium" },
  webServer: { command: "node node_modules/next/dist/bin/next start -p 3008", url: "http://127.0.0.1:3008/offline.html", reuseExistingServer: false, timeout: 60_000 },
});
