import { NextRequest, NextResponse } from "next/server";
import { requireSystemManager } from "@/lib/server/auth";
import { isIsoTimestamp, isUuid, managementAuthFailure } from "@/lib/server/management-route-error";
import { isApproverHistory } from "@/lib/rubber-bills/approver-history";
export const dynamic = "force-dynamic";
const headers = { "Cache-Control": "private, no-store" };
const fail = (error: string, status: number) => NextResponse.json({ error }, { status, headers });
export async function GET(request: NextRequest) {
  try {
    const auth = await requireSystemManager(request);
    if (!auth.ok) return managementAuthFailure(auth.response);
    const p = request.nextUrl.searchParams, raw = p.get("page") ?? "1", page = Number(raw);
    const actor = p.get("actor"), location = p.get("locationId"), date = p.get("date"), action = p.get("action") ?? "all", search = p.get("search") ?? "";
    if (!/^[1-9]\d*$/.test(raw) || !Number.isSafeInteger(page) || page > 1000000
        || (actor !== null && !isUuid(actor)) || (location !== null && !isUuid(location))
        || (date !== null && (!/^\d{4}-\d{2}-\d{2}$/.test(date) || !isIsoTimestamp(`${date}T00:00:00Z`)))
        || !["all", "create", "update", "delete"].includes(action) || search.length > 100 || search.includes("\0")) return fail("ตัวกรองไม่ถูกต้อง", 400);
    const { data, error } = await auth.supabase.rpc("get_rubber_approver_history", {
      p_page: page, p_actor: actor, p_location_id: location, p_date: date, p_action: action, p_search: search,
    });
    if (error) return fail(error.code === "42501" ? "ไม่มีสิทธิ์ดูประวัติ" : error.code === "22023" ? "ตัวกรองอยู่นอกช่วงเก็บประวัติ" : "โหลดประวัติไม่สำเร็จ", error.code === "42501" ? 403 : error.code === "22023" ? 400 : 500);
    if (!isApproverHistory(data) || (actor !== null && data.actor !== null && data.actor.id !== actor.toLowerCase())) return fail("ข้อมูลประวัติไม่ถูกต้อง", 500);
    return NextResponse.json(data, { headers });
  } catch { return fail("โหลดประวัติไม่สำเร็จ กรุณาลองใหม่", 503); }
}
