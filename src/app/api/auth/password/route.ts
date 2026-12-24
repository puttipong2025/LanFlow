import { weakPasswordMessage } from "@/lib/server/weak-password";
import { NextRequest, NextResponse } from "next/server";
import { createClient } from "@supabase/supabase-js";
import { getSupabasePublishableKey, getSupabaseUrl } from "@/lib/supabase/config";

import { normalizePhoneToE164 } from "@/lib/phone";
import { requireAuth } from "@/lib/server/auth";
import { createSupabaseAdminClient } from "@/lib/server/supabase-admin";
import { classifyAuthClaimsFailure } from "@/lib/server/auth-access-failure";
import type {
  SelfPasswordChangeRequest,
  SelfPasswordChangeResponse,
} from "@/types";

const NO_STORE_HEADERS = { "Cache-Control": "private, no-store, max-age=0" };

export async function POST(request: NextRequest) {
  const authCheck = await requireAuth(request);
  if (!authCheck.ok) return authCheck.response;

  let body: Partial<SelfPasswordChangeRequest>;
  try {
    const parsed: unknown = await request.json();
    if (parsed === null || typeof parsed !== "object" || Array.isArray(parsed)) {
      throw new Error("invalid JSON object");
    }
    body = parsed as Partial<SelfPasswordChangeRequest>;
  } catch {
    return NextResponse.json(
      { errorMessage: "ข้อมูลเปลี่ยนรหัสผ่านไม่ถูกต้อง" },
      { status: 400, headers: NO_STORE_HEADERS },
    );
  }

  if (typeof body.currentPassword !== "string"
      || typeof body.newPassword !== "string"
      || typeof body.confirmPassword !== "string") {
    return NextResponse.json(
      { errorMessage: "กรุณากรอกรหัสผ่านให้ครบ" },
      { status: 400, headers: NO_STORE_HEADERS },
    );
  }
  if (body.newPassword.length < 8) {
    return NextResponse.json(
      { errorMessage: "รหัสผ่านใหม่ต้องมีอย่างน้อย 8 ตัวอักษร" },
      { status: 400, headers: NO_STORE_HEADERS },
    );
  }
  if (body.newPassword !== body.confirmPassword) {
    return NextResponse.json(
      { errorMessage: "รหัสผ่านใหม่ทั้งสองช่องไม่ตรงกัน" },
      { status: 400, headers: NO_STORE_HEADERS },
    );
  }

  let reauthenticationError: unknown;
  let reauthenticatedUserId: string | undefined;
  let currentUserMetadata: Record<string, unknown> = {};
  try {
    const verifier = createClient(getSupabaseUrl(), getSupabasePublishableKey(), { auth: { persistSession: false, autoRefreshToken: false } });
    const reauthenticated = await verifier.auth.signInWithPassword({
      phone: normalizePhoneToE164(authCheck.auth.phone),
      password: body.currentPassword,
    });
    reauthenticationError = reauthenticated.error;
    reauthenticatedUserId = reauthenticated.data.user?.id;
    if (classifyAuthClaimsFailure({ claimsError: reauthenticationError, hasUserId: Boolean(reauthenticated.data.user?.id) })?.status === 503) {
      return NextResponse.json(
        { errorMessage: "ระบบยืนยันรหัสผ่านชั่วคราวไม่พร้อมใช้งาน" },
        { status: 503, headers: { ...NO_STORE_HEADERS, "Retry-After": "3" } },
      );
    }
    currentUserMetadata = reauthenticated.data.user?.user_metadata ?? {};
    if (!reauthenticationError) await verifier.auth.signOut({ scope: "local" });
  } catch {
    return NextResponse.json(
      { errorMessage: "ระบบยืนยันรหัสผ่านชั่วคราวไม่พร้อมใช้งาน" },
      { status: 503, headers: { ...NO_STORE_HEADERS, "Retry-After": "3" } },
    );
  }
  if (reauthenticationError || reauthenticatedUserId !== authCheck.auth.sub) {
    return NextResponse.json(
      { errorMessage: "รหัสผ่านปัจจุบันไม่ถูกต้อง" },
      { status: 400, headers: NO_STORE_HEADERS },
    );
  }

  let admin: ReturnType<typeof createSupabaseAdminClient> | undefined;
  let readablePasswordCleared = false;
  try {
    admin = createSupabaseAdminClient();
    const cleared = await admin
      .from("profiles")
      .update({
        current_password_plaintext: null,
        current_password_auth_version: null,
      })
      .eq("id", authCheck.auth.sub)
      .select("id")
      .maybeSingle();
    readablePasswordCleared = cleared.error === null && cleared.data !== null;
  } catch {
    // The Auth password has not changed yet, so this attempt can fail safely.
  }
  if (!readablePasswordCleared || !admin) {
    return NextResponse.json(
      { errorMessage: "เตรียมเปลี่ยนรหัสผ่านไม่สำเร็จ กรุณาลองใหม่" },
      { status: 500, headers: NO_STORE_HEADERS },
    );
  }

  let changeError: unknown;
  const passwordVersion = crypto.randomUUID();
  try {
    const changed = await admin.auth.admin.updateUserById(authCheck.auth.sub, {
      password: body.newPassword,
      user_metadata: {
        ...currentUserMetadata,
        lanflow_password_copy_version: passwordVersion,
      },
    });
    changeError = changed.error;
  } catch {
    return NextResponse.json(
      { errorMessage: "ไม่สามารถยืนยันผลการเปลี่ยนรหัสผ่าน กรุณาลองเข้าสู่ระบบด้วยรหัสใหม่ก่อน" },
      { status: 409, headers: NO_STORE_HEADERS },
    );
  }
  if (changeError) {
    if (classifyAuthClaimsFailure({ claimsError: changeError, hasUserId: false })?.status === 503) {
      return NextResponse.json(
        { errorMessage: "ไม่สามารถยืนยันผลการเปลี่ยนรหัสผ่าน กรุณาลองเข้าสู่ระบบด้วยรหัสใหม่ก่อน" },
        { status: 503, headers: { ...NO_STORE_HEADERS, "Retry-After": "3" } },
      );
    }
    return NextResponse.json(
      { errorMessage: weakPasswordMessage(changeError) ?? "เปลี่ยนรหัสผ่านไม่สำเร็จ กรุณาลองใหม่" },
      { status: 400, headers: NO_STORE_HEADERS },
    );
  }

  let readablePasswordAvailable = false;
  try {
    const stored = await admin
      .from("profiles")
      .update({
        current_password_plaintext: body.newPassword,
        current_password_auth_version: passwordVersion,
      })
      .eq("id", authCheck.auth.sub)
      .select("id")
      .maybeSingle();
    readablePasswordAvailable = stored.error === null && stored.data !== null;
  } catch {
    // Auth already changed. Keep the response successful so the client does not retry with stale credentials.
  }
  const response: SelfPasswordChangeResponse = {
    success: true,
    readablePasswordAvailable,
  };
  return NextResponse.json(response, { headers: NO_STORE_HEADERS });
}
