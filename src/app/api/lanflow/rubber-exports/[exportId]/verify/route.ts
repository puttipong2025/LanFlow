import { NextResponse } from "next/server";
import { hasSystemManagerAccess, requireAuth } from "@/lib/server/auth";
import {
  canAdministerRubberExports,
  isUuid,
  rubberExportErrorResponse,
} from "@/lib/server/rubber-export-response";

export const dynamic = "force-dynamic";

type RouteContext = { params: Promise<{ exportId: string }> };

export async function POST(request: Request, context: RouteContext) {
  try {
    const result = await requireAuth(request);
    if (!result.ok) return result.response;
    const { exportId } = await context.params;
    if (!isUuid(exportId)) {
      return NextResponse.json({ error: "รหัสรายการส่งออกไม่ถูกต้อง" }, { status: 400 });
    }
    if (!hasSystemManagerAccess(result.auth)) {
      const { data: scopedExport, error: scopeError } = await result.supabase
        .from("rubber_exports")
        .select("location_id")
        .eq("id", exportId)
        .maybeSingle();
      if (scopeError) return rubberExportErrorResponse(scopeError.message);
      if (!scopedExport || !canAdministerRubberExports(result.auth, scopedExport.location_id)) {
        return NextResponse.json(
          { error: "ไม่มีสิทธิ์ตรวจสอบรายการส่งออกของสาขานี้" },
          { status: 403 },
        );
      }
    }
    const payload = await request.json().catch(() => null) as {
      expenseDestination?: "branch" | "external" | "off_system";
      currentWeight?: number;
      workRate?: number;
      otherOperatingCost?: number;
      clientContractVersion?: number;
    } | null;
    if (
      payload?.expenseDestination !== "branch"
      && payload?.expenseDestination !== "external"
      && payload?.expenseDestination !== "off_system"
      && !(payload?.clientContractVersion === 1 && payload.expenseDestination == null)
    ) {
      return NextResponse.json({ error: "กรุณาเลือกปลายทางค่าใช้จ่าย" }, { status: 400 });
    }
    if (
      typeof payload.currentWeight !== "number"
      || !Number.isFinite(payload.currentWeight)
      || payload.currentWeight <= 0
      || typeof payload.workRate !== "number"
      || !Number.isFinite(payload.workRate)
      || payload.workRate < 0
      || typeof payload.otherOperatingCost !== "number"
      || !Number.isFinite(payload.otherOperatingCost)
      || payload.otherOperatingCost < 0
    ) {
      return NextResponse.json({ error: "กรุณากรอกน้ำหนักและค่าใช้จ่ายให้ถูกต้อง" }, { status: 400 });
    }

    const { data, error } = await result.supabase.rpc("verify_rubber_export_atomic", {
      p_export_id: exportId,
      p_current_weight: payload.currentWeight,
      p_work_rate: payload.workRate,
      p_other_operating_cost: payload.otherOperatingCost,
      p_expense_destination: payload.expenseDestination,
      ...(payload.clientContractVersion === 1 ? { p_client_contract_version: 1 } : {}),
    });
    if (error) return rubberExportErrorResponse(error.message);
    return NextResponse.json(data, {
      headers: { "Cache-Control": "private, no-store, max-age=0" },
    });
  } catch {
    return rubberExportErrorResponse("INTERNAL_ERROR");
  }
}

export async function DELETE(request: Request, context: RouteContext) {
  try {
    const result = await requireAuth(request);
    if (!result.ok) return result.response;
    const { exportId } = await context.params;
    if (!isUuid(exportId)) {
      return NextResponse.json({ error: "รหัสรายการส่งออกไม่ถูกต้อง" }, { status: 400 });
    }
    if (!hasSystemManagerAccess(result.auth)) {
      const { data: scopedExport, error: scopeError } = await result.supabase
        .from("rubber_exports")
        .select("location_id")
        .eq("id", exportId)
        .maybeSingle();
      if (scopeError) return rubberExportErrorResponse(scopeError.message);
      if (!scopedExport || !canAdministerRubberExports(result.auth, scopedExport.location_id)) {
        return NextResponse.json(
          { error: "ไม่มีสิทธิ์ตรวจสอบรายการส่งออกของสาขานี้" },
          { status: 403 },
        );
      }
    }

    const { data, error } = await result.supabase.rpc("revert_rubber_export_to_draft", {
      p_export_id: exportId,
    });
    if (error) return rubberExportErrorResponse(error.message);
    return NextResponse.json(data, {
      headers: { "Cache-Control": "private, no-store, max-age=0" },
    });
  } catch {
    return rubberExportErrorResponse("INTERNAL_ERROR");
  }
}
