import { expect, test } from "@playwright/test";
import { formatTelegramCashAlertDigest, type TelegramCashAlert } from "../src/lib/telegram-badge";
import { loadSourceModule } from "./helpers/load-source-module";

const now = new Date("2026-12-04T03:00:00Z");
const alert: TelegramCashAlert = {
  locationId: "branch-a", locationName: "สาขา ก", currentValue: 9999.99,
  minimumValue: 10000, calculatedAt: now.toISOString(),
};

async function dispatchProbe(options: {
  telegramBody?: unknown; telegramStatus?: number; fetchError?: string; currentValue?: unknown; credentials?: unknown;
  method?: string; withSecret?: boolean; verifiedSecret?: boolean;
  rawTelegramBody?: string; rows?: unknown; failOnSend?: number;
} = {}) {
  let handler: (request: Request) => Promise<Response> = async () => { throw new Error("not registered"); };
  const completions: Array<{ p_outcome: string; p_error: string | null }> = [];
  let sends = 0;
  const calls: string[] = [];
  const rpc = async (name: string, args?: { p_outcome: string; p_error: string | null }) => {
    calls.push(name);
    if (name === "verify_telegram_badge_dispatch_secret") return { data: options.verifiedSecret ?? true, error: null };
    if (name === "claim_telegram_badge_dispatch") return { data: { claimed: true, claimToken: "claim" }, error: null };
    if (name === "get_telegram_cash_alerts") return { data: Object.hasOwn(options, "rows") ? options.rows : [{ location_id: alert.locationId,
      branch_name: alert.locationName, current_value: Object.hasOwn(options, "currentValue") ? options.currentValue : 9999.99,
      minimum_value: 10000, calculated_at: alert.calculatedAt }], error: null };
    if (name === "get_telegram_badge_delivery_credentials") return { data: Object.hasOwn(options, "credentials")
      ? options.credentials : { botToken: "placeholder", chatId: "room" }, error: null };
    if (name === "complete_telegram_badge_dispatch") { if (args) completions.push(args); return { data: null, error: null }; }
    throw new Error("Unexpected RPC");
  };
  loadSourceModule("supabase/functions/telegram-badge-dispatch/index.ts", {
    "npm:@supabase/supabase-js@2.47.10": { createClient: () => ({ rpc }) },
    "../_shared/telegram-badge.ts": { formatTelegramCashAlertDigest },
  }, {
    Deno: { env: { get: () => "placeholder" }, serve: (value: typeof handler) => { handler = value; } },
    fetch: async () => {
      sends++;
      if (options.failOnSend === sends) return new Response("unavailable", { status: 503 });
      if (options.fetchError) throw new Error(options.fetchError);
      if (options.rawTelegramBody !== undefined) return new Response(options.rawTelegramBody);
      return new Response(JSON.stringify(Object.hasOwn(options, "telegramBody")
        ? options.telegramBody : { ok: true, result: { message_id: 1 } }), { status: options.telegramStatus ?? 200 });
    },
  });
  const response = await handler(new Request("http://local/dispatch", {
    method: options.method ?? "POST", headers: options.withSecret === false ? {} : { "x-lanflow-dispatch-secret": "placeholder" },
  }));
  return { status: response.status, body: await response.json(), completions, sends, calls };
}

for (const rawTelegramBody of ["<html>unavailable</html>", "", "null"]) {
  test(`scheduled sender handles non-confirming response text ${JSON.stringify(rawTelegramBody)}`, async () => {
    const probe = await dispatchProbe({ rawTelegramBody });
    expect(probe.status).toBe(502);
    expect(probe.completions.at(-1)?.p_outcome).toBe("failed");
  });
}

for (const rows of [null, {}, [null], [{ location_id: "branch", branch_name: "branch", calculated_at: "invalid" }]]) {
  test(`scheduled sender contains malformed aggregate rows ${JSON.stringify(rows)}`, async () => {
    const probe = await dispatchProbe({ rows });
    expect(probe.status).toBe(502);
    expect(probe.sends).toBe(0);
    expect(probe.completions.at(-1)?.p_outcome).toBe("failed");
  });
}

