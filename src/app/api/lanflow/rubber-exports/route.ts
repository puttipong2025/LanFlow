import { readPurchaseProduct } from "@/lib/purchase-product";
import { requestPurchaseProduct } from "@/lib/purchase-product";
import { NextRequest, NextResponse } from "next/server";
import { isJsonObject, isoTimestampMicros } from "@/lib/validation/primitives";
import { requireAuth } from "@/lib/server/auth";
import {
  canAccessRubberExports,
  canAdministerRubberExports,
  isUuid,
  mapRubberExportRow,
  rubberExportErrorResponse,
} from "@/lib/server/rubber-export-response";
import {
  deletionAuditColumns,
  mapDeletionAuditRow,
} from "@/lib/server/deletion-audit-response";

export const dynamic = "force-dynamic";
const MAX_CURSOR_LENGTH = 4096;
const CURSOR_TIMESTAMP = /^(\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2})(?:\.\d{1,6})?(?:Z|\+00:00)$/;

const columns = `
  rubber_export_payments(contract_version,payment_status,revision,paid_at,paid_by_name),
  id, product_type, export_no, location_id, status, previous_status,
  original_weight_total, paid_total, rubber_value_total, average_price, current_weight,
  weight_loss_percent, work_rate, other_operating_cost, work_total,
  expense_destination, created_by_name, created_at, verified_by_name,
  verified_at, sold_out_at, sold_out_by_name,
  deleted_by_name, deleted_at, report_lock_no, age_cutoff_at,
  average_age_hours, oldest_age_hours, estimated_age_item_count,
  rubber_export_items(count), export_vehicle_weigh_bill_reservations(count), locations(name)
`;

type Cursor = { version: 1; productType?: "rubber" | "cassava" | "dried_cassava"; ownerUserId: string; locationId: string; view: string; createdAt: string; id: string };
function isCursorTimestamp(value: unknown): value is string {
  if (typeof value !== "string") return false;
  const match = CURSOR_TIMESTAMP.exec(value);
  if (!match) return false;
  const parsed = new Date(`${match[1]}Z`);
  return !Number.isNaN(parsed.getTime()) && parsed.toISOString().slice(0, 19) === match[1];
}
type ExportPage = { ids: string[]; hasMore: boolean; nextCreatedAt: string | null; nextId: string | null };
function isExportPage(value: unknown, limit: number): value is ExportPage {
  if (!isJsonObject(value) || !Array.isArray(value.ids) || value.ids.length > limit
    || !value.ids.every(isUuid) || new Set(value.ids.map(id => id.toLowerCase())).size !== value.ids.length
    || typeof value.hasMore !== "boolean") return false;
  if (!value.hasMore && value.nextCreatedAt === null && value.nextId === null) return true;
  return value.ids.length > 0 && (!value.hasMore || value.ids.length === limit)
    && isCursorTimestamp(value.nextCreatedAt) && isUuid(value.nextId)
    && value.nextId.toLowerCase() === value.ids.at(-1)?.toLowerCase();
}
const unavailable = () => NextResponse.json({ error: "โหลดรายการส่งออกไม่ครบ กรุณาลองใหม่" }, {
  status: 503, headers: { "Cache-Control": "private, no-store, max-age=0" },
});
function decodeCursor(value: string): Cursor | null {
  try {
    const parsed = JSON.parse(Buffer.from(value, "base64url").toString("utf8")) as Cursor;
    if (!((parsed?.productType === undefined || (parsed.productType === "cassava" || parsed.productType === "dried_cassava")) && parsed?.version === 1
      && isUuid(parsed.ownerUserId)
      && isUuid(parsed.locationId)
      && ["active", "history", "deletions"].includes(parsed.view)
      && isCursorTimestamp(parsed.createdAt)
      && isUuid(parsed.id))) {
      return null;
    }
    return {
      version: 1,
      ...((parsed.productType === "cassava" || parsed.productType === "dried_cassava") ? { productType: parsed.productType } : {}),
      ownerUserId: parsed.ownerUserId,
      locationId: parsed.locationId,
      view: parsed.view,
      createdAt: parsed.createdAt,
      id: parsed.id,
    };
  } catch { return null; }
}
function encodeCursor(value: Cursor) {
  return Buffer.from(JSON.stringify(value), "utf8").toString("base64url");
}

