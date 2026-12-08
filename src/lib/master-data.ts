import type { Profile } from "@/types";
import { deriveEffectiveCapabilities } from "@/lib/permissions";

export type MasterKind = "customer" | "transport";
export type MasterResult = { id: string; memberId?: string };
export type MasterWrite<T> = T & { requestId?: string };

export function masterError(error: { code?: string; message?: string }, action: "บันทึก" | "ลบ" | "ย้าย") {
  const code = error.code ?? "";
  let message = `ยังยืนยันผลการ${action}ไม่ได้ กรุณาตรวจสอบการเชื่อมต่อแล้วลองอีกครั้ง`;
  if (code === "23503") message = action === "บันทึก"
    ? "ข้อมูลอ้างอิงเปลี่ยนแปลง กรุณาโหลดข้อมูลล่าสุดก่อนบันทึก"
    : `ไม่สามารถ${action}รายชื่อนี้ได้ เนื่องจากมีบิล รายการโอน หรือรายการอื่นอ้างอิงอยู่`;
  else if (code === "42501") message = `ไม่มีสิทธิ์${action}รายชื่อนี้ หรือสิทธิ์ถูกเปลี่ยน กรุณาโหลดข้อมูลล่าสุด`;
  else if (code === "P0002") message = "ไม่พบรายชื่อนี้ อาจถูกลบหรือย้ายไปแล้ว กรุณาโหลดข้อมูลล่าสุด";
  else if (code === "40001") message = `ข้อมูลรายชื่อเปลี่ยนแปลงแล้ว กรุณาโหลดข้อมูลล่าสุดก่อน${action}`;
  else if (code === "23505") message = "ข้อมูลซ้ำหรือมีบัญชีหลักมากกว่าหนึ่งบัญชี กรุณาตรวจสอบข้อมูล";
  else if (["22023", "23502", "23514"].includes(code)) message = `ข้อมูลสำหรับ${action}ไม่ครบหรือไม่ถูกต้อง กรุณาตรวจสอบแล้วลองใหม่`;
  return Object.assign(new Error(message), { code });
}

export function canManageMasterRow(profile: Profile, locationId?: string | null) {
  if (!profile.isActive) return false;
  const access = deriveEffectiveCapabilities(profile);
  return access.canManageSystem || (access.canManageMasterData && !!locationId && profile.locationIds.includes(locationId));
}

export function masterResult(data: unknown, expectedId?: string): MasterResult {
  if (!data || typeof data !== "object" || !("id" in data) || typeof data.id !== "string"
    || !/^[0-9a-f]{8}-(?:[0-9a-f]{4}-){3}[0-9a-f]{12}$/i.test(data.id)
    || (expectedId && data.id !== expectedId)) throw new Error("ระบบยังไม่ยืนยันผล กรุณาลองใหม่ด้วยคำสั่งเดิม");
  return data as MasterResult;
}

export function sortMasterRows<T extends { id: string; createdAt?: string }>(rows: T[], oldest: boolean) {
  const direction = oldest ? 1 : -1;
  const stamp = (value?: string) => {
    const n = Date.parse(value ?? "");
    if (!Number.isFinite(n)) return 0;
    const fraction = /[T ]\d{2}:\d{2}:\d{2}\.(\d+)/.exec(value ?? "")?.[1] ?? "";
    return n * 1000 + Number(fraction.padEnd(6, "0").slice(3, 6));
  };
  return [...rows].sort((a, b) => direction * (stamp(a.createdAt) - stamp(b.createdAt) || a.id.localeCompare(b.id)));
}
