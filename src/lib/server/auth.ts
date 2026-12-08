import type { SupabaseClient } from "@supabase/supabase-js";
import { NextResponse } from "next/server";
import type { AppRole } from "@/types";
import {
  type AuthAccessFailure,
  classifyAuthAccessFailure,
  classifyAuthClaimsFailure,
  summarizeUpstreamError,
} from "@/lib/server/auth-access-failure";
import { createSupabaseRequestClient, parseBearerToken } from "@/lib/supabase/server";
import { deriveEffectiveCapabilities } from "@/lib/permissions";
import { smsError } from "@/lib/server/sms-otp";
import { isPurchaseProduct } from "@/lib/purchase-product";
import { isJsonObject } from "@/lib/validation/primitives";

export type AuthTokenPayload = {
  sub: string;
  phone: string;
  name: string;
  role: AppRole;
  locationIds: string[];
  primaryLocationId: string | null;
  canAccessSystemManager: boolean;
  canAccessMoneyTransfer: boolean;
  canManageTimePayroll: boolean;
  canManageRubberExports: boolean;
  canApproveRubberBills?: boolean;
  canManageMasterData?: boolean;
};

type AuthSuccess = {
  ok: true;
  auth: AuthTokenPayload;
  supabase: SupabaseClient;
  purchaseCapability?: { version: 1; cassavaReady: boolean; driedCassavaReady?: boolean };
};

type AuthFailure = {
  ok: false;
  response: NextResponse;
};

export type AuthResult = AuthSuccess | AuthFailure;

type RequireAuthOptions = {
  allowUserLanflow?: boolean;
};

function authFailureResponse(failure: AuthAccessFailure) {
  return NextResponse.json(
    { error: failure.message },
    {
      status: failure.status,
      headers: failure.status === 503
        ? {
            "Cache-Control": "private, no-store, max-age=0",
            "Retry-After": "3",
          }
        : undefined,
    },
  );
}

export async function requireAuth(
  request?: Request,
  options: RequireAuthOptions = {},
): Promise<AuthResult> {
  const product = request?.headers.get("X-Lanflow-Product");
  if (product !== undefined && product !== null && !isPurchaseProduct(product)) {
    return { ok: false, response: NextResponse.json({ error: "ชนิดสินค้าไม่ถูกต้อง" }, { status: 400 }) };
  }
  const bearerToken = parseBearerToken(request);
  if (bearerToken === null) {
    return {
      ok: false,
      response: authFailureResponse({ status: 401, message: "ไม่ได้เข้าสู่ระบบ หรือ session หมดอายุ" }),
    };
  }
  try {
    const supabase = await createSupabaseRequestClient(request);
    const { data: claimsData, error: claimsError } = await supabase.auth.getClaims(bearerToken);
    const userId = claimsData?.claims?.sub;

    const claimsFailure = classifyAuthClaimsFailure({
      claimsError,
      hasUserId: typeof userId === "string",
    });
    if (claimsFailure) {
      if (claimsFailure.status === 503) {
        console.error("Auth claims unavailable", summarizeUpstreamError(claimsError));
      }
      return {
        ok: false,
        response: authFailureResponse(claimsFailure),
      };
    }

    const smsStatus = await supabase.rpc("sms_login_status");
    if (smsStatus.error || typeof smsStatus.data?.status !== "string") {
      return { ok: false, response: smsError("UNAVAILABLE", 503) };
    }
    if (smsStatus.data.status === "SIGNED_OUT") {
      return { ok: false, response: smsError("FORBIDDEN", 403) };
    }
    if (smsStatus.data.status !== "READY") {
      return { ok: false, response: smsError(smsStatus.data.status, 401) };
    }
    const [{ data: profile, error: profileError }, { data: locationScope, error: locationScopeError }] =
      await Promise.all([
        supabase
          .from("profiles")
          .select("id, phone, name, role, is_active, can_access_super_admin_features, can_access_money_transfer, can_manage_time_payroll, can_manage_rubber_exports, can_approve_rubber_bills, can_manage_master_data")
          .eq("id", userId)
          .maybeSingle(),
        supabase.rpc("get_my_effective_active_location_scope")
      ]);

    const accessFailure = classifyAuthAccessFailure({
      hasProfile: Boolean(profile),
      isActive: profile?.is_active === true,
      locationScopeError,
      profileError,
    });
    if (accessFailure) {
      if (accessFailure.status === 503) {
        console.error("Auth profile lookup unavailable", {
          locationScope: summarizeUpstreamError(locationScopeError),
          profile: summarizeUpstreamError(profileError),
        });
      }
      return {
        ok: false,
        response: authFailureResponse(accessFailure),
      };
    }
    const activeProfile = profile!;
    const activeLocationScope = (locationScope ?? []) as Array<{
      location_id: string;
      is_primary: boolean;
    }>;

    const pathname = request ? new URL(request.url).pathname : "";
    if (
      activeProfile.role === "user"
      && pathname.startsWith("/api/lanflow")
      && options.allowUserLanflow !== true
    ) {
      return {
        ok: false,
        response: NextResponse.json({ error: "ไม่มีสิทธิ์เข้าถึง" }, { status: 403 }),
      };
    }

    let purchaseCapability: AuthSuccess["purchaseCapability"];
    if (product === "cassava" || product === "dried_cassava") {
      const check = await supabase.rpc("get_purchase_product_capabilities");
      if (check.error || !isJsonObject(check.data) || check.data.version !== 1 || typeof check.data.cassavaReady !== "boolean"
        || (product === "dried_cassava" && (typeof check.data.driedCassavaReady !== "boolean" || !Array.isArray(check.data.products) || !check.data.products.includes(product)))) {
        return { ok: false, response: authFailureResponse({ status: 503, message: `ระบบ${product === "dried_cassava" ? "มันแห้ง" : "หัวมัน"}ยังไม่พร้อม กรุณาโหลดใหม่หลังอัปเดตระบบ` }) };
      }
      purchaseCapability = { version: 1, cassavaReady: check.data.cassavaReady,
        ...(typeof check.data.driedCassavaReady === "boolean" ? { driedCassavaReady: check.data.driedCassavaReady } : {}) };
    }
    const capabilities = deriveEffectiveCapabilities({
      role: activeProfile.role as AppRole,
      canAccessSystemManager: activeProfile.can_access_super_admin_features === true,
      canAccessMoneyTransfer: activeProfile.can_access_money_transfer === true,
      canManageTimePayroll: activeProfile.can_manage_time_payroll === true,
      canManageRubberExports: activeProfile.can_manage_rubber_exports === true,
      canApproveRubberBills: activeProfile.can_approve_rubber_bills === true,
      canManageMasterData: activeProfile.can_manage_master_data === true,
    });

    return {
      ok: true,
      auth: {
        sub: activeProfile.id,
        phone: activeProfile.phone,
        name: activeProfile.name,
        role: activeProfile.role as AppRole,
        locationIds: activeLocationScope.map((item) => item.location_id),
        primaryLocationId:
          activeLocationScope.find((item) => item.is_primary)?.location_id ?? null,
        canAccessSystemManager: capabilities.canManageSystem,
        canAccessMoneyTransfer: capabilities.canUseMoneyTransfer,
        canManageTimePayroll: capabilities.canManageTimePayroll,
        canManageRubberExports: capabilities.canManageRubberExports,
        canApproveRubberBills: capabilities.canApproveRubberBills,
        canManageMasterData: capabilities.canManageMasterData,
      },
      supabase,
      ...(purchaseCapability ? { purchaseCapability } : {}),
    };
  } catch (error) {
    console.error("Auth access unavailable", summarizeUpstreamError(error));
    return {
      ok: false,
      response: authFailureResponse({
        message: "ระบบยืนยันสิทธิ์ชั่วคราวไม่พร้อมใช้งาน",
        status: 503,
      }),
    };
  }
}