export async function GET(request: NextRequest) {
  try {
    const result = await requireAuth(request);
    if (!result.ok) return result.response;
    const product = requestPurchaseProduct(request);
    const locationId = request.nextUrl.searchParams.get("locationId");
    if (!isUuid(locationId)) {
      return NextResponse.json({ error: "พารามิเตอร์สาขาไม่ถูกต้อง" }, { status: 400 });
    }
    if (!canAccessRubberExports(result.auth, locationId)) {
      return NextResponse.json({ error: "ไม่มีสิทธิ์ดูรายการส่งออกของสาขานี้" }, { status: 403 });
    }

    if (request.nextUrl.searchParams.get("view") === "deletions") {
      if (!canAdministerRubberExports(result.auth, locationId)) {
        return NextResponse.json({ error: "ไม่มีสิทธิ์ดูประวัติการลบ" }, { status: 403 });
      }
      const cursorValue = request.nextUrl.searchParams.get("cursor");
      if (cursorValue && cursorValue.length > MAX_CURSOR_LENGTH) {
        return NextResponse.json({ error: "cursor ไม่ถูกต้อง" }, { status: 400 });
      }
      const cursor = cursorValue ? decodeCursor(cursorValue) : null;
      if (cursorValue && !cursor) {
        return NextResponse.json({ error: "cursor ไม่ถูกต้อง" }, { status: 400 });
      }
      if (cursor && ((cursor.productType ?? "rubber") !== product || cursor.ownerUserId !== result.auth.sub || cursor.locationId.toLowerCase() !== locationId.toLowerCase() || cursor.view !== "deletions")) {
        return NextResponse.json({ error: "cursor ไม่ตรงกับขอบเขตประวัติ" }, { status: 400 });
      }
      let query = result.supabase
        .from("document_deletion_audits")
        .select(deletionAuditColumns)
        .eq("location_id", locationId)
        .eq("document_kind", "rubber_export")
        .eq("product_type", product)
        .order("deleted_at", { ascending: false })
        .order("id", { ascending: false })
        .limit(51);
      if (cursor) query = query.or(`deleted_at.lt.${cursor.createdAt},and(deleted_at.eq.${cursor.createdAt},id.lt.${cursor.id})`);
      const { data, error } = await query;
      if (error) return rubberExportErrorResponse(error.message);
      const page = (data ?? []).slice(0, 50);
      const tail = page.at(-1);
      return NextResponse.json({
        deletions: page.map((row) => mapDeletionAuditRow(row)),
        hasMore: (data?.length ?? 0) > 50,
        nextCursor: (data?.length ?? 0) > 50 && tail ? encodeCursor({
          version: 1, ...(product !== undefined && product !== "rubber" ? { productType: readPurchaseProduct(product) } : {}), ownerUserId: result.auth.sub, locationId, view: "deletions",
          createdAt: tail.deleted_at, id: tail.id,
        }) : null,
      }, {
        headers: { "Cache-Control": "private, no-store, max-age=0" },
      });
    }

    const view = request.nextUrl.searchParams.get("view") ?? "active";
    const limit = Number(request.nextUrl.searchParams.get("limit") ?? 50);
    const search = request.nextUrl.searchParams.get("search")?.trim() ?? "";
    const subfilter = request.nextUrl.searchParams.get("subfilter") ?? "all";
    const validSubfilter = view === "active"
      ? ["all", "draft", "verified"].includes(subfilter)
      : view === "history" && ["all", "sold", "received"].includes(subfilter);
    if (
      !["active", "history"].includes(view)
      || search.length > 200
      || search.includes("\u0000")
      || !validSubfilter
      || !Number.isInteger(limit)
      || limit < 1
      || limit > 100
    ) {
      return NextResponse.json({ error: "พารามิเตอร์รายการส่งออกไม่ถูกต้อง" }, { status: 400 });
    }
    const cursorValue = request.nextUrl.searchParams.get("cursor");
    if (cursorValue && cursorValue.length > MAX_CURSOR_LENGTH) {
      return NextResponse.json({ error: "cursor ไม่ถูกต้อง" }, { status: 400 });
    }
    const cursor = cursorValue ? decodeCursor(cursorValue) : null;
    if (cursorValue && !cursor) {
      return NextResponse.json({ error: "cursor ไม่ถูกต้อง" }, { status: 400 });
    }
    if (cursor && ((cursor.productType ?? "rubber") !== product || cursor.ownerUserId !== result.auth.sub || cursor.locationId.toLowerCase() !== locationId.toLowerCase() || cursor.view !== view)) {
      return NextResponse.json({ error: "cursor ไม่ตรงกับขอบเขตรายการ" }, { status: 400 });
    }

    const pageResult = await result.supabase.rpc("get_rubber_export_page_ids", {
      p_location_id: locationId,
      p_view: view,
      p_cursor_created_at: cursor?.createdAt ?? null,
      p_cursor_id: cursor?.id ?? null,
      p_page_size: limit,
      p_search: search,
      p_subfilter: subfilter,
    });
    if (pageResult.error) return rubberExportErrorResponse(pageResult.error.message);
    if (!isExportPage(pageResult.data, limit)) return unavailable();
    const page = pageResult.data;
    const ids = page.ids.map(id => id.toLowerCase());
    const [{ data: rows, error }, { data: ages, error: agesError }, { data: workTransferIds, error: workTransferError }] = ids.length === 0
      ? [{ data: [], error: null }, { data: [], error: null }, { data: [], error: null }]
      : await Promise.all([
        result.supabase
        .from("rubber_exports")
        .select(columns)
        .eq("location_id", locationId)
        .eq("product_type", product)
        .in("id", ids),
        result.supabase.rpc("get_rubber_export_age_summaries_for_ids", {
          p_location_id: locationId,
          p_export_ids: ids,
        }),
        result.supabase.rpc("get_rubber_export_work_transfer_ids", { p_export_ids: ids }),
      ] as const);

    if (error) return rubberExportErrorResponse(error.message);
    if (agesError) return rubberExportErrorResponse(agesError.message);
    if (workTransferError) return rubberExportErrorResponse(workTransferError.message);
    const linkedWorkTransferIds = new Set<string>(workTransferIds ?? []);

    const agesByExport = new Map<string, Record<string, any>>(
      (ages ?? []).map((age: Record<string, any>) => [age.export_id as string, age]),
    );

    const canVerifyOrDelete = canAdministerRubberExports(result.auth, locationId);
    if (!Array.isArray(rows) || rows.length !== ids.length) return unavailable();
    const expectedIds = new Set(ids), rowsById = new Map<string, Record<string, any>>();
    for (const row of rows) {
      if (!isJsonObject(row) || !isUuid(row.id) || !expectedIds.has(row.id.toLowerCase())
        || rowsById.has(row.id.toLowerCase()) || !isUuid(row.location_id)
        || row.location_id.toLowerCase() !== locationId.toLowerCase() || row.product_type !== product
        || (row.status !== "draft" && row.status !== "verified") || !isCursorTimestamp(row.created_at)) return unavailable();
      rowsById.set(row.id.toLowerCase(), row);
    }
    if (page.nextCreatedAt !== null && isoTimestampMicros(rowsById.get(ids.at(-1)!)!.created_at)
      !== isoTimestampMicros(page.nextCreatedAt!)) return unavailable();

    return NextResponse.json({
      exports: ids.map((id) => {
        const row = rowsById.get(id)!;
        return mapRubberExportRow({
        ...(row as Record<string, any>),
        official_age_cutoff_at: row.age_cutoff_at,
        official_average_age_hours: row.average_age_hours,
        official_oldest_age_hours: row.oldest_age_hours,
        official_estimated_age_item_count: row.estimated_age_item_count,
        ...(agesByExport.get(id) ?? {}),
        age_calculated_at: agesByExport.get(id)?.calculated_at ?? null,
        has_work_transfer: linkedWorkTransferIds.has(id),
        });
      }),
      hasMore: Boolean(page.hasMore),
      nextCursor: page.hasMore && page.nextCreatedAt && page.nextId ? encodeCursor({
        version: 1, ...(product !== undefined && product !== "rubber" ? { productType: readPurchaseProduct(product) } : {}), ownerUserId: result.auth.sub, locationId, view,
        createdAt: page.nextCreatedAt, id: page.nextId,
      }) : null,
      permissions: {
        canVerify: canVerifyOrDelete,
        canDelete: canVerifyOrDelete,
      },
    }, {
      headers: { "Cache-Control": "private, no-store, max-age=0" },
    });
  } catch {
    return rubberExportErrorResponse("INTERNAL_ERROR");
  }
}

