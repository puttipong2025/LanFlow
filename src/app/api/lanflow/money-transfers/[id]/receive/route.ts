import { NextResponse } from "next/server";

import { CASH_COUNT_OVERDUE_CODE } from "@/lib/cash-count-lock";
import { requireAuth } from "@/lib/server/auth";
import { summarizeUpstreamError } from "@/lib/server/auth-access-failure";
import { cashCountActiveResponse, cashCountLockResponse } from "@/lib/server/cash-count-lock-response";
import {
  isIsoTimestamp,
  isJsonObject,
  isNonNegativePostgresInteger,
  isPostgresInteger,
  isUuidV1ToV8,
} from "@/lib/validation/primitives";

function isIsoDate(value: unknown): value is string {
  if (typeof value !== "string" || !/^(?!0000)\d{4}-\d{2}-\d{2}$/.test(value)) return false;
  const parsed = new Date(`${value}T00:00:00.000Z`);
  return Number.isFinite(parsed.getTime()) && parsed.toISOString().slice(0, 10) === value;
}

function isNullableString(value: unknown): value is string | null {
  return value === null || typeof value === "string";
}

function isScale2Number(value: unknown): value is number {
  return typeof value === "number"
    && Number.isFinite(value)
    && value >= 0
    && Number(value.toFixed(2)) === value;
}

function isBranchReceiptSlip(value: unknown) {
  return isJsonObject(value)
    && isUuidV1ToV8(value.id)
    && (value.input_method === null || value.input_method === "manual" || value.input_method === "ocr")
    && isScale2Number(value.amount)
    && isNullableString(value.reference_number)
    && isScale2Number(value.fee)
    && isNullableString(value.sender_name)
    && isNullableString(value.receiver_name)
    && (value.transaction_date === null || isIsoTimestamp(value.transaction_date))
    && isNullableString(value.slip_image_url)
    && isPostgresInteger(value.sort_order);
}

function isBranchReceiptResult(value: unknown, expectedId: string) {
  return isJsonObject(value)
    && value.id === expectedId
    && value.transfer_type === "branch"
    && value.record_status !== "deleted"
    && value.branch_receipt_contract_version === 1
    && value.branch_receipt_status === "received"
    && value.virtualStatus === "branch_received"
    && typeof value.idempotentReplay === "boolean"
    && isNonNegativePostgresInteger(value.revision_no)
    && isUuidV1ToV8(value.location_id)
    && value.target_location_id === value.location_id
    && isUuidV1ToV8(value.branch_received_by_user_id)
    && typeof value.branch_received_by_name === "string"
    && value.branch_received_by_name.trim().length > 0
    && isIsoTimestamp(value.branch_received_at)
    && isIsoDate(value.accounting_date)
    && Array.isArray(value.slips)
    && value.slips.length > 0
    && value.slips.every(isBranchReceiptSlip);
}

const errorHeaders = { "Cache-Control": "private, no-store" };

const receiptErrors = new Map<string, { status: number; message: string }>([
  ["MT_ACCESS_DENIED", { status: 403, message: "ไม่มีสิทธิ์ยืนยันรับเงิน" }],
  ["MT_LOCATION_DENIED", { status: 403, message: "ไม่มีสิทธิ์เข้าถึงสาขาผู้รับ" }],
  ["MT_NOT_FOUND", { status: 404, message: "ไม่พบรายการโอนเงินรอยืนยัน" }],
  ["MT_REVISION_CONFLICT", { status: 409, message: "ข้อมูลถูกแก้ไขแล้ว กรุณาโหลดใหม่" }],
  ["MT_INVALID_PAYLOAD", { status: 400, message: "ข้อมูลยืนยันรับเงินไม่ครบ" }],
  ["MT_BRANCH_TARGET_MISMATCH", { status: 400, message: "รายการโอนให้สาขาต้องเป็นของสาขาผู้รับ" }],
  ["MT_SLIP_REQUIRED", { status: 400, message: "ต้องมีสลิปอย่างน้อยหนึ่งใบก่อนยืนยันรับเงิน" }],
  ["REPORT_LOCKED", { status: 409, message: "รายการถูกล็อกโดยรายงาน ต้องลบรายงานล่าสุดก่อน" }],
]);

function receiptFailure(error: unknown) {
  console.error("Branch money transfer receive failed", summarizeUpstreamError(error));
  return NextResponse.json({ error: "ยืนยันรับเงินไม่สำเร็จ" }, { status: 500, headers: errorHeaders });
}

function rpcErrorResponse(error: { code: string; message: string }) {
  if (error.code === "P0001") {
    const [code] = error.message.split(":", 1);
    const lock = code === CASH_COUNT_OVERDUE_CODE
      ? cashCountLockResponse(error.message)
      : cashCountActiveResponse(error.message);
    if (lock) return lock;
    const issue = receiptErrors.get(code);
    if (issue) return NextResponse.json({ error: issue.message }, { status: issue.status, headers: errorHeaders });
  }
  return receiptFailure(error);
}

export async function POST(request: Request, { params }: { params: Promise<{ id: string }> }) {
  try {
    const auth = await requireAuth(request);
    if (!auth.ok) return auth.response;
    const { id } = await params;
    if (!isUuidV1ToV8(id)) return NextResponse.json({ error: "ข้อมูลไม่ถูกต้อง" }, { status: 400 });
    const transferId = id.toLowerCase();

    const payload: unknown = await request.json().catch(() => null);
    if (!isJsonObject(payload) || !isNonNegativePostgresInteger(payload.revisionNo)) {
      return NextResponse.json({ error: "ข้อมูลไม่ถูกต้อง" }, { status: 400 });
    }

    const { data, error } = await auth.supabase.rpc("receive_branch_money_transfer", {
      p_transfer_id: transferId,
      p_expected_revision: payload.revisionNo,
    });
    if (error) return rpcErrorResponse(error);

    if (!isBranchReceiptResult(data, transferId)) {
      console.error("Branch money transfer receive contract mismatch", { id: transferId });
      return NextResponse.json(
        { error: "ระบบไม่ตอบกลับผลการยืนยันรับเงินตามรูปแบบที่กำหนด" },
        { status: 500, headers: errorHeaders },
      );
    }
    return NextResponse.json(data);
  } catch (error) {
    return receiptFailure(error);
  }
}
