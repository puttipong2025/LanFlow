import { NextRequest, NextResponse } from "next/server";
import { requestPurchaseProduct } from "@/lib/purchase-product";

import { requireAuth, requireRole } from "@/lib/server/auth";
import {
  isUuid,
  isJsonObject,
  managementAuthFailure,
  managementErrorResponse,
} from "@/lib/server/management-route-error";
import { isEffectiveRubberApprovalSettings } from "@/lib/server/rubber-approval-groups";

const MALFORMED_SETTINGS_MESSAGE = "ระบบไม่ตอบกลับการตั้งค่าตามรูปแบบที่กำหนด";

function locationIdFrom(request: NextRequest) {
  const locationId = request.nextUrl.searchParams.get("locationId");
  return isUuid(locationId) ? locationId.toLowerCase() : null;
}

export async function GET(request: NextRequest) {
  try {
    const authCheck = await requireAuth(request);
    if (!authCheck.ok) return managementAuthFailure(authCheck.response);

    const locationId = locationIdFrom(request);
    if (!locationId) {
      return NextResponse.json({ errorMessage: "ต้องระบุสาขา" }, { status: 400 });
    }
    const { data, error } = await authCheck.supabase.rpc(
      "get_effective_rubber_approval_settings",
      { p_location_id: locationId },
    );
    if (error) return managementErrorResponse(error, "โหลดการตั้งค่าไม่สำเร็จ");
    const product = requestPurchaseProduct(request);
    if (product !== "rubber") {
      const capability = authCheck.purchaseCapability;
      if (!capability) {
        return NextResponse.json({ errorMessage: "ระบบหัวมันยังไม่พร้อม กรุณาโหลดใหม่หลังอัปเดตระบบ" }, { status: 503 });
      }
      if (!(product === "dried_cassava" ? capability.driedCassavaReady : capability.cassavaReady)) return NextResponse.json({ errorMessage: `กรุณาตั้งค่าราคา${product === "dried_cassava" ? "มันแห้ง" : "หัวมัน"}ก่อนสร้างบิล` }, { status: 409 });
    }
    if (!isEffectiveRubberApprovalSettings(data, locationId)) {
      return NextResponse.json({ errorMessage: MALFORMED_SETTINGS_MESSAGE }, { status: 500 });
    }
    return NextResponse.json(data);
  } catch {
    return NextResponse.json({ errorMessage: "ระบบตั้งค่าบิลยางไม่พร้อมใช้งาน กรุณาลองอีกครั้ง" }, {
      status: 503, headers: { "Cache-Control": "private, no-store" },
    });
  }
}

export async function PUT(request: NextRequest) {
  try {
    const authCheck = await requireRole(request, ["super_admin"]);
    if (!authCheck.ok) return managementAuthFailure(authCheck.response);

    const locationId = locationIdFrom(request);
    if (!locationId) {
      return NextResponse.json({ errorMessage: "ต้องระบุสาขา" }, { status: 400 });
    }
    let body: unknown;
    try {
      body = await request.json();
    } catch {
      return NextResponse.json({ errorMessage: "ต้องระบุกฎวันที่บิล" }, { status: 400 });
    }
    if (!isJsonObject(body) || typeof body.nonCurrentDateRequiresApproval !== "boolean") {
      return NextResponse.json({ errorMessage: "ต้องระบุกฎวันที่บิล" }, { status: 400 });
    }
    const current = await authCheck.supabase.rpc("get_effective_rubber_approval_settings", {
      p_location_id: locationId,
    });
    if (current.error) {
      return managementErrorResponse(current.error, "โหลดการตั้งค่าก่อนบันทึกไม่สำเร็จ");
    }
    if (!isEffectiveRubberApprovalSettings(current.data, locationId)) {
      return NextResponse.json({ errorMessage: MALFORMED_SETTINGS_MESSAGE }, { status: 500 });
    }

    const saved = await authCheck.supabase.rpc("save_rubber_bill_date_approval_setting", {
      p_non_current_date_requires_approval: body.nonCurrentDateRequiresApproval,
    });
    if (saved.error) return managementErrorResponse(saved.error, "บันทึกการตั้งค่าไม่สำเร็จ");
    if (saved.data !== body.nonCurrentDateRequiresApproval) {
      return NextResponse.json({ errorMessage: MALFORMED_SETTINGS_MESSAGE }, { status: 500 });
    }

    const effective = await authCheck.supabase.rpc("get_effective_rubber_approval_settings", {
      p_location_id: locationId,
    });
    if (effective.error) {
      return managementErrorResponse(effective.error, "โหลดการตั้งค่าหลังบันทึกไม่สำเร็จ");
    }
    if (!isEffectiveRubberApprovalSettings(
      effective.data,
      locationId,
      body.nonCurrentDateRequiresApproval,
    )) {
      return NextResponse.json({ errorMessage: MALFORMED_SETTINGS_MESSAGE }, { status: 500 });
    }
    return NextResponse.json(effective.data);
  } catch {
    return NextResponse.json({ errorMessage: "ระบบตั้งค่าบิลยางไม่พร้อมใช้งาน กรุณาลองอีกครั้ง" }, {
      status: 503, headers: { "Cache-Control": "private, no-store" },
    });
  }
}
