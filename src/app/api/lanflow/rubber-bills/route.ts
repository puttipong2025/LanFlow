import { isPurchasePayloadProduct, purchaseProductIssue, requestPurchaseProduct } from "@/lib/purchase-product";
import { NextResponse } from "next/server";
import { fscPurchaseIssue, parseFscPurchase } from "@/lib/rubber-bills/fsc-purchase";
import { isNumberedRubberFinal, isRubberBillNumbering } from "@/lib/rubber-bills/numbering-contract";
import { isValidRubberPriceAdjustmentTarget } from "@/lib/rubber-bills/calculations";
import { purchaseKipPaymentIssue } from "@/lib/rubber-bills/payment-validation";
import { requireAuth } from "@/lib/server/auth";
import { readBoundedUtf8Body } from "@/lib/server/bounded-utf8-body";
import { cashCountLockResponse } from "@/lib/server/cash-count-lock-response";
import { isPostgresText } from "@/lib/validation/primitives";
import {
  isIsoTimestamp,
  isJsonObject,
  isNonNegativePostgresInteger,
  isSafePositiveInteger,
  isUuid,
} from "@/lib/server/management-route-error";

const GENERIC_SYNC_FAILURE_MESSAGE = "บันทึกบิลยางไม่สำเร็จ";
const rejectNumbering = (payload: Record<string, unknown>, status = 400) => NextResponse.json({
  status: "failed", errorCode: "NUMBERING_REJECTED", commandId: payload.commandId,
  clientTempId: payload.clientTempId, operation: payload.operation,
  errorMessage: "เลขบิลไม่ตรงกับทะเบียน กรุณาตรวจสอบกับผู้ดูแลก่อนลองใหม่",
}, { status, headers: { "Cache-Control": "private, no-store, max-age=0" } });
const MAX_SYNC_REQUEST_BYTES = 1024 * 1024;
const DATABASE_ERROR_DETAIL_PATTERN = /(?:\b(?:relation|column|constraint|schema|table|function|operator|sequence|trigger)\b.*\b(?:does not exist|violates|already exists|not found)\b)|(?:duplicate key value|invalid input syntax|permission denied|sqlstate|syntax error at or near|division by zero|numeric field overflow|value too long|deadlock detected|could not serialize|current transaction is aborted)|(?:\b(?:private|public|auth|storage)\.[a-z_][a-z0-9_]*)|(?:\b[a-z][a-z0-9_]*(?:_pkey|_key|_fkey|_check)\b)/i;

function publicSyncErrorMessage(value: unknown) {
  if (typeof value !== "string"
      || value.trim().length === 0
      || value.length > 500
      || /[\u0000-\u0008\u000B\u000C\u000E-\u001F]/.test(value)
      || DATABASE_ERROR_DETAIL_PATTERN.test(value)) {
    return GENERIC_SYNC_FAILURE_MESSAGE;
  }
  return value;
}

function isSameUuid(left: unknown, right: unknown) {
  return isUuid(left) && isUuid(right) && left.toLowerCase() === right.toLowerCase();
}

function isRubberBillSubmissionIdentity(value: Record<string, unknown>) {
  const operation = value.operation;
  const expectedRevisionNo = value.expectedRevisionNo;
  const expectedServerId = value.expectedServerId;
  return (value.productType === undefined || value.productType === "rubber" || (value.productType === "cassava" || value.productType === "dried_cassava"))
    && (value.contractVersion === undefined || (value.contractVersion === 2
      && isUuid(value.commandId) && value.commandId === value.idempotencyKey
      && Number.isSafeInteger(value.expectedCommandGeneration) && Number(value.expectedCommandGeneration) >= 0))
    && (operation === "create" || operation === "update" || operation === "delete")
    && isUuid(value.locationId)
    && typeof value.clientTempId === "string"
    && value.clientTempId.trim().length > 0
    && value.clientTempId.length <= 1024
    && isPostgresText(value.clientTempId)
    && (value.clientTempId.length <= 512 || Array.from(value.clientTempId).length <= 512)
    && typeof value.idempotencyKey === "string"
    && value.idempotencyKey.trim().length > 0
    && isPostgresText(value.idempotencyKey)
    && isNonNegativePostgresInteger(expectedRevisionNo)
    && (expectedServerId === undefined
      || (operation !== "create" && isUuid(expectedServerId)))
    && (operation === "create" ? expectedRevisionNo === 0 : expectedRevisionNo > 0);
}

