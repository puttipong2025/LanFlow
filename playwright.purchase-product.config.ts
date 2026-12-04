import { defineConfig } from "@playwright/test";
process.env.LANFLOW_PURCHASE_TEST = "1";
export default defineConfig({
  testDir: "./tests", testMatch: ["**/currency-browser.spec.ts", "**/dried-cassava-browser.spec.ts", "**/dried-cassava-concurrency.spec.ts", "**/purchase-product-browser.spec.ts", "**/purchase-product-concurrency.spec.ts", "**/purchase-ui-browser.spec.ts", "**/product-dashboard-browser.spec.ts"], workers: 1,
  retries: 0, reporter: "list", timeout: 90_000,
  use: { browserName: "chromium", baseURL: "http://127.0.0.1:3007", serviceWorkers: "allow", trace: "retain-on-failure" },
});
