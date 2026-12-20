import { NextRequest } from "next/server";

import { requireAuth } from "@/lib/server/auth";
import {
  canManageExportVehicleWeighBills,
  exportVehicleWeighBillErrorResponse,
  exportVehicleWeighBillJson,
  isWexUuid,
  unexpectedExportVehicleWeighBillResponse,
  withExportVehicleWeighBillNoStore,
} from "@/lib/server/export-vehicle-weigh-bill-response";
import { readAllSupabaseRows } from "@/lib/supabase-pages";
import { isJsonObject } from "@/lib/validation/primitives";
import type { WexCarrierOption, WexRubberExportOption } from "@/types/export-vehicle-weigh-bills";

export const dynamic = "force-dynamic";

async function parseOptionsPage<T>(
  request: PromiseLike<{ data: unknown; error: { message?: string } | null }>,
  parse: (row: unknown) => T,
) {
  const { data, error } = await request;
  if (error) return { data: null, error };
  if (!Array.isArray(data)) throw new Error("Invalid WEX options page");
  return { data: data.map(parse), error: null };
}

function parseSaleOption(row: unknown): WexRubberExportOption {
  if (!isJsonObject(row) || !isWexUuid(row.rubber_export_id)
    || typeof row.export_no !== "string" || !row.export_no.trim()
    || typeof row.reserved_by_current_wex !== "boolean") {
    throw new Error("Invalid WEX sale option");
  }
  const weight = row.current_weight;
  const currentWeight = typeof weight === "string" && weight.trim() ? Number(weight) : weight;
  if (typeof currentWeight !== "number" || !Number.isFinite(currentWeight) || currentWeight <= 0) {
    throw new Error("Invalid WEX sale option weight");
  }
  return {
    rubberExportId: row.rubber_export_id,
    exportNo: row.export_no,
    currentWeight,
    reservedByCurrentWex: row.reserved_by_current_wex,
  };
}

function parseCarrierOption(row: unknown): WexCarrierOption {
  if (!isJsonObject(row) || !isWexUuid(row.id) || typeof row.main_name !== "string" || !row.main_name.trim()) {
    throw new Error("Invalid WEX carrier option");
  }
  return { carrierId: row.id, carrierName: row.main_name };
}

export async function GET(request: NextRequest) {
  try {
    const result = await requireAuth(request);
    if (!result.ok) return withExportVehicleWeighBillNoStore(result.response);

    const locationId = request.nextUrl.searchParams.get("locationId");
    const wexId = request.nextUrl.searchParams.get("wexId");
    if (!isWexUuid(locationId) || (wexId !== null && !isWexUuid(wexId))) {
      return exportVehicleWeighBillErrorResponse("WEX_INVALID_OPTIONS: พารามิเตอร์ตัวเลือกไม่ถูกต้อง");
    }
    if (!canManageExportVehicleWeighBills(result.auth, locationId)) {
      return exportVehicleWeighBillErrorResponse("WEX_FORBIDDEN: ไม่มีสิทธิ์ดูรายการขายยางของสาขานี้");
    }

    // The RPC orders the eligible sales by sold-out time and ID.
    const [rubberExports, carriers] = await Promise.all([
      readAllSupabaseRows((from, to) => parseOptionsPage(
        result.supabase.rpc("get_export_vehicle_weigh_bill_options", {
          p_location_id: locationId,
          p_wex_id: wexId,
        }).range(from, to), parseSaleOption,
      )),
      readAllSupabaseRows((from, to) => parseOptionsPage(
        result.supabase.from("transport_staffs")
          .select("id, main_name")
          .eq("record_status", "active")
          .or(`default_location_id.is.null,default_location_id.eq.${locationId}`)
          .order("main_name", { ascending: true })
          .order("id", { ascending: true })
          .range(from, to), parseCarrierOption,
      )),
    ]);
    return exportVehicleWeighBillJson({ rubberExports, carriers });
  } catch (error) {
    if (error instanceof Error && /^WEX_(?:FORBIDDEN|NOT_FOUND):/.test(error.message)) {
      return exportVehicleWeighBillErrorResponse(error.message);
    }
    return unexpectedExportVehicleWeighBillResponse(error);
  }
}