function isRubberBillSyncResult(
  value: unknown,
  expectedSubmission: Record<string, unknown>,
): value is Record<string, unknown> {
  if (!isJsonObject(value)) return false;
  if (expectedSubmission.contractVersion === 2 && value.commandId !== expectedSubmission.commandId
      && value.status !== "failed" && value.status !== "conflict") return false;
  if (value.status === "synced") {
    const operation = expectedSubmission.operation;
    const expectedRevisionNo = expectedSubmission.expectedRevisionNo;
    const hasValidRevision = operation === "create" && expectedRevisionNo === 0
      ? isSafePositiveInteger(value.revisionNo)
      : (operation === "update" || operation === "delete")
        && isSafePositiveInteger(expectedRevisionNo)
        && value.revisionNo === expectedRevisionNo + 1;
    return hasValidRevision
      && (!expectedSubmission.billNumbering || isNumberedRubberFinal(expectedSubmission.localBillNo, value.serverBillNo))
      && isUuid(value.id)
      && (operation === "create"
        || expectedSubmission.expectedServerId === undefined
        || isSameUuid(value.id, expectedSubmission.expectedServerId))
      && typeof value.serverBillNo === "string"
      && value.serverBillNo.trim().length > 0
      && isIsoTimestamp(value.serverReceivedAt);
  }
  if (value.status === "pending_approval") {
    return isUuid(value.requestId)
      && (value.operation === "create" || value.operation === "update" || value.operation === "delete")
      && value.operation === expectedSubmission.operation
      && typeof value.clientTempId === "string"
      && value.clientTempId.length > 0
      && value.clientTempId === expectedSubmission.clientTempId;
  }
  if (value.status === "discarded") {
    return (value.operation === "create" || value.operation === "update" || value.operation === "delete")
      && value.operation === expectedSubmission.operation
      && typeof value.clientTempId === "string"
      && value.clientTempId.length > 0
      && value.clientTempId === expectedSubmission.clientTempId;
  }
  if (value.status === "conflict" || value.status === "failed") {
    return typeof value.errorMessage === "string" && value.errorMessage.length > 0;
  }
  return false;
}

