import { defineConfig } from '@playwright/test';

// Requires the local Supabase Docker database; never run in the web build gate.
export default defineConfig({
  testDir: './tests',
  // Purchase history uses real independent database sessions.
  testMatch: ["**/branch-settings-groups-database.spec.ts","**/purchase-history-concurrency.spec.ts","**/time-payroll-extra-concurrency.spec.ts","**/time-payroll-currency-database.spec.ts",'**/history-retention-groups.spec.ts', '**/master-data-concurrency.spec.ts', '**/rex-payment-cancel-retention-concurrency.spec.ts', '**/rubber-export-payment-concurrency.spec.ts', '**/rubber-approval-limit-concurrency.spec.ts', '**/individual-bonus-concurrency.spec.ts', '**/branch-bonus-concurrency.spec.ts', '**/rubber-export-weight-concurrency.spec.ts', '**/income-expense-numbering-concurrency.spec.ts', '**/time-payroll-adjustment-concurrency.spec.ts', '**/time-payroll-attendance-concurrency.spec.ts', '**/cash-counts/cash-count-concurrency.spec.ts', '**/cash-counts/cash-count-retention-concurrency.spec.ts', '**/cash-counts/cash-count-overdue-concurrency.spec.ts', '**/rubber-command-concurrency.spec.ts', '**/rubber-central-queue-concurrency.spec.ts', '**/rubber-device-numbering-concurrency.spec.ts', '**/income-expense-background-concurrency.spec.ts'],
  workers: 1,
  // Actual database sessions exercise branch/row/FK contention in retention.
  forbidOnly: !!process.env.CI,
  reporter: 'list',
});
