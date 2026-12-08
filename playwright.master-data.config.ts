import { defineConfig } from "@playwright/test";

export default defineConfig({
  testDir: "./tests",
  testMatch: ["**/master-data-browser.spec.ts", "**/master-data-api-browser.spec.ts"],
  workers: 1,
  outputDir: "test-results/master-data-browser",
  use: { baseURL: "http://127.0.0.1:3023", screenshot: "only-on-failure" },
  webServer: { command: "node scripts/run-master-data-ui-harness.mjs", url: "http://127.0.0.1:3023", reuseExistingServer: false, timeout: 120000 },
});