export async function POST(request: Request) {
  try {
    const authResult = await requireAuth(request);
    if (!authResult.ok) {
      return authResult.response;
    }

    const requestText = await readBoundedUtf8Body(request, MAX_SYNC_REQUEST_BYTES);
    if (requestText.status === "too_large") {
      return NextResponse.json(
        { status: "failed", errorMessage: "ข้อมูลบิลยางมีขนาดใหญ่เกินกำหนด" },
        { status: 413, headers: { "Cache-Control": "private, no-store, max-age=0" } },
      );
    }
    if (requestText.status === "invalid_utf8") {
      return NextResponse.json({ status: "failed", errorMessage: "รูปแบบข้อมูลบิลยางไม่ถูกต้อง" }, { status: 400 });
    }
    const raw = requestText.text;
    if (!raw) {
      return NextResponse.json({ status: "failed", errorMessage: "ไม่มีข้อมูลบิลยางสำหรับซิงก์" }, { status: 400 });
    }

    let payload: unknown;
    try {
      payload = JSON.parse(raw);
    } catch {
      return NextResponse.json({ status: "failed", errorMessage: "รูปแบบข้อมูลบิลยางไม่ถูกต้อง" }, { status: 400 });
    }
    if (!isJsonObject(payload)) {
      return NextResponse.json({ status: "failed", errorMessage: "ข้อมูลบิลยางสำหรับซิงก์ไม่ถูกต้อง" }, { status: 400 });
    }
    if (!isRubberBillSubmissionIdentity(payload)) {
      return NextResponse.json(
        { status: "failed", errorMessage: "ข้อมูลอ้างอิงการซิงก์บิลยางไม่ถูกต้อง" },
        { status: 400 },
      );
    }
    if (!isPurchasePayloadProduct(payload.productType, requestPurchaseProduct(request))) {
      return NextResponse.json({ status: "failed", errorMessage: "ชนิดสินค้าไม่ตรงกับหน้าที่เลือก" }, {
        status: 400, headers: { "Cache-Control": "private, no-store, max-age=0" },
      });
    }
    if (payload.purchaseFsc != null && !parseFscPurchase(payload.purchaseFsc)) {
      return NextResponse.json({ status: "failed", errorMessage: "ข้อมูลประเภทบิล FSC ไม่ถูกต้อง" }, { status: 400 });
    }
    if (payload.billNumbering !== undefined && !isRubberBillNumbering(payload.billNumbering)) return rejectNumbering(payload);
    if (payload.priceAdjustmentTarget !== undefined
      && payload.priceAdjustmentTarget !== null
      && !isValidRubberPriceAdjustmentTarget(payload.priceAdjustmentTarget)) {
      return NextResponse.json(
        { status: "failed", errorMessage: "ยอดปรับราคาบิลยางไม่ถูกต้อง" },
        { status: 400 },
      );
    }

    const paymentIssue = purchaseKipPaymentIssue(payload);
    if (paymentIssue) return NextResponse.json({
      status: "failed", errorCode: "PURCHASE_PAYMENT_REJECTED", commandId: payload.commandId,
      clientTempId: payload.clientTempId, operation: payload.operation, errorMessage: paymentIssue,
    }, { status: 400, headers: { "Cache-Control": "private, no-store, max-age=0" } });

    if (payload.expectedServerId !== undefined) {
      const expectedBill = await authResult.supabase
        .from("rubber_bills")
        .select("id")
        .eq("client_temp_id", String(payload.clientTempId))
        .eq("location_id", String(payload.locationId))
        .maybeSingle();
      if (expectedBill.error) {
        console.error("Rubber Bill identity lookup failed", expectedBill.error.code ?? "unknown");
        return NextResponse.json(
          { status: "failed", errorMessage: "ตรวจสอบข้อมูลอ้างอิงบิลยางไม่สำเร็จ" },
          { status: 503, headers: { "Cache-Control": "private, no-store, max-age=0" } },
        );
      }
      if (!isSameUuid(expectedBill.data?.id, payload.expectedServerId)) {
        const canVerifyAbsence = authResult.auth && (authResult.auth.role === "super_admin"
          || authResult.auth.canAccessSystemManager === true
          || authResult.auth.locationIds.some((locationId) => isSameUuid(locationId, payload.locationId)));
        return NextResponse.json(
          { status: "conflict", errorMessage: "ข้อมูลอ้างอิงบิลยางไม่ตรงกับ Server",
            ...(isUuid(expectedBill.data?.id) || canVerifyAbsence
              ? { resolution: "discard_local", clientTempId: payload.clientTempId, operation: payload.operation } : {}),
          },
          { status: 409, headers: { "Cache-Control": "private, no-store, max-age=0" } },
        );
      }
    }

    const rpcPayload = { ...payload };
    delete rpcPayload.expectedServerId;
    const { data, error } = await authResult.supabase.rpc(payload.billNumbering ? "sync_numbered_rubber_bill" : "sync_rubber_bill", { payload: rpcPayload });
    const locked = cashCountLockResponse(error?.message ?? (data?.status === "failed" ? data.errorMessage : null));
    if (locked) return locked;
    const fscIssue = fscPurchaseIssue(error?.message ?? (data?.status === "failed" ? data.errorMessage : null));
    if (fscIssue) return NextResponse.json({ status: "failed", errorCode: "FSC_REJECTED", commandId: payload.commandId,
      clientTempId: payload.clientTempId, operation: payload.operation, errorMessage: fscIssue.message }, { status: fscIssue.status });
    const numberingError = error?.message ?? (data?.status === "failed" ? data.errorMessage : null);
    if (payload.billNumbering && ["INVALID_BILL_NUMBER", "BILL_NUMBER_CHANGED"].includes(numberingError)) {
      return rejectNumbering(payload, numberingError === "BILL_NUMBER_CHANGED" ? 409 : 400);
    }

    if (error) {
      const issue = purchaseProductIssue(error.message ?? "");
      if (issue) return NextResponse.json({ status: "failed", errorCode: issue.code, errorMessage: issue.message }, { status: 409 });
      console.error("Rubber Bill sync RPC failed", error.code ?? "unknown");
      return NextResponse.json(
        { status: "failed", errorMessage: "ระบบซิงก์บิลยางไม่พร้อมใช้งานชั่วคราว" },
        { status: 503 },
      );
    }
    if (!isRubberBillSyncResult(data, payload)) {
      return NextResponse.json(
        { status: "failed", errorMessage: "ระบบซิงก์บิลยางไม่ตอบกลับตามรูปแบบที่กำหนด" },
        { status: 503, headers: { "Cache-Control": "private, no-store, max-age=0" } },
      );
    }
    if (data.status === "synced" && payload.operation === "create") {
      const persistedBill = await authResult.supabase
        .from("rubber_bills")
        .select("id")
        .eq("client_temp_id", String(payload.clientTempId))
        .eq("location_id", String(payload.locationId))
        .maybeSingle();
      if (persistedBill.error) {
        console.error("Rubber Bill create identity lookup failed", persistedBill.error.code ?? "unknown");
        return NextResponse.json(
          { status: "failed", errorMessage: "ตรวจสอบข้อมูลอ้างอิงบิลยางไม่สำเร็จ" },
          { status: 503, headers: { "Cache-Control": "private, no-store, max-age=0" } },
        );
      }
      if (!isSameUuid(persistedBill.data?.id, data.id)) {
        return NextResponse.json(
          { status: "failed", errorMessage: "ระบบซิงก์บิลยางไม่ตอบกลับตามรูปแบบที่กำหนด" },
          { status: 503, headers: { "Cache-Control": "private, no-store, max-age=0" } },
        );
      }
    }
    const result = data.status === "failed" || data.status === "conflict"
      ? { ...data, errorMessage: publicSyncErrorMessage(data.errorMessage) }
      : data;
    if (result.status === "conflict" && result.errorMessage === GENERIC_SYNC_FAILURE_MESSAGE) {
      return NextResponse.json(
        { status: "failed", errorMessage: GENERIC_SYNC_FAILURE_MESSAGE },
        { status: 503, headers: { "Cache-Control": "private, no-store, max-age=0" } },
      );
    }
    if (result.status === "conflict" && payload.contractVersion !== 2) {
      // The authenticated RPC rejected this exact immutable command. Discarding
      // the local command never deletes the authoritative bill or approval.
      Object.assign(result, { resolution: "discard_local", clientTempId: payload.clientTempId, operation: payload.operation });
    }
    const status = result.status;
    const responseStatus = status === "conflict"
      ? 409
      : status === "failed"
        ? result.errorMessage === GENERIC_SYNC_FAILURE_MESSAGE ? 503 : 400
        : 200;
    return NextResponse.json(result, {
      status: responseStatus,
      headers: { "Cache-Control": "private, no-store, max-age=0" },
    });
  } catch (error) {
    console.error("Rubber Bill sync route failed", error instanceof Error ? error.name : "unknown");
    return NextResponse.json(
      { status: "failed", errorMessage: "ระบบซิงก์บิลยางไม่พร้อมใช้งานชั่วคราว" },
      { status: 503 },
    );
  }
}
