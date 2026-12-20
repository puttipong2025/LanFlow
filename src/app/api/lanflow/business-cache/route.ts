import { NextResponse } from "next/server";
import { requireAuth } from "@/lib/server/auth";
import { readBoundedUtf8Body } from "@/lib/server/bounded-utf8-body";
import { isJsonObject, isNonNegativePostgresInteger, isUuid } from "@/lib/validation/primitives";
import { BUSINESS_CACHE_PROTOCOL, BUSINESS_CACHE_VERSIONS } from "@/lib/business-cache/protocol";
import { mapRubberBillFeedRow } from "@/lib/rubber-bills/map-feed-row";
import { buildRubberBillReceiptModel } from "@/components/rubber-bills/bill-display";
import { isBusinessCacheSettings } from "@/lib/business-cache/settings";

export const dynamic = "force-dynamic";
const reply = (data: unknown, status = 200) => NextResponse.json(data, { status, headers: { "Cache-Control": "private, no-store" } });
const MAX_BATCH_IDS = 100;
const MAX_BATCH_BYTES = 8 * 1024;

export async function GET(request: Request) {
  try {
    const auth = await requireAuth(request);
    if (!auth.ok) return auth.response;
    const locationId = new URL(request.url).searchParams.get("locationId")?.toLowerCase();
    if (!isUuid(locationId) || !auth.auth.locationIds.includes(locationId)) return reply({ error: "ไม่มีสิทธิ์ในสาขานี้" }, 403);
    const { data, error } = await auth.supabase.rpc("get_business_cache_settings");
    if (error?.code === "42501") return reply({ error: "ไม่มีสิทธิ์เข้าถึงการตั้งค่าแคช" }, 403);
    if (error || !isBusinessCacheSettings(data)) return reply({ error: "อ่านรอบตรวจแคชไม่สำเร็จ" }, 503);
    return reply({ protocol: BUSINESS_CACHE_PROTOCOL, versions: BUSINESS_CACHE_VERSIONS, settings: data });
  } catch { return reply({ error: "อ่านเวอร์ชันแคชไม่สำเร็จ" }, 503); }
}

export async function POST(request: Request) {
  try {
    const auth = await requireAuth(request);
    if (!auth.ok) return auth.response;
    const input = await readBoundedUtf8Body(request, MAX_BATCH_BYTES);
    if (input.status === "too_large") return reply({ error: "ข้อมูลตรวจแคชมีขนาดใหญ่เกินไป" }, 413);
    let body: unknown;
    try { body = input.status === "ok" ? JSON.parse(input.text) : null; } catch { body = null; }
    if (!isJsonObject(body) || !isUuid(body.locationId) || !Array.isArray(body.ids)
      || body.ids.length > MAX_BATCH_IDS || !body.ids.every(isUuid)) return reply({ error: "ข้อมูลอ้างอิงไม่ถูกต้อง" }, 400);
    const locationId = body.locationId.toLowerCase();
    const ids = body.ids.map(id => id.toLowerCase());
    const requestedIds = new Set(ids);
    if (requestedIds.size !== ids.length) return reply({ error: "ข้อมูลอ้างอิงซ้ำ" }, 400);
    if (!auth.auth.locationIds.includes(locationId)) return reply({ error: "ไม่มีสิทธิ์ในสาขานี้" }, 403);
    if (!ids.length) return reply({ checks: [] });
    // RPC checks live branch/role/browser-session scope in one statement, just as
    // the operational feed does. Private OCR provenance never leaves the RPC.
    const { data, error } = await auth.supabase.rpc("get_rubber_bill_cache_rows", {
      p_location_id: locationId, p_bill_ids: ids,
    });
    if (error?.code === "42501") return reply({ error: "ไม่มีสิทธิ์ตรวจแคชของสาขานี้" }, 403);
    if (error || !Array.isArray(data)) {
      console.error("Business receipt cache read failed", error?.code, error?.message);
      return reply({ error: "ตรวจสถานะบิลไม่สำเร็จ" }, 503);
    }
    const rowsById = new Map<string, Record<string, unknown>>();
    for (const row of data) {
      if (!isJsonObject(row) || !isUuid(row.id) || !requestedIds.has(row.id)
        || rowsById.has(row.id) || row.location_id !== locationId || !isNonNegativePostgresInteger(row.revision_no)) {
        return reply({ error: "ข้อมูลสถานะบิลไม่ตรงกับรายการที่ขอ" }, 503);
      }
      rowsById.set(row.id, row);
    }
    const checks = ids.map(id => {
      const row = rowsById.get(id);
      if (!row) return { billId: id, state: "unknown" };
      if (row.record_status === "deleted") return { billId: id, state: "deleted", revisionNo: row.revision_no };
      if (row.record_status !== "active") return { billId: id, state: "unknown" };
      const bill = mapRubberBillFeedRow(row);
      return { billId: id, state: "active", snapshot: { billId: id, locationId,
        serverBillNo: bill.serverBillNo, serverReceivedAt: bill.serverReceivedAt ?? bill.serverCreatedAt,
        revisionNo: bill.revisionNo, bill, receipt: buildRubberBillReceiptModel(bill) } };
    });
    return reply({ checks });
  } catch (error) {
    console.error("Business receipt cache read failed", error instanceof Error ? error.message : "unknown");
    return reply({ error: "ตรวจสถานะบิลไม่สำเร็จ" }, 503);
  }
}
