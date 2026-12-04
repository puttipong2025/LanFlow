import { createClient } from "npm:@supabase/supabase-js@2.47.10";
import {
  formatTelegramCashAlertDigest,
  type TelegramCashAlert,
} from "../_shared/telegram-badge.ts";

type ClaimResult = {
  claimed: boolean;
  claimToken?: string;
};

type DeliveryCredentials = {
  botToken: string | null;
  chatId: string | null;
};

type CashAlertRow = {
  location_id: string;
  branch_name: string;
  current_value: unknown;
  minimum_value: unknown;
  calculated_at: string;
};

type DispatchResult = {
  status: string;
  messageCount?: number;
  error?: string;
};

// Only failures created here may be persisted to the manager-visible status.
class DispatchError extends Error {}

function cashMetric(value: unknown) {
  if ((typeof value !== "number" && typeof value !== "string")
    || (typeof value === "string" && value.trim() === "")
    || !Number.isFinite(Number(value))) {
    throw new DispatchError("cash_alert_invalid");
  }
  return Number(value);
}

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
      throw new DispatchError(`telegram_http_${telegramResponse.status}`);
    }
    const confirmation: unknown = await telegramResponse.json();
    if (!confirmation || typeof confirmation !== "object" || !("ok" in confirmation)
      || confirmation.ok !== true || !("result" in confirmation)
      || !confirmation.result || typeof confirmation.result !== "object"
      || !("message_id" in confirmation.result)
      || !Number.isSafeInteger(confirmation.result.message_id)
      || Number(confirmation.result.message_id) <= 0) {
      throw new DispatchError("telegram_unconfirmed");
    }
  }
}

async function deliveryCredentials(
  supabase: ReturnType<typeof createClient>,
) {
  const { data, error } = await supabase.rpc(
    "get_telegram_badge_delivery_credentials",
  );
  if (error) throw new DispatchError("credentials_failed");
  const credentials = data as DeliveryCredentials | null;
  if (!credentials || typeof credentials.botToken !== "string"
    || typeof credentials.chatId !== "string"
    || !credentials.botToken.trim() || !credentials.chatId.trim()) {
    throw new DispatchError("credentials_invalid");
  }
  return { botToken: credentials.botToken.trim(), chatId: credentials.chatId.trim() };
}

async function dispatchCashAlerts(
  supabase: ReturnType<typeof createClient>,
): Promise<DispatchResult> {
  let claimToken: string | undefined;
  try {
    const { data: claimData, error: claimError } = await supabase.rpc(
      "claim_telegram_badge_dispatch",
    );
    if (claimError) return { status: "failed", error: "badge_claim_failed" };
    const claim = claimData as ClaimResult | null;
    if (!claim || typeof claim.claimed !== "boolean") throw new DispatchError("claim_invalid");
    if (!claim.claimed) return { status: "not_due" };
    if (typeof claim.claimToken !== "string" || !claim.claimToken) throw new DispatchError("claim_invalid");
    claimToken = claim.claimToken;
    const { data, error: alertError } = await supabase.rpc("get_telegram_cash_alerts");
    if (alertError) throw new DispatchError("cash_alert_failed");
    if (!Array.isArray(data)) throw new DispatchError("cash_alert_invalid");
    const alerts: TelegramCashAlert[] = (data as CashAlertRow[]).map((row) => {
      if (!row || typeof row.location_id !== "string" || typeof row.branch_name !== "string"
        || typeof row.calculated_at !== "string" || !Number.isFinite(Date.parse(row.calculated_at))) {
        throw new DispatchError("cash_alert_invalid");
      }
      return {
        locationId: row.location_id,
        locationName: row.branch_name,
        currentValue: cashMetric(row.current_value),
        minimumValue: cashMetric(row.minimum_value),
        calculatedAt: row.calculated_at,
      };
    });
    const messages = formatTelegramCashAlertDigest(alerts);
    if (messages.length > 0) {
      await sendMessages(await deliveryCredentials(supabase), messages);
    }

    const { error } = await supabase.rpc("complete_telegram_badge_dispatch", {
      p_claim_token: claimToken,
      p_outcome: messages.length === 0 ? "no_items" : "sent",
      p_error: null,
    });
    if (error) throw new DispatchError("complete_failed");
    return {
      status: messages.length === 0 ? "no_items" : "sent",
      messageCount: messages.length,
    };
  } catch (error) {
    const safeError = error instanceof DispatchError
      ? error.message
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

  const badge = await dispatchCashAlerts(supabase);
  return jsonResponse({ badge }, badge.status === "failed" ? 502 : 200);
}
