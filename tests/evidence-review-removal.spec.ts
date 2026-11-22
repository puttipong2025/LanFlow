import { expect, test } from "@playwright/test";
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";

import { loadSourceModule } from "./helpers/load-source-module";
import type { Profile } from "../src/types";

test("navigation omits review work while keeping Rubber Bills available", () => {
  const { NavigationTabs } = loadSourceModule<typeof import("../src/components/lanflow/NavigationTabs")>(
    "src/components/lanflow/NavigationTabs.tsx", {},
  );
  const profile: Profile = {
    id: "manager", name: "Manager", phone: "0800000000", role: "super_admin",
    isActive: true, locationIds: ["branch"],
  };
  for (const online of [true, false]) {
    const html = renderToStaticMarkup(createElement(NavigationTabs, {
      activeTab: "rubber", onTabChange: () => {}, profile,
      moduleBadgeCounts: { rubber: 2 }, online,
    }));
    expect(html).toContain("บิลยาง");
    expect(html).not.toContain("ตรวจหลักฐาน");
    expect(html).not.toContain("เชื่อมกับโมดูล");
  }
});

for (const outcome of ["no_items", "failed"] as const) {
  test(`Telegram dispatcher keeps normal delivery and never calls review RPCs (${outcome})`, async () => {
    const calls: string[] = [];
    let dispatch: (request: Request) => Promise<Response> = async () => { throw new Error("not registered"); };
    const rpc = async (name: string) => {
      calls.push(name);
      if (name === "verify_telegram_badge_dispatch_secret") return { data: true, error: null };
      if (name === "claim_telegram_badge_dispatch") return { data: { claimed: true, claimToken: "claim" }, error: null };
      if (name === "get_telegram_badge_counts") return outcome === "failed"
        ? { data: null, error: { message: "unavailable" } } : { data: [], error: null };
      if (name === "get_dashboard_alerts_for_telegram") return { data: [], error: null };
      if (name === "complete_telegram_badge_dispatch") return { data: null, error: null };
      throw new Error(`Unexpected RPC: ${name}`);
    };
    loadSourceModule("supabase/functions/telegram-badge-dispatch/index.ts", {
      "npm:@supabase/supabase-js@2.47.10": { createClient: () => ({ rpc }) },
      "../_shared/telegram-badge.ts": {
        formatTelegramBadgeDigest: () => [], formatDashboardAlertDigest: () => [],
      },
    }, {
      Deno: {
        env: { get: () => "test-value" },
        serve: (handler: typeof dispatch) => { dispatch = handler; },
      },
    });
    const response = await dispatch(new Request("http://local/dispatch", {
      method: "POST", headers: { "x-lanflow-dispatch-secret": "test-secret" },
    }));
    expect(response.status).toBe(outcome === "failed" ? 502 : 200);
    const body = await response.json();
    expect(body.badge.status).toBe(outcome);
    expect(body).not.toHaveProperty("evidence");
    expect(calls.some((name) => /evidence/.test(name))).toBe(false);
    expect(calls).toContain("complete_telegram_badge_dispatch");
    if (outcome === "no_items") expect(calls).toContain("get_dashboard_alerts_for_telegram");
  });
}

for (const failAt of ["verify", "claim", "complete"] as const) {
  test(`Telegram contains thrown ${failAt} dependency failures in JSON`, async () => {
    let dispatch: (request: Request) => Promise<Response> = async () => { throw new Error("not registered"); };
    const rpc = async (name: string) => {
      if ((failAt === "verify" && name === "verify_telegram_badge_dispatch_secret")
          || (failAt === "claim" && name === "claim_telegram_badge_dispatch")
          || (failAt === "complete" && name === "complete_telegram_badge_dispatch")) {
        throw new Error("private upstream details");
      }
      if (name === "verify_telegram_badge_dispatch_secret") return { data: true, error: null };
      if (name === "claim_telegram_badge_dispatch") return { data: { claimed: true, claimToken: "claim" }, error: null };
      return { data: [], error: null };
    };
    loadSourceModule("supabase/functions/telegram-badge-dispatch/index.ts", {
      "npm:@supabase/supabase-js@2.47.10": { createClient: () => ({ rpc }) },
      "../_shared/telegram-badge.ts": { formatTelegramBadgeDigest: () => [], formatDashboardAlertDigest: () => [] },
    }, { Deno: { env: { get: () => "test-value" }, serve: (handler: typeof dispatch) => { dispatch = handler; } } });
    const response = await dispatch(new Request("http://local/dispatch", {
      method: "POST", headers: { "x-lanflow-dispatch-secret": "test-secret" },
    }));
    expect(response.status).toBe(failAt === "verify" ? 503 : 502);
    expect(response.headers.get("content-type")).toContain("application/json");
    expect(await response.text()).not.toContain("private upstream details");
  });
}

for (const [claim, expected] of [[null, 502], [{ claimed: true }, 502], [{ claimed: false }, 200]] as const) {
  test(`Telegram validates claim shape ${JSON.stringify(claim)}`, async () => {
    let dispatch: (request: Request) => Promise<Response> = async () => { throw new Error("not registered"); };
    const calls: string[] = [];
    loadSourceModule("supabase/functions/telegram-badge-dispatch/index.ts", {
      "npm:@supabase/supabase-js@2.47.10": { createClient: () => ({ rpc: async (name: string) => {
        calls.push(name);
        return { data: name === "verify_telegram_badge_dispatch_secret" ? true : claim, error: null };
      } }) },
      "../_shared/telegram-badge.ts": {},
    }, { Deno: { env: { get: () => "test-value" }, serve: (handler: typeof dispatch) => { dispatch = handler; } } });
    const response = await dispatch(new Request("http://local/dispatch", {
      method: "POST", headers: { "x-lanflow-dispatch-secret": "test-secret" },
    }));
    expect(response.status).toBe(expected);
    expect(calls).toEqual(["verify_telegram_badge_dispatch_secret", "claim_telegram_badge_dispatch"]);
  });
}