test("multi-message delivery stops on the first failure and does not complete as sent", async () => {
  const rows = Array.from({ length: 100 }, (_, index) => ({
    location_id: `branch-${index}`, branch_name: `สาขาทดสอบ ${index}`,
    current_value: 1, minimum_value: 10000, calculated_at: now.toISOString(),
  }));
  const probe = await dispatchProbe({ rows, failOnSend: 2 });
  expect(probe.status).toBe(502);
  expect(probe.sends).toBe(2);
  expect(probe.completions).toEqual([{ p_claim_token: "claim", p_outcome: "failed", p_error: "telegram_http_503" }]);
});

for (const scenario of [
  { method: "GET", expected: 405 },
  { withSecret: false, expected: 401 },
  { verifiedSecret: false, expected: 401 },
]) {
  test(`dispatch route rejects unauthorized entry before claims ${JSON.stringify(scenario)}`, async () => {
    const probe = await dispatchProbe(scenario);
    expect(probe.status).toBe(scenario.expected);
    expect(probe.sends).toBe(0);
    expect(probe.completions).toEqual([]);
    expect(probe.calls).not.toContain("claim_telegram_badge_dispatch");
    expect(probe.calls).not.toContain("get_telegram_cash_alerts");
  });
}

test("scheduled sender confirms a valid Telegram acknowledgment", async () => {
  const probe = await dispatchProbe();
  expect(probe.status).toBe(200);
  expect(probe.completions).toEqual([{ p_claim_token: "claim", p_outcome: "sent", p_error: null }]);
});

test("scheduled sender already rejects transport HTTP failures", async () => {
  const probe = await dispatchProbe({ telegramStatus: 401 });
  expect(probe.status).toBe(502);
  expect(probe.completions.at(-1)?.p_outcome).toBe("failed");
});

test("scheduled sender accepts a valid numeric string without fabricating its value", async () => {
  const probe = await dispatchProbe({ currentValue: "9999.99" });
  expect(probe.status).toBe(200);
  expect(probe.sends).toBe(1);
});

for (const telegramBody of [{ ok: false, description: "denied" }, {}, { ok: true, result: {} }]) {
  test(`scheduled sender retries an unconfirmed HTTP 200 response ${JSON.stringify(telegramBody)}`, async () => {
    const probe = await dispatchProbe({ telegramBody });
    expect(probe.status).toBe(502);
    expect(probe.completions.at(-1)?.p_outcome).toBe("failed");
  });
}

test("transport diagnostics cannot persist a Bot Token in public delivery status", async () => {
  const probe = await dispatchProbe({ fetchError: "Failed https://api.telegram.org/botSENSITIVE_PLACEHOLDER/sendMessage" });
  expect(probe.status).toBe(502);
  expect(JSON.stringify(probe.completions)).not.toContain("SENSITIVE_PLACEHOLDER");
  expect(JSON.stringify(probe.body)).not.toContain("SENSITIVE_PLACEHOLDER");
});

for (const currentValue of [null, "", true]) {
  test(`scheduled sender rejects a malformed cash metric ${JSON.stringify(currentValue)}`, async () => {
    const probe = await dispatchProbe({ currentValue });
    expect(probe.status).toBe(502);
    expect(probe.sends).toBe(0);
    expect(probe.completions.at(-1)?.p_outcome).toBe("failed");
  });
}

test("scheduled sender rejects non-string delivery credentials", async () => {
  const probe = await dispatchProbe({ credentials: { botToken: 42, chatId: "room" } });
  expect(probe.status).toBe(502);
  expect(probe.sends).toBe(0);
});

