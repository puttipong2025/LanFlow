import { isPurchasePayloadProduct, requestPurchaseProduct, type PurchaseProduct } from "@/lib/purchase-product";
import { NextRequest, NextResponse } from "next/server";
import { isoTimestampMicros, isPostgresText } from "@/lib/validation/primitives";
import { isPendingRubberApprovalIdentity } from "@/lib/rubber-bills/approval";

import { hasRubberApprovalAccess, hasSystemManagerAccess, requireAuth } from "@/lib/server/auth";
import {
  isValidRubberPriceAdjustmentTarget,
} from "@/lib/rubber-bills/calculations";
import {
  isIsoTimestamp,
  isJsonObject,
  isUuid,
} from "@/lib/server/management-route-error";

export const dynamic = "force-dynamic";

type Cursor = {
  version: 2;
  productType?: "rubber" | "cassava" | "dried_cassava";
  ownerUserId: string;
  locationId: string;
  mode: string;
  documentStatus: string;
  search: string;
  sortAt: string;
  workIdentity: string;
};

type FeedPayload = {
  rows: Array<Record<string, unknown>>;
  hasMore: boolean;
  nextSortAt: string | null;
  nextWorkIdentity: string | null;
};

function isApprovalReasonArray(value: unknown): value is string[] {
  return Array.isArray(value)
    && value.length > 0
    && value.every((reason) => (
      reason === "price" || reason === "time" || reason === "non_current_date" || reason === "currency_correction" || reason === "locked_correction"
    ))
    && new Set(value).size === value.length;
}

function isApprovalProposedSummary(value: unknown) {
  if (value === undefined || value === null) return true;
  return isJsonObject(value)
    && typeof value.customerName === "string"
    && typeof value.billDate === "string"
    && typeof value.billType === "string"
    && [
      value.netWeight,
      value.averagePrice,
      value.netRubberValue,
      value.deductionTotal,
      value.netTotal,
    ].every((amount) => typeof amount === "number" && Number.isFinite(amount));
}

const DISPLAY_TEXT_FIELDS = [
  "local_bill_no",
  "server_bill_no",
  "bill_no",
  "bill_date",
  "customer_name",
  "bill_type",
  "created_by_name",
  "created_by_phone",
  "approved_by_name",
  "approval_requested_by_name",
  "record_status",
  "report_lock_no",
  "source_export_no",
] as const;

const FEED_NUMBER_FIELDS = [
  "deduct_weight",
  "weight",
  "net_weight",
  "rubber_value",
  "net_rubber_value",
  "average_price",
  "deduction_total",
  "payable_before_rounding",
  "net_total",
  "acid_pack_count",
  "configured_price_snapshot",
  "price_adjustment_target",
  "approval_revision_no",
  "revision_no",
  "received_age_hours",
] as const;

const ITEM_NUMBER_FIELDS = [
  "weight_in",
  "weight_out",
  "net_weight",
  "price",
  "total",
  "quantity",
  "sequence_no",
] as const;

const RETIRED_APPROVAL_FIELDS = [
  "original_payload",
  "proposed_payload",
  "approval_original_summary",
] as const;

function hasSafeDisplayText(value: Record<string, unknown>) {
  return DISPLAY_TEXT_FIELDS.every((field) => (
    value[field] === undefined || value[field] === null || typeof value[field] === "string"
  ));
}

function hasSafeNumbers(value: Record<string, unknown>, fields: readonly string[]) {
  return fields.every((field) => (
    value[field] === undefined
    || value[field] === null
    || (typeof value[field] === "number" && Number.isFinite(value[field]))
  ));
}

function hasValidPriceAdjustmentTarget(value: unknown) {
  return value === undefined
    || value === null
    || isValidRubberPriceAdjustmentTarget(value);
}

function isFeedItem(value: unknown) {
  return isJsonObject(value)
    && ["id", "item_type", "description", "unit", "stock_product_id"].every((field) => (
      value[field] === undefined || value[field] === null || typeof value[field] === "string"
    ))
    && hasSafeNumbers(value, ITEM_NUMBER_FIELDS);
}

function hasExpectedDocumentStatus(value: Record<string, unknown>, documentStatus: string) {
  if (documentStatus === "any") return true;
  if (value.row_kind !== "bill") return false;
  if (documentStatus === "report_locked") {
    return typeof value.report_lock_no === "string" && value.report_lock_no.trim().length > 0;
  }
  if (documentStatus === "in_transfer") return isUuid(value.transfer_lock_id);
  return value.report_lock_no == null
    && value.transfer_lock_id == null
    && value.approval_pending === false;
}

