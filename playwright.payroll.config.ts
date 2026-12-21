import { defineConfig } from "@playwright/test";

const baseURL = process.env.PAYROLL_VERIFY_APP_URL || "http://127.0.0.1:3000";
const target = new URL(baseURL);
if (target.protocol !== "http:" || !["127.0.0.1", "localhost"].includes(target.hostname)) {
  throw new Error("Payroll browser verification requires a Local application");
}

export default defineConfig({
  testDir: "./tests",
  testMatch: ["**/time-payroll-payment-ui.spec.ts"],
  workers: 1,
  retries: 0,
  reporter: "list",
  use: { baseURL, browserName: "chromium", screenshot: "only-on-failure" },
});
