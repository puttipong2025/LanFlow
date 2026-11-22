import { createClient } from "npm:@supabase/supabase-js@2.47.10";
import {
  formatDashboardAlertDigest,
  formatTelegramBadgeDigest,
  type DashboardTelegramAlert,
  type TelegramBadgeCount,
  type TelegramBadgeKey,
} from "../_shared/telegram-badge.ts";

type BadgeCountRow = {
  badge_key: TelegramBadgeKey;
  location_id: string | null;
  branch_name: string;
  module_name: string;
  status_label: string;
  item_count: number;
  sort_order: number;
};

type ClaimResult = {
  claimed: boolean;
  claimToken?: string;
};

type DeliveryCredentials = {
  botToken: string | null;
  chatId: string | null;
};

type DashboardAlertRow = {
  location_id: string;
  branch_name: string;
  alert_key: string;
  metric_label: string;
  current_value: number;
  minimum_value: number;
  unit: string;
  detail: string;
};


type DispatchResult = {
  status: string;
  messageCount?: number;
  error?: string;
};

function jsonResponse(body: unknown, status = 200) {
  return new Response(JSON.stringify(body), {
    status,
    headers: { "content-type": "application/json; charset=utf-8" },
  });
}

async function sendMessages(
  credentials: DeliveryCredentials,
  messages: string[],
) {
  if (!credentials.botToken || !credentials.chatId) {
    throw new Error("credentials_missing");
  }
  for (const text of messages) {
    const telegramResponse = await fetch(
      `https://api.telegram.org/bot${credentials.botToken}/sendMessage`,
      {
        method: "POST",
        headers: { "content-type": "application/json" },
        signal: AbortSignal.timeout(10_000),
        body: JSON.stringify({
          chat_id: credentials.chatId,
          text,
          disable_web_page_preview: true,
        }),
      },
    );
    if (!telegramResponse.ok) {
      throw new Error(`telegram_http_${telegramResponse.status}`);
    }
  }
}

async function deliveryCredentials(
  supabase: ReturnType<typeof createClient>,
) {
  const { data, error } = await supabase.rpc(
    "get_telegram_badge_delivery_credentials",
  );
  if (error) throw new Error("credentials_failed");
  return data as DeliveryCredentials;
}

async function dispatchBadges(
  supabase: ReturnType<typeof createClient>,
): Promise<DispatchResult> {
  let claimToken: string | undefined;
  try {
    const { data: claimData, error: claimError } = await supabase.rpc(
      "claim_telegram_badge_dispatch",
    );
    if (claimError) return { status: "failed", error: "badge_claim_failed" };
    const claim = claimData as ClaimResult | null;
    if (!claim || typeof claim.claimed !== "boolean") throw new Error("claim_invalid");
    if (!claim.claimed) return { status: "not_due" };
    if (typeof claim.claimToken !== "string" || !claim.claimToken) throw new Error("claim_invalid");
    claimToken = claim.claimToken;
    const [countResult, dashboardResult] = await Promise.all([
      supabase.rpc("get_telegram_badge_counts"),
      supabase.rpc("get_dashboard_alerts_for_telegram"),
    ]);
    if (countResult.error) throw new Error("count_failed");
    if (dashboardResult.error) throw new Error("dashboard_alert_failed");

    const counts: TelegramBadgeCount[] = (countResult.data as BadgeCountRow[])
      .map((row) => ({
        key: row.badge_key,
        locationId: row.location_id,
        locationName: row.branch_name,
        moduleLabel: row.module_name,
        statusLabel: row.status_label,
        count: Number(row.item_count),
        sortOrder: row.sort_order,
      }));
    const dashboardAlerts: DashboardTelegramAlert[] = (
      dashboardResult.data as DashboardAlertRow[]
    ).map((row) => ({
      locationId: row.location_id,
      locationName: row.branch_name,
      key: row.alert_key,
      label: row.metric_label,
      currentValue: Number(row.current_value),
      minimumValue: Number(row.minimum_value),
      unit: row.unit,
      detail: row.detail,
    }));
    const messages = [
      ...formatTelegramBadgeDigest(counts),
      ...formatDashboardAlertDigest(dashboardAlerts),
    ];
    if (messages.length > 0) {
      await sendMessages(await deliveryCredentials(supabase), messages);
    }

    const { error } = await supabase.rpc("complete_telegram_badge_dispatch", {
      p_claim_token: claimToken,
      p_outcome: messages.length === 0 ? "no_items" : "sent",
      p_error: null,
    });
    if (error) throw new Error("complete_failed");
    return {
      status: messages.length === 0 ? "no_items" : "sent",
      messageCount: messages.length,
    };
  } catch (error) {
    const safeError = error instanceof Error
      ? error.message.slice(0, 120)
      : "badge_dispatch_failed";
    if (claimToken) {
      try {
        await supabase.rpc("complete_telegram_badge_dispatch", {
          p_claim_token: claimToken,
          p_outcome: "failed",
          p_error: safeError,
        });
      } catch {
        // A transport outage can also prevent recording failure. The existing
        // stale-claim recovery remains responsible for retrying this slot.
      }
    }
    return { status: "failed", error: "badge_dispatch_failed" };
  }
}

Deno.serve(async (request) => {
  try {
    return await handleDispatch(request);
  } catch {
    return jsonResponse({ error: "dispatch_unavailable" }, 503);
  }
});

async function handleDispatch(request: Request) {
  if (request.method !== "POST") {
    return jsonResponse({ error: "method_not_allowed" }, 405);
  }

  const supabaseUrl = Deno.env.get("SUPABASE_URL");
  const serviceRoleKey = Deno.env.get("SUPABASE_SERVICE_ROLE_KEY");
  const dispatchSecret = request.headers.get("x-lanflow-dispatch-secret");
  if (!supabaseUrl || !serviceRoleKey || !dispatchSecret) {
    return jsonResponse({ error: "unauthorized" }, 401);
  }

  const supabase = createClient(supabaseUrl, serviceRoleKey, {
    auth: { persistSession: false, autoRefreshToken: false },
  });

  const { data: secretIsValid, error: secretError } = await supabase.rpc(
    "verify_telegram_badge_dispatch_secret",
    { p_secret: dispatchSecret },
  );
  if (secretError) return jsonResponse({ error: "dispatch_unavailable" }, 503);
  if (secretIsValid !== true) {
    return jsonResponse({ error: "unauthorized" }, 401);
  }

  const badge = await dispatchBadges(supabase);
  return jsonResponse({ badge }, badge.status === "failed" ? 502 : 200);
}