function isFeedRow(
  value: unknown,
  expectedLocationId: string,
  product: PurchaseProduct,
  mode: string,
  documentStatus: string,
) {
  if (!isJsonObject(value)
      || !isUuid(value.id)
      || value.location_id !== expectedLocationId
      || !isPurchasePayloadProduct(value.product_type, product)
      || value.record_status !== "active"
      || !isIsoTimestamp(value.operational_sort_at)
      || RETIRED_APPROVAL_FIELDS.some((field) => (
        Object.prototype.hasOwnProperty.call(value, field)
      ))
      || (value.report_lock_no != null && (
        typeof value.report_lock_no !== "string" || value.report_lock_no.trim().length === 0
      ))
      || (value.transfer_lock_id != null && !isUuid(value.transfer_lock_id))
      || !hasSafeDisplayText(value)
      || !hasSafeNumbers(value, FEED_NUMBER_FIELDS)
      || !hasValidPriceAdjustmentTarget(value.price_adjustment_target)
      || !Array.isArray(value.items)
      || !value.items.every(isFeedItem)
      || !isApprovalProposedSummary(value.approval_proposed_summary)
      || !hasExpectedDocumentStatus(value, documentStatus)) {
    return false;
  }
  const expectedIdentity = value.row_kind === "bill"
    ? `bill:${value.id}`
    : value.row_kind === "approval_create"
      ? `approval:${value.id}`
      : null;
  if (expectedIdentity === null || value.work_identity !== expectedIdentity) return false;
  const hasValidPendingApproval = isPendingRubberApprovalIdentity(value)
    && isApprovalReasonArray(value.approval_reasons);
  if (mode === "pending_approval" && (
    !hasValidPendingApproval
    || (value.row_kind === "bill" && value.approval_proposed_summary == null)
  )) return false;
  if (mode === "unpriced" && (
    value.row_kind !== "bill"
    || !value.items.some((item) => (
      isJsonObject(item)
      && item.item_type === "weigh"
      && (item.price === undefined
        || item.price === null
        || (typeof item.price === "number" && item.price <= 0))
    ))
  )) return false;
  return hasValidPendingApproval || (value.row_kind === "bill" && value.approval_pending === false);
}

function hasExpectedFeedOrder(rows: Array<Record<string, unknown>>, mode: string, cursor: Cursor | null) {
  const ascending = mode === "unpriced" || mode === "pending_approval";
  let previousTime = cursor ? isoTimestampMicros(cursor.sortAt) : null;
  let previousIdentity = cursor?.workIdentity ?? "";
  return rows.every((row) => {
    const rowTime = isoTimestampMicros(row.operational_sort_at as string);
    const rowIdentity = row.work_identity as string;
    let isOrdered = true;
    if (previousTime !== null) {
      isOrdered = rowTime === previousTime
        ? (ascending ? rowIdentity > previousIdentity : rowIdentity < previousIdentity)
        : (ascending ? rowTime > previousTime : rowTime < previousTime);
    }
    previousTime = rowTime;
    previousIdentity = rowIdentity;
    return isOrdered;
  });
}

function isFeedPayload(
  value: unknown,
  expectedLocationId: string,
  product: PurchaseProduct,
  mode: string,
  documentStatus: string,
  cursor: Cursor | null,
  pageSize: number,
): value is FeedPayload {
  if (!isJsonObject(value)
      || !Array.isArray(value.rows)
      || value.rows.length > pageSize
      || !value.rows.every((row) => isFeedRow(row, expectedLocationId, product, mode, documentStatus))
      || !hasExpectedFeedOrder(value.rows, mode, cursor)
      || typeof value.hasMore !== "boolean") {
    return false;
  }
  const workIdentities = new Set<string>();
  const pendingRequests = new Set<string>();
  for (const row of value.rows) {
    const workIdentity = row.work_identity.toLowerCase();
    if (workIdentities.has(workIdentity)) return false;
    workIdentities.add(workIdentity);
    if (mode === "pending_approval") {
      const requestId = row.approval_request_id.toLowerCase();
      if (pendingRequests.has(requestId)) return false;
      pendingRequests.add(requestId);
    }
  }
  const hasNoCursor = value.nextSortAt === null && value.nextWorkIdentity === null;
  const hasValidCursor = isIsoTimestamp(value.nextSortAt)
    && typeof value.nextWorkIdentity === "string"
    && value.nextWorkIdentity.length > 0;
  if (!hasNoCursor && !hasValidCursor) return false;
  if (!value.hasMore) return true;
  const lastRow = value.rows.at(-1);
  return hasValidCursor
    && isJsonObject(lastRow)
    && lastRow.operational_sort_at === value.nextSortAt
    && lastRow.work_identity === value.nextWorkIdentity;
}

function isWorkIdentity(value: unknown): value is string {
  if (typeof value !== "string") return false;
  const [kind, id, extra] = value.split(":");
  return extra === undefined && (kind === "bill" || kind === "approval") && isUuid(id);
}

function decodeCursor(value: string): Cursor | null {
  try {
    const parsed = JSON.parse(Buffer.from(value, "base64url").toString("utf8")) as Cursor;
    return (parsed?.productType === undefined || (parsed.productType === "cassava" || parsed.productType === "dried_cassava")) && parsed?.version === 2
      && typeof parsed.ownerUserId === "string"
      && typeof parsed.locationId === "string"
      && typeof parsed.mode === "string"
      && typeof parsed.documentStatus === "string"
      && typeof parsed.search === "string"
      && isIsoTimestamp(parsed.sortAt)
      && isWorkIdentity(parsed.workIdentity)
      ? parsed : null;
  } catch {
    return null;
  }
}

