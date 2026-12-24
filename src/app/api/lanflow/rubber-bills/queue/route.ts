import { isPurchasePayloadProduct, purchaseProductIssue, requestPurchaseProduct } from "@/lib/purchase-product";
import { approvalPriceMessage } from "@/lib/rubber-bills/approval-price-access";
import { after, NextResponse } from "next/server";
import { fscPurchaseIssue, parseFscPurchase } from "@/lib/rubber-bills/fsc-purchase";
import { requireAuth } from "@/lib/server/auth";
import { isIsoTimestamp, isJsonObject, isSafePositiveInteger, isUuid } from "@/lib/server/management-route-error";
import { isRubberQueueDraft, isRubberQueueRow, isRubberQueueSubmission } from "@/lib/rubber-bills/central-queue-contract";
import { drainRubberQueueAfterUnlock, processRubberQueueImmediately } from "@/lib/server/rubber-queue-immediate";
import { readBoundedUtf8Body } from "@/lib/server/bounded-utf8-body";
import { isPostgresText, sameUuid } from "@/lib/validation/primitives";
import { purchaseKipPaymentIssue } from "@/lib/rubber-bills/payment-validation";

const headers = { "Cache-Control": "private, no-store, max-age=0" };
const failure = (status = 503) => NextResponse.json({ errorMessage: "ยังยืนยันสถานะคิวซิงก์ไม่ได้ กรุณาลองใหม่" }, { status, headers });
const rejectFsc = (payload: Record<string, unknown>, issue: { status: number; message: string }) => NextResponse.json({
  status: "failed", errorCode: "FSC_REJECTED", commandId: payload.commandId, clientTempId: payload.clientTempId,
  operation: payload.operation, errorMessage: issue.message,
}, { status: issue.status, headers });
const rejectNumbering = (payload: Record<string, unknown>, status = 400) => NextResponse.json({
  errorCode: "NUMBERING_REJECTED", commandId: payload.commandId, clientTempId: payload.clientTempId, operation: payload.operation,
  errorMessage: "เลขบิลไม่ตรงกับทะเบียน กรุณาตรวจสอบกับผู้ดูแลก่อนลองใหม่",
}, { status, headers });

async function boundedJson(request: Request) {
  try {
    const body = await readBoundedUtf8Body(request, 1024 * 1024);
    return body.status === "ok" ? JSON.parse(body.text) : null;
  } catch { return null; }
}

export async function GET(request: Request) {
  try {
    const auth = await requireAuth(request);
    if (!auth.ok) return auth.response;
    const product = requestPurchaseProduct(request);
    const params = new URL(request.url).searchParams;
    const locationId = params.get("locationId")?.toLowerCase() ?? null;
    const commandId = params.get("commandId")?.toLowerCase() ?? null;
    const before = params.get("before");
    const draftCommandId = params.get("draftCommandId")?.toLowerCase() ?? null;
    const beforeId = params.get("beforeId")?.toLowerCase() ?? null;
    const search = params.get("search") ?? "";
    const includeNotices = params.get("includeNotices") !== "false";
    if (!isUuid(locationId) || (commandId !== null && !isUuid(commandId))
      || (before !== null && !isIsoTimestamp(before)) || (draftCommandId !== null && !isUuid(draftCommandId))
      || (beforeId !== null && (before === null || !isUuid(beforeId)))
      || (commandId !== null && draftCommandId !== null)
      || (!commandId && !draftCommandId && !isPostgresText(search))) return failure(400);
    if (draftCommandId) {
      const { data, error } = await auth.supabase.rpc("get_rubber_queue_draft", { p_command_id: draftCommandId });
      if (error) return failure(error.message === "FORBIDDEN" ? 403 : 503);
      if (!isRubberQueueDraft(data) || data.commandId !== draftCommandId || data.locationId !== locationId
        || !isPurchasePayloadProduct(data.payload.productType, product)) return failure();
      return NextResponse.json(data, { headers });
    }
    const { data, error, status } = commandId
      ? await auth.supabase.rpc("get_rubber_queue", { p_location_id: locationId, p_command_id: commandId })
      : await auth.supabase.rpc("list_rubber_queue", { p_location_id: locationId, p_history: params.get("history") === "true",
        p_before: before, p_before_id: beforeId, p_limit: 50, p_search: Array.from(search).slice(0, 512).join("") });
    if (error) return failure(error.message === "FORBIDDEN" ? 403 : 503);
    if (commandId) {
      if (data === null) return failure(status === 200 ? 404 : 503);
      if (!isRubberQueueRow(data) || data.commandId !== commandId || data.locationId !== locationId
        || !isPurchasePayloadProduct(data.productType, product)) return failure();
    } else if (!isJsonObject(data) || !Array.isArray(data.rows) || data.rows.length > 50
      || !data.rows.every(row => isRubberQueueRow(row) && row.locationId === locationId && isPurchasePayloadProduct(row.productType, product))
      || !isJsonObject(data.counts) || !Number.isSafeInteger(data.counts.pending) || Number(data.counts.pending) < 0
      || !Number.isSafeInteger(data.counts.attention) || Number(data.counts.attention) < 0
      || (includeNotices && data.notices !== undefined && (!Array.isArray(data.notices) || data.notices.length > 5
        || !data.notices.every(row => isRubberQueueRow(row) && row.locationId === locationId && row.state === "done"
          && isPurchasePayloadProduct(row.productType, product))))) return failure();
    else if (!includeNotices) return NextResponse.json({ rows: data.rows, counts: data.counts }, { headers });
    return NextResponse.json(data, { headers });
  } catch { return failure(); }
}

