import { NextRequest, NextResponse } from "next/server";
import { parseRubberWeightAlertConfig } from "@/lib/lanflow/rubber-weight-alert";
import { requireAuth } from "@/lib/server/auth";
import { locationPurchaseUi } from "@/lib/lanflow/purchase-ui";
import { locationKipSettings } from "@/lib/currency/settings";
import { locationFscSettings } from "@/lib/rubber-bills/fsc-settings";

export const dynamic = "force-dynamic";

const NO_STORE_HEADERS = { "Cache-Control": "private, no-store, max-age=0" };
const BOOTSTRAP_ERROR = { error: "โหลดข้อมูลเริ่มต้นไม่สำเร็จ" };

function bootstrapUnavailable() {
  return NextResponse.json(BOOTSTRAP_ERROR, {
    status: 503,
    headers: { ...NO_STORE_HEADERS, "Retry-After": "3" },
  });
}

export async function GET(request: NextRequest) {
  const result = await requireAuth(request, { allowUserLanflow: true });
  if (!result.ok) return result.response;
  const signal = AbortSignal.any([request.signal, AbortSignal.timeout(15_000)]);

  try {
    const selfService = result.auth.role === "user";
    // A query can fail while being built as well as while awaiting its response.
    const [confirmationResult, alertConfigResult, locationsResult, spacingResult] = await Promise.all([
      Promise.resolve().then(() => result.supabase.rpc("get_branch_create_confirmation_minutes").abortSignal(signal)),
      selfService ? null : Promise.resolve().then(() => result.supabase.rpc("get_rubber_weight_alert_config").abortSignal(signal)),
      selfService ? null : Promise.resolve().then(() => result.supabase.from("locations")
        .select("*")
        .eq("is_active", true)
        .order("created_at", { ascending: true })
        .abortSignal(signal)),
      Promise.resolve().then(() => result.supabase.rpc("get_receipt_spacing").abortSignal(signal))
        .catch(() => ({ data: null, error: true })),
    ]);
    const confirmationMinutes = confirmationResult.error
      || typeof confirmationResult.data !== "number"
      || !Number.isInteger(confirmationResult.data)
        ? null
        : confirmationResult.data;
    if (confirmationResult.error) {
      console.error("Branch confirmation setting load failed", confirmationResult.error.message);
    }

    const profile = {
      id: result.auth.sub,
      name: result.auth.name,
      phone: result.auth.phone,
      role: result.auth.role,
      isActive: true,
      locationIds: result.auth.locationIds,
      canAccessSystemManager: result.auth.canAccessSystemManager,
      canAccessMoneyTransfer: result.auth.canAccessMoneyTransfer,
      canManageTimePayroll: result.auth.canManageTimePayroll,
      canManageRubberExports: result.auth.canManageRubberExports,
      canApproveRubberBills: result.auth.canApproveRubberBills,
      canManageMasterData: result.auth.canManageMasterData,
      primaryLocationId: result.auth.primaryLocationId,
    };

    if (!alertConfigResult || !locationsResult) {
      return NextResponse.json(
        { locations: [], profile, confirmationMinutes, rubberWeightAlertConfig: null },
        { headers: NO_STORE_HEADERS },
      );
    }

    const rubberWeightAlertConfig = alertConfigResult.error
      ? null
      : parseRubberWeightAlertConfig(alertConfigResult.data);
    if (alertConfigResult.error) {
      console.error("Rubber weight alert config load failed", alertConfigResult.error.message);
    } else if (!rubberWeightAlertConfig) {
      console.error("Rubber weight alert config load returned an invalid payload");
    }

    if (locationsResult.error) {
      if ([0, 502, 503, 504].includes(locationsResult.status)) {
        console.error("LanFlow locations temporarily unavailable", locationsResult.status);
        return bootstrapUnavailable();
      }
      throw locationsResult.error;
    }

    const locations = (locationsResult.data ?? []).map((row: any) => ({
      id: row.id,
      code: row.code,
      name: row.name,
      address: row.address,
      active: row.is_active,
      purchaseUi: locationPurchaseUi(row),
      kipSettings: locationKipSettings(row),
      fscSettings: locationFscSettings(row),
    }));

    return NextResponse.json(
      { locations, profile, confirmationMinutes, rubberWeightAlertConfig, receiptSpacing: spacingResult.error ? null : spacingResult.data },
      { headers: NO_STORE_HEADERS },
    );
  } catch (error) {
    if (signal.aborted) return bootstrapUnavailable();
    console.error("LanFlow bootstrap failed", error);
    return NextResponse.json(
      BOOTSTRAP_ERROR,
      { status: 500, headers: NO_STORE_HEADERS },
    );
  }
}
