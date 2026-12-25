import { NextResponse } from "next/server";
import { requireSystemManager } from "@/lib/server/auth";
import { readBoundedUtf8Body } from "@/lib/server/bounded-utf8-body";
import { parseBranchSettingsState, parseGroupCommand } from "@/lib/lanflow/branch-settings-groups";
import { isUuid } from "@/lib/validation/primitives";

export const dynamic = "force-dynamic";
const headers = { "Cache-Control": "private, no-store, max-age=0" };
const failure = (status: number, error: string) => NextResponse.json({ error }, { status, headers });
async function handle(request: Request, save: boolean) {
  const auth = await requireSystemManager(request);
  if (!auth.ok) return auth.response;
  const signal = AbortSignal.any([request.signal, AbortSignal.timeout(15_000)]);
  try {
    const requestId = new URL(request.url).searchParams.get("requestId")?.toLowerCase() ?? null;
    if (!save && requestId !== null) {
      if (!isUuid(requestId)) return failure(400, "รหัสคำสั่งไม่ถูกต้อง");
      const { data, error } = await auth.supabase.rpc("get_branch_settings_group_command", { p_request_id: requestId }).abortSignal(signal);
      signal.throwIfAborted();
      if (error) return failure(error.code === "42501" ? 403 : 503, "ตรวจผลคำสั่งไม่สำเร็จ");
      if (data !== null && (data.requestId !== requestId || !parseBranchSettingsState(data.state))) throw Error("Invalid command receipt");
      return NextResponse.json({ receipt: data }, { headers });
    }
    let command;
    if (save) {
      const body = await readBoundedUtf8Body(request, 256 * 1024, signal);
      if (body.status !== "ok") return failure(body.status === "too_large" ? 413 : 400, "ข้อมูลกลุ่มไม่ถูกต้องหรือใหญ่เกินไป");
      try { command = parseGroupCommand(JSON.parse(body.text)); } catch { command = null; }
      if (!command) return failure(400, "กรุณาตรวจสมาชิกและค่าตั้งกลุ่ม");
    }
    const { data, error } = await auth.supabase.rpc(save ? "save_branch_settings_group" : "get_branch_settings_groups", command ? { p_command: command } : {}).abortSignal(signal);
    signal.throwIfAborted();
    if (error) {
      const status = error.code === "40001" ? 409 : error.code === "42501" ? 403 : error.code === "P0002" ? 404 : error.code === "22023" ? 400 : 503;
      return failure(status, status === 409 ? "กลุ่มหรือค่าตั้งสาขาเปลี่ยนแล้ว กรุณาโหลดค่าปัจจุบันและตรวจอีกครั้ง" : status === 403 ? "ไม่มีสิทธิ์จัดการกลุ่มตั้งค่าสาขา" : status === 404 ? "ไม่พบกลุ่มหรือสาขาที่เลือก" : status === 400 ? "สมาชิกหรือค่าตั้งกลุ่มไม่ถูกต้อง" : "ยังยืนยันผลบันทึกกลุ่มไม่ได้ กรุณาตรวจสถานะก่อนลองใหม่");
    }
    if (!parseBranchSettingsState(save ? data?.state : data) || save && data?.requestId !== command?.requestId) throw Error("Invalid group receipt");
    return NextResponse.json(data, { headers });
  } catch { return failure(503, "โหลดหรือบันทึกกลุ่มไม่สำเร็จ กรุณาตรวจสถานะก่อนลองใหม่"); }
}
export const GET = (request: Request) => handle(request, false);
export const POST = (request: Request) => handle(request, true);