test("cash digest only reports below-threshold values with branch and calculation time", () => {
  const messages = formatTelegramCashAlertDigest([
    alert, { ...alert, locationId: "equal", currentValue: 10000 },
    { ...alert, locationId: "above", currentValue: 10001 },
    { ...alert, locationId: "bad", currentValue: NaN },
    { ...alert, locationId: "time", calculatedAt: "invalid" },
  ], now);
  expect(messages).toHaveLength(1);
  expect(messages[0]).toContain("รับ–จ่ายสุทธิสะสมต่ำกว่าเกณฑ์");
  expect(messages[0]).toContain("📍 สาขา ก");
  expect(messages[0]).toContain("9,999.99 บาท");
  expect(messages[0]).toContain("10,000 บาท");
  expect(messages[0]).toContain("ข้อมูล ณ");
  expect(messages[0].match(/📍/g)).toHaveLength(1);
  expect(formatTelegramCashAlertDigest([], now)).toEqual([]);
  expect(formatTelegramCashAlertDigest([{ ...alert, currentValue: 10000 }], now)).toEqual([]);
});

test("cash digest splits at complete branch sections and keeps duplicate branch names distinct", () => {
  const alerts = Array.from({ length: 80 }, (_, index) => ({ ...alert, locationId: `branch-${index}` }));
  const messages = formatTelegramCashAlertDigest(alerts, now);
  expect(messages.length).toBeGreaterThan(1);
  expect(messages.every((message) => message.length <= 4096 && message.includes("📍 สาขา ก"))).toBe(true);
  expect(messages.join("\n").match(/📍/g)).toHaveLength(80);
  for (const message of messages) {
    expect(message.match(/📍/g)?.length).toBe(message.match(/ข้อมูล ณ/g)?.length);
  }
});

for (const hasAlerts of [true, false]) {
  test(`dispatcher sends only cash alerts and skips delivery credentials when empty (${hasAlerts})`, async () => {
    let dispatch: (request: Request) => Promise<Response> = async () => { throw new Error("not registered"); };
    const calls: string[] = [];
    const sends: Array<Record<string, unknown>> = [];
    let outcome: unknown;
    const rpc = async (name: string, args?: { p_outcome?: string }) => {
      calls.push(name);
      if (name === "verify_telegram_badge_dispatch_secret") return { data: true, error: null };
      if (name === "claim_telegram_badge_dispatch") return { data: { claimed: true, claimToken: "claim" }, error: null };
      if (name === "get_telegram_cash_alerts") return { data: hasAlerts ? [{ location_id: alert.locationId,
        branch_name: alert.locationName, current_value: "9999.99", minimum_value: "10000", calculated_at: alert.calculatedAt }] : [], error: null };
      if (name === "get_telegram_badge_delivery_credentials") return { data: { botToken: "placeholder", chatId: "room" }, error: null };
      if (name === "complete_telegram_badge_dispatch") { outcome = args?.p_outcome; return { data: null, error: null }; }
      throw new Error(`Unexpected RPC ${name}`);
    };
    loadSourceModule("supabase/functions/telegram-badge-dispatch/index.ts", {
      "npm:@supabase/supabase-js@2.47.10": { createClient: () => ({ rpc }) },
      "../_shared/telegram-badge.ts": { formatTelegramCashAlertDigest },
    }, {
      Deno: { env: { get: () => "placeholder" }, serve: (handler: typeof dispatch) => { dispatch = handler; } },
      fetch: async (_url: string, options: RequestInit) => {
        sends.push(JSON.parse(String(options.body)));
        return new Response(JSON.stringify({ ok: true, result: { message_id: 1 } }));
      },
    });
    const response = await dispatch(new Request("http://local/dispatch", {
      method: "POST", headers: { "x-lanflow-dispatch-secret": "placeholder" },
    }));
    expect(response.status).toBe(200);
    expect(outcome).toBe(hasAlerts ? "sent" : "no_items");
    expect(sends).toHaveLength(hasAlerts ? 1 : 0);
    expect(calls.includes("get_telegram_badge_delivery_credentials")).toBe(hasAlerts);
    expect(calls.some((name) => /counts|dashboard_alerts/.test(name))).toBe(false);
    if (hasAlerts) {
      expect(sends[0].chat_id).toBe("room");
      expect(sends[0].text).toContain("รับ–จ่ายสุทธิสะสมต่ำกว่าเกณฑ์");
      expect(sends[0].text).toContain("9,999.99 บาท");
    }
  });
}
