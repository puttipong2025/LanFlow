import { NextRequest, NextResponse } from "next/server";
import { requireRole } from "@/lib/server/auth";
import { isJsonObject, managementAuthFailure, managementErrorResponse } from "@/lib/server/management-route-error";
import { isSelfNameUpdateResult, parseProfileName } from "@/lib/admin-profile-name";

export async function PATCH(request: NextRequest) {
  try {
    const result = await requireRole(request, ["super_admin"]);
    if (!result.ok) return managementAuthFailure(result.response);
    const body: unknown = await request.json();
    const name = isJsonObject(body) ? parseProfileName(body.name) : null;
    if (!name || !isJsonObject(body) || Object.keys(body).some(key => key !== "name")) {
      return NextResponse.json({ errorMessage: "ข้อมูลชื่อไม่ถูกต้อง" }, { status: 400 });
    }
    const { data, error } = await result.supabase.rpc("update_super_admin_self_name", { p_name: name });
    if (error) return managementErrorResponse(error, "บันทึกชื่อไม่สำเร็จ");
    if (!isSelfNameUpdateResult(data, result.auth.sub, name)) {
      throw new Error("Invalid name acknowledgement");
    }
    return NextResponse.json(data, { headers: { "Cache-Control": "private, no-store" } });
  } catch (error) {
    return NextResponse.json({ errorMessage: "บันทึกชื่อไม่สำเร็จ" }, {
      status: error instanceof SyntaxError ? 400 : 503, headers: { "Cache-Control": "private, no-store" },
    });
  }
}
