import { NextResponse } from "next/server";
import { requireSystemManager } from "@/lib/server/auth";
import { isJsonObject, isUuid } from "@/lib/validation/primitives";
import { locationFscSettings, parseFscSettings } from "@/lib/rubber-bills/fsc-settings";
import { readBoundedUtf8Body } from "@/lib/server/bounded-utf8-body";

export const dynamic = "force-dynamic";
const headers = { "Cache-Control": "private, no-store, max-age=0" };
type Context = { params: Promise<{ locationId: string }> };
async function handle(request: Request, context: Context, save: boolean) {
  const auth = await requireSystemManager(request);
  if (!auth.ok) return auth.response;
  const { locationId } = await context.params;
  if (!isUuid(locationId)) return NextResponse.json({ error: "สาขาไม่ถูกต้อง" }, { status: 400, headers });
  const signal = AbortSignal.any([request.signal, AbortSignal.timeout(15_000)]);
  try {
    signal.throwIfAborted();
    if (!save) {
      const { data, error } = await auth.supabase.from("locations").select("show_fsc_coupon,fsc_coupon_revision,rubber_bill_mode,fsc_rate,fsc_notice")
        .eq("id", locationId).eq("is_active", true).abortSignal(signal).maybeSingle();
      signal.throwIfAborted();
      if (error) throw error;
      if (!data) return NextResponse.json({ error: "ไม่พบสาขา" }, { status: 404, headers });
      return NextResponse.json({ settings: locationFscSettings(data) }, { headers });
    }
    const inputBody = await readBoundedUtf8Body(request, 16384, signal);
    if (inputBody.status !== "ok") return NextResponse.json({ error: "ข้อมูลค่าตั้งไม่ถูกต้องหรือใหญ่เกินไป" }, { status: inputBody.status === "too_large" ? 413 : 400, headers });
    let body: unknown;
    try { body = JSON.parse(inputBody.text); } catch { body = null; }
    const input = parseFscSettings(body);
    if (!input || !isJsonObject(body) || Object.keys(body).some(key => !["enabled", "revision", "mode", "rate", "notice"].includes(key)))
      return NextResponse.json({ error: "ค่าตั้งคูปองไม่ถูกต้อง" }, { status: 400, headers });
    const { data, error } = await auth.supabase.rpc("save_fsc_coupon_settings", {
      p_location_id: locationId, p_enabled: input.enabled, p_revision: input.revision,
      ...(input.mode === undefined ? {} : { p_mode: input.mode }),
      ...(input.rate === undefined ? {} : { p_rate: input.rate }),
      ...(input.notice === undefined ? {} : { p_notice: input.notice }),
    }).abortSignal(signal);
    signal.throwIfAborted();
    if (error) {
      const status = error.code === "40001" ? 409 : error.code === "42501" ? 403 : error.code === "P0002" ? 404 : error.code === "22023" ? 400 : 503;
      return NextResponse.json({ error: status === 409 ? "ค่าตั้งเปลี่ยนแล้ว กรุณาอ่านค่าปัจจุบันก่อนบันทึกใหม่" : "บันทึกค่าตั้งคูปองไม่สำเร็จ" }, { status, headers });
    }
    const settings = parseFscSettings(data);
    if (!settings) throw new Error("Invalid FSC settings receipt");
    return NextResponse.json({ settings }, { headers });
  } catch { return NextResponse.json({ error: "โหลดหรือบันทึกค่าตั้งคูปองไม่สำเร็จ กรุณาอ่านค่าปัจจุบัน" }, { status: 503, headers }); }
}
export async function GET(request: Request, context: Context) { return handle(request, context, false); }
export async function PATCH(request: Request, context: Context) { return handle(request, context, true); }
