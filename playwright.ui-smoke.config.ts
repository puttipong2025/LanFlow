import { defineConfig } from "@playwright/test";

export default defineConfig({
  testDir: "./tests",
  testMatch: ["**/time-payroll-extra-browser.spec.ts","**/time-payroll-currency-browser.spec.ts","**/dashboard-product-collapse-ui.spec.ts", "**/blocking-edit-ui.spec.ts", "**/rubber-approval-progressive-ui.spec.ts", "**/lao-receipt-ui.spec.ts", "**/lao-receipt-browser.spec.ts", "**/lao-receipt-font-browser.spec.ts", "**/phone-auth-ui.spec.ts", "**/fsc-coupon-browser.spec.ts", "**/locked-purchase-ui.spec.ts", "**/rex-payment-cancel-retention-ui.spec.ts", "**/telegram-config-ui.spec.ts", "**/rubber-export-payment-browser.spec.ts", "**/cash-transfer-pdf-share.spec.ts", "**/rubber-auto-reset-ui.spec.ts", "**/rubber-sync-recovery-ui.spec.ts", "**/cash-counts/cash-count-camera-recovery-ui.spec.ts", "**/export-vehicle-weigh-bill-scope.spec.ts", "**/startup-screen-ui.spec.ts"],
  forbidOnly: !!process.env.CI,
  retries: 0,
  reporter: "list",
  workers: 1,
  use: { browserName: "chromium" },
});
