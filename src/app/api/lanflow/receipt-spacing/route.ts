import { NextResponse } from "next/server";
import { requireAuth, requireSystemManager } from "@/lib/server/auth";
import { parseReceiptSpacing } from "@/lib/rubber-bills/receipt-spacing-settings";
import { readBoundedUtf8Body } from "@/lib/server/bounded-utf8-body";

export const dynamic = "force-dynamic";
const headers = { "Cache-Control": "private, no-store, max-age=0" };
export async function GET(request: Request) { return handle(request, false); }
export async function PUT(request: Request) { return handle(request, true); }
async function handle(request: Request, save: boolean) {
  const auth = await (save ? requireSystemManager(request) : requireAuth(request));
  if (!auth.ok) return auth.response;
  const signal = AbortSignal.any([request.signal, AbortSignal.timeout(15_000)]);
  try {
    signal.throwIfAborted();
    let input = null;
    if (save) {
      const body = await readBoundedUtf8Body(request, 1024, signal);
      if (body.status === "ok") {
        try { input = parseReceiptSpacing(JSON.parse(body.text)); } catch { /* Invalid JSON. */ }
      }
      if (!input) return NextResponse.json({ error: "กรอกจำนวนเต็ม 10–50 มม." }, { status: 400, headers });
    }
    const { data, error } = await auth.supabase.rpc(save ? "save_receipt_spacing" : "get_receipt_spacing",
      input ? { p_spacing_mm: input.spacingMm, p_revision: input.revision } : {}).abortSignal(signal);
    signal.throwIfAborted();
    if (error) {
      const status = error.code === "40001" ? 409 : error.code === "42501" ? 403 : error.code === "22023" ? 400 : 503;
      return NextResponse.json({ error: status === 409 ? "ค่าตั้งเปลี่ยนแล้ว กรุณาอ่านค่าปัจจุบัน" : "อ่านหรือบันทึกระยะห่างไม่สำเร็จ" }, { status, headers });
    }
    const settings = parseReceiptSpacing(data);
    if (!settings) throw new Error("Invalid spacing receipt");
    return NextResponse.json({ settings }, { headers });
  } catch {
    return NextResponse.json({ error: "ยังยืนยันค่าระยะห่างไม่ได้ กรุณาลองอ่านใหม่" }, { status: 503, headers });
  }
}
