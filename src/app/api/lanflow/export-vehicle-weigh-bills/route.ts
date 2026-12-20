import { requestPurchaseProduct } from "@/lib/purchase-product";
import { NextRequest } from "next/server";
import { isIsoTimestamp } from "@/lib/validation/primitives";
import type { WexSummary } from "@/types/export-vehicle-weigh-bills";

import { requireAuth } from "@/lib/server/auth";
import {
  canManageExportVehicleWeighBills,
  exportVehicleWeighBillErrorResponse,
  exportVehicleWeighBillJson,
  isWexSaveReceipt,
  isWexUuid,
  mapExportVehicleWeighBillSummary,
  parseCreateExportVehicleWeighBillPayload,
  unconfirmedExportVehicleWeighBillResponse,
  unexpectedExportVehicleWeighBillResponse,
  withExportVehicleWeighBillNoStore,
} from "@/lib/server/export-vehicle-weigh-bill-response";

export const dynamic = "force-dynamic";
const MAX_CURSOR_LENGTH = 4096;

const listColumns = `
  id, wex_no, location_id, revision, created_by_name, created_at, updated_at,
  locations(name),
  export_vehicle_weigh_lines(net_weight),
  export_vehicle_weigh_bill_reservations(current_weight)
`;

type Cursor = {
  version: 1;
  productType?: "cassava" | "dried_cassava";
  ownerUserId: string;
  locationId: string;
  createdAt: string;
  id: string;
};

function decodeCursor(value: string): Cursor | null {
  try {
    const cursor = JSON.parse(Buffer.from(value, "base64url").toString("utf8")) as Partial<Cursor>;
    return (cursor.productType === undefined || (cursor.productType === "cassava" || cursor.productType === "dried_cassava")) && cursor.version === 1
      && typeof cursor.ownerUserId === "string"
      && isWexUuid(cursor.locationId)
      && isIsoTimestamp(cursor.createdAt)
      && isWexUuid(cursor.id)
      ? cursor as Cursor
      : null;
  } catch {
    return null;
  }
}

function encodeCursor(value: Cursor) {
  return Buffer.from(JSON.stringify(value), "utf8").toString("base64url");
}

function unavailableListResponse() {
  return exportVehicleWeighBillJson({ error: "โหลดรายการบิลรถส่งออกไม่สำเร็จ กรุณาลองอีกครั้ง" }, { status: 503 });
}

export async function GET(request: NextRequest) {
  try {
    const result = await requireAuth(request);
    if (!result.ok) return withExportVehicleWeighBillNoStore(result.response);

    const product = requestPurchaseProduct(request);
    const locationId = request.nextUrl.searchParams.get("locationId");
    if (!isWexUuid(locationId)) {
      return exportVehicleWeighBillErrorResponse("WEX_INVALID_LOCATION: กรุณาระบุสาขาให้ถูกต้อง");
    }
    if (!canManageExportVehicleWeighBills(result.auth, locationId)) {
      return exportVehicleWeighBillErrorResponse("WEX_FORBIDDEN: ไม่มีสิทธิ์ดูบิลรถส่งออกของสาขานี้");
    }

    const rawLimit = request.nextUrl.searchParams.get("limit") ?? "50";
    const limit = Number(rawLimit);
    if (!Number.isInteger(limit) || limit < 1 || limit > 100) {
      return exportVehicleWeighBillErrorResponse("WEX_INVALID_PAGE: limit ไม่ถูกต้อง");
    }
    const cursorValue = request.nextUrl.searchParams.get("cursor");
    if (cursorValue && cursorValue.length > MAX_CURSOR_LENGTH) {
      return exportVehicleWeighBillErrorResponse("WEX_INVALID_CURSOR: cursor ไม่ถูกต้อง");
    }
    const cursor = cursorValue ? decodeCursor(cursorValue) : null;
    if (cursorValue && !cursor) {
      return exportVehicleWeighBillErrorResponse("WEX_INVALID_CURSOR: cursor ไม่ถูกต้อง");
    }
    if (cursor && ((cursor.productType ?? "rubber") !== product
      || cursor.ownerUserId.toLowerCase() !== result.auth.sub.toLowerCase()
      || cursor.locationId.toLowerCase() !== locationId.toLowerCase())) {
      return exportVehicleWeighBillErrorResponse("WEX_INVALID_CURSOR: cursor ไม่ตรงกับขอบเขตรายการ");
    }

    let query = result.supabase
      .from("export_vehicle_weigh_bills")
      .select(listColumns)
      .eq("location_id", locationId)
      .eq("product_type", product)
      .order("created_at", { ascending: false })
      .order("id", { ascending: false })
      .limit(limit + 1);
    if (cursor) {
      query = query.or(`created_at.lt.${cursor.createdAt},and(created_at.eq.${cursor.createdAt},id.lt.${cursor.id})`);
    }
    const { data, error } = await query;
    if (error) return exportVehicleWeighBillErrorResponse(error.message);
    if (!Array.isArray(data)) return unavailableListResponse();

    const bills: WexSummary[] = [];
    for (const row of data.slice(0, limit)) {
      const bill = mapExportVehicleWeighBillSummary(row, locationId);
      if (!bill) return unavailableListResponse();
      bills.push(bill);
    }
    const tail = bills.at(-1);
    const hasMore = data.length > limit;
    return exportVehicleWeighBillJson({
      bills,
      hasMore,
      nextCursor: hasMore && tail
        ? encodeCursor({
          version: 1,
          ...(product !== "rubber" ? { productType: product } : {}),
          ownerUserId: result.auth.sub,
          locationId,
          createdAt: tail.createdAt,
          id: tail.id,
        })
        : null,
      permissions: {
        canCreate: true,
        canEdit: true,
        canDelete: result.auth.role === "super_admin" || result.auth.canAccessSystemManager,
      },
    });
  } catch (error) {
    return unexpectedExportVehicleWeighBillResponse(error);
  }
}

export async function POST(request: Request) {
  try {
    const result = await requireAuth(request);
    if (!result.ok) return withExportVehicleWeighBillNoStore(result.response);

    const payload = parseCreateExportVehicleWeighBillPayload(await request.json().catch(() => null));
    if (!payload) {
      return exportVehicleWeighBillErrorResponse("WEX_INVALID_PAYLOAD: ข้อมูลบิลรถส่งออกไม่ถูกต้อง");
    }
    if (!canManageExportVehicleWeighBills(result.auth, payload.locationId)) {
      return exportVehicleWeighBillErrorResponse("WEX_FORBIDDEN: ไม่มีสิทธิ์สร้างบิลรถส่งออกของสาขานี้");
    }

    const { data, error } = await result.supabase.rpc("create_export_vehicle_weigh_bill", {
      p_location_id: payload.locationId,
      p_lines: payload.lines,
      p_rubber_export_ids: payload.rubberExportIds,
    });
    if (error) return exportVehicleWeighBillErrorResponse(error.message);
    return isWexSaveReceipt(data, 1)
      ? exportVehicleWeighBillJson(data, { status: 201 })
      : unconfirmedExportVehicleWeighBillResponse();
  } catch (error) {
    return unexpectedExportVehicleWeighBillResponse(error);
  }
}