export function hasSystemManagerAccess(auth: AuthTokenPayload) {
  return deriveEffectiveCapabilities(auth).canManageSystem;
}

export function hasRubberApprovalAccess(auth: AuthTokenPayload) {
  return deriveEffectiveCapabilities(auth).canApproveRubberBills;
}

export async function requireRubberApprover(request: Request): Promise<AuthResult> {
  const result = await requireAuth(request);
  if (!result.ok) return result;
  if (!hasRubberApprovalAccess(result.auth)) {
    return { ok: false, response: NextResponse.json({ error: "ไม่มีสิทธิ์อนุมัติบิลยาง" }, { status: 403 }) };
  }
  return result;
}

export async function requireSystemManager(request: Request): Promise<AuthResult> {
  const result = await requireAuth(request);
  if (!result.ok) return result;

  if (!hasSystemManagerAccess(result.auth)) {
    return {
      ok: false,
      response: NextResponse.json(
        { error: "ไม่มีสิทธิ์เข้าถึง" },
        { status: 403 }
      )
    };
  }

  return result;
}

export async function requireRoleOrSystemManager(
  request: Request,
  roles: AppRole[]
): Promise<AuthResult> {
  const result = await requireAuth(request);
  if (!result.ok) return result;

  if (!roles.includes(result.auth.role) && !hasSystemManagerAccess(result.auth)) {
    return {
      ok: false,
      response: NextResponse.json(
        { error: "ไม่มีสิทธิ์เข้าถึง" },
        { status: 403 }
      )
    };
  }

  return result;
}

export async function requireRole(
  request: Request,
  roles: AppRole[]
): Promise<AuthResult> {
  const result = await requireAuth(request);
  if (!result.ok) return result;

  if (!roles.includes(result.auth.role)) {
    return {
      ok: false,
      response: NextResponse.json(
        { error: "ไม่มีสิทธิ์เข้าถึง" },
        { status: 403 }
      )
    };
  }

  return result;
}

export async function requireCurrentSessionActive(supabase: SupabaseClient) {
  let data: unknown;
  let error: unknown;
  try {
    const result = await supabase.rpc("is_current_auth_session_active");
    data = result.data;
    error = result.error;
  } catch (cause) {
    error = cause;
  }
  if (error) {
    console.error("Auth session lookup unavailable", summarizeUpstreamError(error));
    return NextResponse.json(
      { error: "ไม่สามารถตรวจสอบ session ได้ กรุณาลองใหม่" },
      {
        status: 503,
        headers: {
          "Cache-Control": "private, no-store, max-age=0",
          "Retry-After": "3",
        },
      },
    );
  }
  if (data !== true) {
    return NextResponse.json(
      { error: "session นี้ถูกยกเลิกแล้ว กรุณาเข้าสู่ระบบใหม่" },
      {
        status: 401,
        headers: { "Cache-Control": "private, no-store, max-age=0" },
      },
    );
  }
  return null;
}
