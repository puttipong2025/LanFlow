import { expect, test, type Browser, type BrowserContext } from "@playwright/test";
import { createClient } from "@supabase/supabase-js";

const supabaseUrl =
  process.env.NEXT_PUBLIC_SUPABASE_URL || "http://127.0.0.1:54321";
const serviceRoleKey = process.env.SUPABASE_SERVICE_ROLE_KEY || "";
function service() {
  expect(serviceRoleKey).toBeTruthy();
  return createClient(supabaseUrl, serviceRoleKey, {
    auth: { persistSession: false, autoRefreshToken: false },
  });
}

async function authContext(
  browser: Browser,
  role: "user" | "admin" | "super_admin",
) {
  return browser.newContext({ storageState: `playwright/.auth/${role}.json` });
}

async function saveConfig(
  context: BrowserContext,
  overrides: Record<string, unknown> = {},
) {
  return context.request.put("/api/lanflow/telegram-badge/config", {
    data: {
      enabled: false,
      chatId: "-1001234567890",
      startTime: "00:01",
      endTime: "23:59",
      intervalMinutes: 60,
      ...overrides,
    },
  });
}

test.describe.serial("Telegram badge digest @telegram-badge", () => {
  test("config API is manager-only and never returns the Bot Token", async ({
    browser,
  }) => {
    const user = await authContext(browser, "user");
    const admin = await authContext(browser, "admin");
    const manager = await authContext(browser, "super_admin");

    try {
      expect(
        (await user.request.get("/api/lanflow/telegram-badge/config")).status(),
      ).toBe(403);
      expect(
        (await admin.request.get("/api/lanflow/telegram-badge/config")).status(),
      ).toBe(403);

      const invalidInterval = await saveConfig(manager, {
        intervalMinutes: 9,
      });
      expect(invalidInterval.status()).toBe(400);

      const invalidWindow = await saveConfig(manager, {
        startTime: "20:00",
        endTime: "08:00",
      });
      expect(invalidWindow.status()).toBe(400);


      const saved = await saveConfig(manager, {
        botToken: "test-token-never-returned",
      });
      const savedBody = await saved.json();
      expect(saved.ok(), JSON.stringify(savedBody)).toBeTruthy();
      expect(savedBody.tokenConfigured).toBe(true);
      expect(savedBody).not.toHaveProperty("enabledBadgeKeys");
      expect(JSON.stringify(savedBody)).not.toContain(
        "test-token-never-returned",
      );

      const loaded = await manager.request.get(
        "/api/lanflow/telegram-badge/config",
      );
      const loadedBody = await loaded.json();
      expect(loaded.ok(), JSON.stringify(loadedBody)).toBeTruthy();
      expect(loadedBody).not.toHaveProperty("catalog");
      expect(JSON.stringify(loadedBody)).not.toContain(
        "test-token-never-returned",
      );

      const db = service();
      const { data: credentials, error } = await db.rpc(
        "get_telegram_badge_delivery_credentials",
      );
      expect(error).toBeNull();
      expect(credentials).toEqual({
        botToken: "test-token-never-returned",
        chatId: "-1001234567890",
      });

      const configured = await db.rpc("configure_telegram_badge_dispatcher", {
        p_edge_url:
          "http://kong:8000/functions/v1/telegram-badge-dispatch",
      });
      expect(configured.error).toBeNull();
      const { data: dispatcherState, error: dispatcherStateError } = await db
        .from("telegram_badge_settings")
        .select("dispatch_secret_id, edge_url_secret_id")
        .eq("id", true)
        .single();
      expect(dispatcherStateError).toBeNull();
      expect(dispatcherState?.dispatch_secret_id).toBeTruthy();
      expect(dispatcherState?.edge_url_secret_id).toBeTruthy();

      const publishableKey =
        process.env.NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY ||
        process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY ||
        "";
      const publicClient = createClient(supabaseUrl, publishableKey);
      const unauthorizedConfigure = await publicClient.rpc(
        "configure_telegram_badge_dispatcher",
        {
          p_edge_url:
            "http://kong:8000/functions/v1/telegram-badge-dispatch",
        },
      );
      expect(unauthorizedConfigure.error).not.toBeNull();
    } finally {
      await Promise.all([user.close(), admin.close(), manager.close()]);
    }
  });

  test("account menu shows Telegram configuration only for managers", async ({
    browser,
  }) => {
    test.setTimeout(60_000);
    const user = await authContext(browser, "user");
    const manager = await authContext(browser, "super_admin");

    try {
      const userPage = await user.newPage();
      await userPage.goto("/");
      await userPage.getByRole("button", { name: "เมนูบัญชี", exact: true }).click();
      await expect(
        userPage.getByRole("button", {
          name: "ตั้งค่าการแจ้งเตือน Telegram",
        }),
      ).toHaveCount(0);

      const managerPage = await manager.newPage();
      await managerPage.goto("/");
      await managerPage.getByRole("button", { name: "เมนูบัญชี", exact: true }).click();
      const configButton = managerPage.getByRole("button", {
        name: "ตั้งค่าการแจ้งเตือน Telegram",
      });
      await expect(configButton).toBeVisible();
      await expect(managerPage.getByLabel("เลือกสาขา")).toBeVisible();
      const configResponsePromise = managerPage.waitForResponse(
        (response) =>
          response.request().method() === "GET" &&
          response.url().endsWith("/api/lanflow/telegram-badge/config"),
      );
      await configButton.click();
      const configResponse = await configResponsePromise;
      expect(configResponse.ok()).toBeTruthy();

      await expect(
        managerPage.getByRole("heading", {
          name: "ตั้งค่าการแจ้งเตือน Telegram",
        }),
      ).toBeVisible();
      await expect(managerPage.getByText("ระยะห่าง (นาที)")).toBeVisible();
      await expect(managerPage.getByText("ใช้กลุ่มสาขาและเกณฑ์เดียวกับ", { exact: false })).toBeVisible();
      await expect(managerPage.getByText("เกณฑ์ Dashboard แยกต่อสาขา")).toHaveCount(0);
      await expect(
        managerPage.getByRole("button", { name: "ทดสอบการส่ง" }),
      ).toBeVisible();
      await expect(
        managerPage.getByText("Badge ที่ต้องการส่ง"),
      ).toHaveCount(0);
      await expect(managerPage.getByText("ส่งสรุปตรวจหลักฐาน")).toHaveCount(0);
      await expect(managerPage.getByText("ระยะห่างสรุปหลักฐาน (นาที)")).toHaveCount(0);
    } finally {
      await Promise.all([user.close(), manager.close()]);
    }
  });

  test("enable waits ten minutes, claims once, and retries after ten minutes", async ({
    browser,
  }) => {
    const manager = await authContext(browser, "super_admin");
    const db = service();

    try {
      const beforeEnable = Date.now();
      const enabled = await saveConfig(manager, {
        enabled: true,
        intervalMinutes: 10,
      });
      expect(enabled.ok(), await enabled.text()).toBeTruthy();

      const { data: afterEnable } = await db
        .from("telegram_badge_settings")
        .select("initial_attempt_at")
        .eq("id", true)
        .single();
      const initialAttemptAt = Date.parse(afterEnable!.initial_attempt_at);
      expect(initialAttemptAt).toBeGreaterThanOrEqual(
        beforeEnable + 9 * 60 * 1000,
      );
      expect(initialAttemptAt).toBeLessThanOrEqual(
        beforeEnable + 11 * 60 * 1000,
      );

      const earlyClaim = await db.rpc("claim_telegram_badge_dispatch");
      expect(earlyClaim.error).toBeNull();
      expect(earlyClaim.data).toMatchObject({
        claimed: false,
        reason: "not_due",
      });

      await db
        .from("telegram_badge_settings")
        .update({ initial_attempt_at: new Date(Date.now() - 1000).toISOString() })
        .eq("id", true);

      const firstClaim = await db.rpc("claim_telegram_badge_dispatch");
      expect(firstClaim.error).toBeNull();
      expect(firstClaim.data.claimed).toBe(true);

      const duplicateClaim = await db.rpc("claim_telegram_badge_dispatch");
      expect(duplicateClaim.error).toBeNull();
      expect(duplicateClaim.data).toMatchObject({
        claimed: false,
        reason: "already_claimed",
      });

      const failedAt = Date.now();
      const failed = await db.rpc("complete_telegram_badge_dispatch", {
        p_claim_token: firstClaim.data.claimToken,
        p_outcome: "failed",
        p_error: "test_failure",
      });
      expect(failed.error).toBeNull();

      const { data: retryState } = await db
        .from("telegram_badge_settings")
        .select("retry_at, pending_slot_at, last_error")
        .eq("id", true)
        .single();
      expect(Date.parse(retryState!.retry_at)).toBeGreaterThanOrEqual(
        failedAt + 9 * 60 * 1000,
      );
      expect(retryState!.pending_slot_at).toBeTruthy();
      expect(retryState!.last_error).toBe("test_failure");

      await db
        .from("telegram_badge_settings")
        .update({ retry_at: new Date(Date.now() - 1000).toISOString() })
        .eq("id", true);
      const retryClaim = await db.rpc("claim_telegram_badge_dispatch");
      expect(retryClaim.error).toBeNull();
      expect(retryClaim.data.claimed).toBe(true);

      const completed = await db.rpc("complete_telegram_badge_dispatch", {
        p_claim_token: retryClaim.data.claimToken,
        p_outcome: "no_items",
        p_error: null,
      });
      expect(completed.error).toBeNull();

      await db
        .from("telegram_badge_settings")
        .update({
          pending_slot_at: new Date().toISOString(),
          retry_at: new Date(Date.now() + 10 * 60 * 1000).toISOString(),
          claim_token: crypto.randomUUID(),
          claimed_at: new Date().toISOString(),
        })
        .eq("id", true);
      const rescheduled = await saveConfig(manager, {
        enabled: true,
        intervalMinutes: 20,
      });
      expect(rescheduled.ok(), await rescheduled.text()).toBeTruthy();
      const { data: rescheduledState } = await db
        .from("telegram_badge_settings")
        .select(
          "interval_minutes, retry_at, pending_slot_at, claim_token, last_completed_slot_at",
        )
        .eq("id", true)
        .single();
      expect(rescheduledState).toMatchObject({
        interval_minutes: 20,
        retry_at: null,
        pending_slot_at: null,
        claim_token: null,
      });
      expect(rescheduledState?.last_completed_slot_at).toBeTruthy();

      const disabled = await saveConfig(manager, {
        enabled: false,
        intervalMinutes: 20,
      });
      expect(disabled.ok(), await disabled.text()).toBeTruthy();
      const { data: finalState } = await db
        .from("telegram_badge_settings")
        .select("enabled, retry_at, pending_slot_at, claim_token")
        .eq("id", true)
        .single();
      expect(finalState).toMatchObject({
        enabled: false,
        retry_at: null,
        pending_slot_at: null,
        claim_token: null,
      });
    } finally {
      await manager.close();
    }
  });


  test("live Telegram test uses saved Vault credentials when explicitly enabled", async ({
    browser,
  }) => {
    const botToken = process.env.TELEGRAM_BADGE_TEST_BOT_TOKEN;
    const chatId = process.env.TELEGRAM_BADGE_TEST_CHAT_ID;
    test.skip(
      !botToken || !chatId,
      "Set Telegram test credentials only for an explicit live-send check",
    );

    const manager = await authContext(browser, "super_admin");
    try {
      const saved = await saveConfig(manager, {
        enabled: false,
        botToken,
        chatId,
      });
      expect(saved.ok(), await saved.text()).toBeTruthy();

      const sent = await manager.request.post(
        "/api/lanflow/telegram-badge/test",
      );
      expect(sent.ok(), await sent.text()).toBeTruthy();
    } finally {
      await manager.close();
    }
  });
});
