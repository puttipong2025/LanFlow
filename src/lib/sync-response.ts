import { CASH_COUNT_ACTIVE_CODE, CASH_COUNT_OVERDUE_CODE } from "./cash-count-lock";

export function isCashCountLockSyncResponse(body: unknown) {
  if (!body || typeof body !== "object") return false;
  const { errorCode } = body as Record<string, unknown>;
  return errorCode === CASH_COUNT_OVERDUE_CODE || errorCode === CASH_COUNT_ACTIVE_CODE;
}
export function isRetryableSyncResponse(status: number, body?: unknown) {
  return status === 401
    || status === 408
    || status === 425
    || status === 429
    || status >= 500
    || (status === 409 && isCashCountLockSyncResponse(body));
}