function encodeCursor(cursor: Cursor) {
  return Buffer.from(JSON.stringify(cursor), "utf8").toString("base64url");
}

export async function GET(request: NextRequest) {
  try {
    return await getFeed(request);
  } catch {
    return NextResponse.json({ error: "โหลดรายการบิลยางไม่สำเร็จ กรุณาลองใหม่" }, {
      status: 503, headers: { "Cache-Control": "private, no-store, max-age=0" },
    });
  }
}

async function getFeed(request: NextRequest) {
  const result = await requireAuth(request);
  if (!result.ok) return result.response;

  const productType = requestPurchaseProduct(request);
  const params = request.nextUrl.searchParams;
  const rawLocationId = params.get("locationId") ?? "";
  const mode = params.get("mode") ?? "latest";
  const documentStatus = params.get("documentStatus") ?? "any";
  const search = (params.get("search") ?? "").trim().toLocaleLowerCase("th-TH");
  const limit = Number(params.get("limit") ?? 100);
  if (!isUuid(rawLocationId)) {
    return NextResponse.json({ error: "รหัสสาขาไม่ถูกต้อง" }, { status: 400 });
  }
  const locationId = rawLocationId.toLowerCase();
  if (!hasSystemManagerAccess(result.auth) && !result.auth.locationIds.includes(locationId)) {
    return NextResponse.json({ error: "ไม่มีสิทธิ์เข้าถึงสาขา" }, { status: 403 });
  }
  if (mode === "pending_approval" && !hasRubberApprovalAccess(result.auth)) {
    return NextResponse.json({ error: "ไม่มีสิทธิ์เข้าถึงงานอนุมัติ" }, { status: 403 });
  }
  if (!["latest", "unpriced", "pending_approval"].includes(mode)
    || !["any", "editable", "report_locked", "in_transfer"].includes(documentStatus)
    || search.length > 200 || !isPostgresText(search)
    || !Number.isInteger(limit) || limit < 1 || limit > 150) {
    return NextResponse.json({ error: "พารามิเตอร์รายการบิลยางไม่ถูกต้อง" }, { status: 400 });
  }

  const cursorValue = params.get("cursor");
  if ((cursorValue?.length ?? 0) > 4096) {
    return NextResponse.json({ error: "cursor ไม่ถูกต้อง", code: "INVALID_CURSOR" }, { status: 400 });
  }
  const cursor = cursorValue ? decodeCursor(cursorValue) : null;
  if (cursorValue && !cursor) {
    return NextResponse.json({ error: "cursor ไม่ถูกต้อง", code: "INVALID_CURSOR" }, { status: 400 });
  }
  if (cursor && (
    (cursor.productType ?? "rubber") !== productType
    || cursor.ownerUserId !== result.auth.sub
    || cursor.locationId !== locationId
    || cursor.mode !== mode
    || cursor.documentStatus !== documentStatus
    || cursor.search !== search
  )) {
    return NextResponse.json({ error: "cursor ไม่ตรงกับขอบเขตรายการ", code: "CURSOR_SCOPE_MISMATCH" }, { status: 400 });
  }

  const { data, error, status } = await result.supabase.rpc("get_rubber_bill_operational_feed_v2", {
    p_location_id: locationId,
    p_mode: mode,
    p_document_status: documentStatus,
    p_search: search,
    p_cursor_sort_at: cursor?.sortAt ?? null,
    p_cursor_work_identity: cursor?.workIdentity ?? null,
    p_page_size: limit,
  });
  if (error && (status === 0 || status === 502 || status === 503 || status === 504)) {
    return NextResponse.json({ error: "โหลดรายการบิลยางไม่สำเร็จ กรุณาลองใหม่" }, {
      status: 503, headers: { "Cache-Control": "private, no-store, max-age=0" },
    });
  }
  if (error) {
    console.error("Rubber Bill feed error", error.message);
    return NextResponse.json({ error: "โหลดรายการบิลยางไม่สำเร็จ" }, { status: 500 });
  }

  if (!isFeedPayload(data, locationId, productType, mode, documentStatus, cursor, limit)) {
    return NextResponse.json(
      { error: "ระบบไม่ตอบกลับรายการบิลยางตามรูปแบบที่กำหนด" },
      { status: 500 },
    );
  }
  const payload = data;
  const rows = payload.rows;
  const nextCursor = payload.hasMore && payload.nextSortAt && payload.nextWorkIdentity
    ? encodeCursor({
      version: 2,
      ...(productType !== "rubber" ? { productType } : {}),
      ownerUserId: result.auth.sub,
      locationId,
      mode,
      documentStatus,
      search,
      sortAt: payload.nextSortAt,
      workIdentity: payload.nextWorkIdentity,
    })
    : null;

  return NextResponse.json({ rows, hasMore: payload.hasMore, nextCursor });
}
