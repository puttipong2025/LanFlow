import { NextResponse } from "next/server";
import type { AuthTokenPayload } from "@/lib/server/auth";
import { hasSystemManagerAccess } from "@/lib/server/auth";
import { isJsonObject, isNonNegativePostgresInteger } from "@/lib/validation/primitives";

export const WEIGHT_EVIDENCE_MAX_IMAGE_BYTES = 8 * 1024 * 1024;
export const WEIGHT_EVIDENCE_MAX_BACKUP_IMAGE_BYTES = 4 * 1024 * 1024;
export const UUID_PATTERN = /^[0-9a-f]{8}-[0-9a-f]{4}-[1-5][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;

export function canAccessEvidenceLocation(auth: AuthTokenPayload, locationId: string) {
  return UUID_PATTERN.test(locationId)
    && (hasSystemManagerAccess(auth) || auth.locationIds.some((id) => id.toLowerCase() === locationId.toLowerCase()));
}
export async function withEvidenceErrors<T>(run: () => Promise<T>): Promise<T | NextResponse> {
  try {
    return await run();
  } catch {
    return evidenceError(503, "EVIDENCE_UNAVAILABLE", "ระบบหลักฐานไม่พร้อมใช้งานชั่วคราว กรุณาลองใหม่", true);
  }
}

export function parseEvidenceRevision(value: string | null): number | null {
  if (value === null || !/^(0|[1-9]\d{0,9})$/.test(value)) return null;
  const revision = Number(value);
  return isNonNegativePostgresInteger(revision) ? revision : null;
}
export function evidenceError(
  status: number,
  code: string,
  message: string,
  retryable = false,
) {
  return NextResponse.json(
    { error: { code, message, retryable } },
    { status, headers: { "Cache-Control": "private, no-store, max-age=0" } },
  );
}

export function completionRpcError(error: { code?: string; message?: string }, action: "claim" | "release") {
  if (error.code === "P0001") {
    if (error.message === "WEIGHT_EVIDENCE_ACCESS_DENIED") {
      return evidenceError(403, "LOCATION_ACCESS_DENIED", "ไม่มีสิทธิ์เข้าถึงสาขานี้");
    }
    if (error.message === "WEIGHT_EVIDENCE_INVALID_INPUT" || error.message === "WEIGHT_EVIDENCE_INVALID_COUNT") {
      return evidenceError(400, "INVALID_REQUEST", "ข้อมูล completion ไม่ถูกต้อง");
    }
  }
  return action === "claim"
    ? evidenceError(503, "COMPLETION_CLAIM_FAILED", "ยืนยัน completion ไม่สำเร็จ", true)
    : evidenceError(503, "COMPLETION_RELEASE_FAILED", "ยกเลิก completion ไม่สำเร็จ", true);
}

function parseIdentityPayload(value: unknown) {
  if (!value || typeof value !== "object") return null;
  const payload = value as Record<string, unknown>;
  if (
    typeof payload.locationId !== "string"
    || !UUID_PATTERN.test(payload.locationId)
    || typeof payload.completionId !== "string"
    || !UUID_PATTERN.test(payload.completionId)
    || !isNonNegativePostgresInteger(payload.revisionNo)
  ) return null;
  return {
    locationId: payload.locationId.toLowerCase(),
    completionId: payload.completionId.toLowerCase(),
    revisionNo: payload.revisionNo,
  };
}

export function parseCompletionIdentityPayload(value: unknown) {
  const payload = parseIdentityPayload(value);
  if (!payload || Object.keys(value as object).some(
    (key) => !["locationId", "completionId", "revisionNo"].includes(key),
  )) return null;
  return payload;
}

export function parseCompletionClaimPayload(value: unknown) {
  const payload = parseIdentityPayload(value);
  if (!payload || !value || typeof value !== "object") return null;
  const record = value as Record<string, unknown>;
  if (Object.keys(record).some(
    (key) => !["locationId", "completionId", "revisionNo", "manualCorrectionCount"].includes(key),
  )) return null;
  if (record.manualCorrectionCount === undefined) return payload;
  if (!isNonNegativePostgresInteger(record.manualCorrectionCount)) return null;
  return { ...payload, manualCorrectionCount: record.manualCorrectionCount };
}

export function parseCompletionResult(value: unknown, action: "claim" | "release") {
  if (!isJsonObject(value) || typeof value.state !== "string") return null;
  const states = action === "claim"
    ? ["inactive", "stale", "owned", "owned_by_other"]
    : ["inactive", "stale", "released", "not_owner"];
  if (!states.includes(value.state)) return null;
  if (value.state === "inactive") return { state: value.state };
  if (!isNonNegativePostgresInteger(value.currentRevisionNo)) return null;
  return { state: value.state, currentRevisionNo: value.currentRevisionNo };
}

export const WEIGHT_EVIDENCE_BACKUP_ROLES = ["rubber", "displayIn", "displayOut"] as const;
export type WeightEvidenceBackupRole = (typeof WEIGHT_EVIDENCE_BACKUP_ROLES)[number];

export function isWeightEvidenceBackupRole(value: string): value is WeightEvidenceBackupRole {
  return (WEIGHT_EVIDENCE_BACKUP_ROLES as readonly string[]).includes(value);
}

export function parseBackupIdentityHeaders(headers: Headers) {
  const locationId = headers.get("x-lanflow-location-id") ?? "";
  const completionId = headers.get("x-lanflow-completion-id") ?? "";
  const revisionNo = parseEvidenceRevision(headers.get("x-lanflow-revision-no"));
  if (
    !UUID_PATTERN.test(locationId)
    || !UUID_PATTERN.test(completionId)
    || revisionNo === null
  ) return null;
  return { locationId: locationId.toLowerCase(), completionId: completionId.toLowerCase(), revisionNo };
}

export type OcrModelResult =
  | { status: "readable"; weight: number }
  | { status: "confirmed_unreadable" }
  | { status: "invalid_response" };

export function parseOcrModelResponse(responseText: string): OcrModelResult {
  const clean = responseText.trim().replace(/^```(?:json)?\s*/i, "").replace(/\s*```$/, "");
  try {
    const parsed = JSON.parse(clean) as { values?: unknown; confidence?: unknown };
    if (
      !Array.isArray(parsed.values)
      || (parsed.confidence !== "high" && parsed.confidence !== "low")
      || parsed.values.some(
        (value) => typeof value !== "number" || !Number.isFinite(value) || value < 0,
      )
    ) return { status: "invalid_response" };
    if (parsed.confidence === "low" || parsed.values.length !== 1) {
      return { status: "confirmed_unreadable" };
    }
    return { status: "readable", weight: parsed.values[0] as number };
  } catch {
    return { status: "invalid_response" };
  }
}

export function noStoreJson(body: unknown, status = 200) {
  return NextResponse.json(body, {
    status,
    headers: { "Cache-Control": "private, no-store, max-age=0" },
  });
}
