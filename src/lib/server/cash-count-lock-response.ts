import { NextResponse } from "next/server";
import { CASH_COUNT_ACTIVE_CODE, CASH_COUNT_OVERDUE_CODE, CASH_COUNT_OVERDUE_MESSAGE, isCashCountOverdueError } from "@/lib/cash-count-lock";

const lockHeaders = { status: 409, headers: { "Cache-Control": "private, no-store" } };
const activeMessage = "สาขากำลังนับเงิน กรุณารอให้บันทึก ยกเลิก หรือหมดเวลา";

function syncLockResponse(errorCode: string, errorMessage: string) {
  return NextResponse.json({ status: "failed", errorCode, error: errorMessage, errorMessage }, lockHeaders);
}

export function cashCountLockResponse(message: unknown) {
  return isCashCountOverdueError(message) ? syncLockResponse(CASH_COUNT_OVERDUE_CODE, CASH_COUNT_OVERDUE_MESSAGE) : null;
}

export function cashCountActiveResponse(message: string) {
  if (!message.startsWith(CASH_COUNT_ACTIVE_CODE + ":")) return null;
  return NextResponse.json({ error: activeMessage }, lockHeaders);
}

export function cashCountSyncLockResponse(message: unknown) {
  if (typeof message === "string" && message.startsWith(CASH_COUNT_ACTIVE_CODE + ":")) {
    return syncLockResponse(CASH_COUNT_ACTIVE_CODE, activeMessage);
  }
  return cashCountLockResponse(message);
}