export async function POST(request: Request) {
  try {
    const result = await requireAuth(request);
    if (!result.ok) return result.response;
    const payload = await request.json().catch(() => null) as {
      locationId?: string;
      selectedReportItemIds?: string[];
    } | null;
    const selectedIds = payload?.selectedReportItemIds;
    if (
      !isUuid(payload?.locationId)
      || !Array.isArray(selectedIds)
      || selectedIds.length === 0
      || selectedIds.some((id) => !isUuid(id))
      || new Set(selectedIds).size !== selectedIds.length
    ) {
      return NextResponse.json({ error: "กรุณาเลือกบิลอย่างน้อย 1 ใบและห้ามเลือกซ้ำ" }, { status: 400 });
    }
    if (!canAccessRubberExports(result.auth, payload.locationId)) {
      return NextResponse.json({ error: "ไม่มีสิทธิ์สร้างรายการส่งออกของสาขานี้" }, { status: 403 });
    }

    const { data, error } = await result.supabase.rpc("create_rubber_export", {
      p_location_id: payload.locationId,
      p_selected_report_item_ids: selectedIds,
    });
    if (error) return rubberExportErrorResponse(error.message);
    return NextResponse.json(data, {
      status: 201,
      headers: { "Cache-Control": "private, no-store, max-age=0" },
    });
  } catch {
    return rubberExportErrorResponse("INTERNAL_ERROR");
  }
}
