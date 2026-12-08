import { NextRequest, NextResponse } from "next/server";
import { requireSystemManager } from "@/lib/server/auth";
import { isJsonObject, isUuid } from "@/lib/server/management-route-error";
import { readBoundedUtf8Body } from "@/lib/server/bounded-utf8-body";

const reply = (body: Record<string, unknown>, status = 200) => NextResponse.json(body, {
  status, headers: { "Cache-Control": "private, no-store" },
});

export async function PATCH(request: NextRequest, { params }: { params: Promise<{ id: string }> }) {
  try {
    const manager = await requireSystemManager(request);
    if (!manager.ok) return manager.response;
    const id = (await params).id;
    if (!isUuid(id)) return reply({ error: "รหัสพนักงานไม่ถูกต้อง" }, 400);
    const input = await readBoundedUtf8Body(request, 1024);
    if (input.status === "too_large") return reply({ error: "ข้อมูลคำขอมีขนาดใหญ่เกินไป" }, 413);
    if (input.status !== "ok") return reply({ error: "รูปแบบข้อความไม่ถูกต้อง" }, 400);
    let body: unknown;
    try { body = JSON.parse(input.text); }
    catch { return reply({ error: "ข้อมูลสิทธิ์ไม่ถูกต้อง" }, 400); }
    if (!isJsonObject(body) || typeof body.canManageMasterData !== "boolean") {
      return reply({ error: "ข้อมูลสิทธิ์ไม่ถูกต้อง" }, 400);
    }
    const { data, error } = await manager.supabase.rpc("set_master_data_access", {
      p_user: id, p_enabled: body.canManageMasterData,
    });
    if (error) {
      if (error.code === "42501") return reply({ error: "ไม่มีสิทธิ์เปลี่ยนสิทธิ์จัดการข้อมูล" }, 403);
      if (error.code === "22023") return reply({ error: "ต้องเป็น Admin ที่ใช้งานอยู่และไม่ใช่ System Manager" }, 400);
      return reply({ error: "บันทึกสิทธิ์จัดการข้อมูลไม่สำเร็จ" }, 500);
    }
    if (data !== body.canManageMasterData) return reply({ error: "ระบบไม่ยืนยันผลเปลี่ยนสิทธิ์" }, 503);
    return reply({ success: true, canManageMasterData: data });
  } catch {
    return reply({ error: "บันทึกสิทธิ์จัดการข้อมูลไม่สำเร็จ" }, 503);
  }
}