export async function POST(request: Request) {
  try {
    const auth = await requireAuth(request);
    if (!auth.ok) return auth.response;
    const payload = await boundedJson(request);
    if (isJsonObject(payload) && !isPurchasePayloadProduct(payload.productType, requestPurchaseProduct(request))) return NextResponse.json({ errorMessage: "ชนิดสินค้าไม่ตรงกับหน้าที่เลือก" }, { status: 400, headers });
    if (!isRubberQueueSubmission(payload)) {
      if (isJsonObject(payload) && payload.billNumbering !== undefined
        && isRubberQueueSubmission({ ...payload, billNumbering: undefined })) {
        if (!sameUuid(payload.actorUserId, auth.auth.sub)) return failure(403);
        return rejectNumbering(payload);
      }
      return failure(400);
    }
    if (!sameUuid(payload.actorUserId, auth.auth.sub)) return failure(403);
    if (payload.purchaseFsc != null && !parseFscPurchase(payload.purchaseFsc)) return rejectFsc(payload, fscPurchaseIssue("FSC_INVALID")!);
    const paymentIssue = payload.queueAction === "approve" || payload.queueAction === "cancel" ? null : purchaseKipPaymentIssue(payload);
    if (paymentIssue) return NextResponse.json({
      status: "failed", errorCode: "PURCHASE_PAYMENT_REJECTED", commandId: payload.commandId,
      clientTempId: payload.clientTempId, operation: payload.operation, errorMessage: paymentIssue,
    }, { status: 400, headers });
    const commandId = payload.commandId.toLowerCase();
    const managerTarget = (payload.queueAction === "approve" || payload.queueAction === "cancel")
      && isUuid(payload.targetRequestId) ? payload.targetRequestId.toLowerCase() : null;
    const clientTempId = managerTarget ? `request:${managerTarget}` : payload.clientTempId;
    // The database compares the idempotency key with the canonical UUID text.
    let submission = await auth.supabase.rpc(payload.billNumbering ? "submit_numbered_rubber_queue" : "submit_rubber_queue", {
      payload: { ...payload, commandId, idempotencyKey: commandId, clientTempId,
        ...(managerTarget ? { targetRequestId: managerTarget } : {}) },
    });
    // Only a PostgreSQL business exception can release an unacknowledged manager command.
    if (managerTarget && submission.error && (submission.status !== 400 || submission.error.code !== "P0001")) return failure();
    // Permission checks can precede idempotency lookup on a replay after a lost response.
    if (submission.error
      && ["PURCHASE_CORRECTION_FORBIDDEN", "FORBIDDEN"].includes(submission.error.message.split(":", 1)[0])) {
      if (submission.status !== 400 || submission.error.code !== "P0001") return failure();
      submission = await auth.supabase.rpc("get_rubber_queue", { p_location_id: payload.locationId, p_command_id: commandId });
      // PostgREST can turn an empty HTTP 404 into a 204 without an error.
      if (submission.error || submission.status !== 200) return failure();
      if (submission.data === null && !managerTarget) return NextResponse.json({
        status: "failed", errorCode: "PURCHASE_CORRECTION_FORBIDDEN", commandId: payload.commandId,
        clientTempId: payload.clientTempId, operation: payload.operation, actorUserId: auth.auth.sub,
        locationId: payload.locationId, productType: requestPurchaseProduct(request),
        errorMessage: "ไม่มีสิทธิ์ส่งคำสั่งบิลนี้ กรุณาตรวจสิทธิ์แล้วลองใหม่",
      }, { status: 403, headers });
      if (submission.data === null) return NextResponse.json({
        errorCode: "APPROVAL_FORBIDDEN", commandId: payload.commandId, clientTempId: payload.clientTempId,
        queueAction: payload.queueAction, targetRequestId: payload.targetRequestId,
        errorMessage: "ไม่มีสิทธิ์จัดการคำขอนี้ กรุณาตรวจรายการล่าสุด",
      }, { status: 403, headers });
    }
    const { data, error } = submission;
    const productIssue = error && purchaseProductIssue(error.message ?? "");
    const fscIssue = error && fscPurchaseIssue(error.message);
    if (fscIssue) return rejectFsc(payload, fscIssue);
    if (productIssue) return NextResponse.json({ errorCode: productIssue.code, errorMessage: productIssue.message }, { status: 409, headers });
    if (payload.billNumbering && error && ["INVALID_BILL_NUMBER", "BILL_NUMBER_CHANGED"].includes(error.message)) {
      return rejectNumbering(payload, error.message === "BILL_NUMBER_CHANGED" ? 409 : 400);
    }
    if (error?.message.startsWith("APPROVAL_PRICE_LIMIT_EXCEEDED:") && payload.queueAction === "approve") {
      const reason = error.details === "NOT_READY" || error.details === "MISSING_PRICE" ? error.details : "OVER_LIMIT";
      return NextResponse.json({ errorCode: "APPROVAL_PRICE_LIMIT_EXCEEDED", reason, commandId: payload.commandId,
        clientTempId: payload.clientTempId, queueAction: payload.queueAction, targetRequestId: payload.targetRequestId,
        errorMessage: approvalPriceMessage(reason) }, { status: 403, headers });
    }
    if (error?.message === "REQUEST_CHANGED" && (payload.queueAction === "approve" || payload.queueAction === "cancel")) {
      return NextResponse.json({
        errorCode: "REQUEST_CHANGED", commandId: payload.commandId, clientTempId: payload.clientTempId,
        queueAction: payload.queueAction, targetRequestId: payload.targetRequestId,
        errorMessage: "คำขอเปลี่ยนแล้ว กรุณาตรวจรายการล่าสุด",
      }, { status: 409, headers });
    }
    if (error) return failure(error.message.startsWith("FORBIDDEN") ? 403
      : ["COMMAND_MISMATCH", "REQUEST_CHANGED", "INVALID_COMMAND"].includes(error.message) ? 409 : 503);
    if (!isRubberQueueRow(data) || !sameUuid(data.commandId, payload.commandId) || !sameUuid(data.actorUserId, auth.auth.sub)
      || !isPurchasePayloadProduct(data.productType, requestPurchaseProduct(request))
      || !sameUuid(data.locationId, payload.locationId) || data.clientTempId !== clientTempId
      || data.action !== (payload.queueAction ?? payload.operation)) return failure();
    let receipt = data;
    try {
      if (data.state === "queued" && await processRubberQueueImmediately(data.locationId)) {
        const refreshed = await auth.supabase.rpc("get_rubber_queue", { p_location_id: data.locationId, p_command_id: data.commandId });
        if (!refreshed.error && isRubberQueueRow(refreshed.data) && refreshed.data.commandId === data.commandId
          && refreshed.data.productType === data.productType
          && refreshed.data.actorUserId === data.actorUserId && refreshed.data.locationId === data.locationId
          && refreshed.data.clientTempId === data.clientTempId && refreshed.data.action === data.action) receipt = refreshed.data;
      }
    } catch { /* Admission is already committed; cron and receipt polling retain ownership. */ }
    if (receipt.state === "queued") {
      try { after(() => drainRubberQueueAfterUnlock(receipt.locationId)); }
      catch { /* Hosts without an after context retain the cron recovery path. */ }
    }
    return NextResponse.json(receipt, { status: receipt.state === "done" ? 200 : 202, headers });
  } catch { return failure(); }
}

export async function PATCH(request: Request) {
  try {
    const auth = await requireAuth(request);
    if (!auth.ok) return auth.response;
    const payload = await boundedJson(request);
    if (!isJsonObject(payload) || !isUuid(payload.commandId) || !isSafePositiveInteger(payload.version)
      || (payload.action !== "retry" && payload.action !== "retire")) return failure(400);
    const { data, error } = await auth.supabase.rpc("manage_rubber_queue", {
      p_command_id: payload.commandId, p_version: payload.version, p_action: payload.action,
    });
    if (error) return failure(error.message.startsWith("FORBIDDEN") ? 403 : error.message === "QUEUE_CHANGED" ? 409 : 503);
    if (!isRubberQueueRow(data) || !sameUuid(data.commandId, payload.commandId)
      || !isPurchasePayloadProduct(data.productType, requestPurchaseProduct(request))
      || data.version !== payload.version + 1) return failure();
    if (payload.action === "retry" ? data.state !== "queued"
      : data.state !== "done" || data.result?.status !== "discarded") return failure();
    return NextResponse.json(data, { headers });
  } catch { return failure(); }
}
