"use client";

import { abortableFetch } from "@/lib/network-abort";
import { CASH_COUNT_OVERDUE_CODE } from "@/lib/cash-count-lock";
import { createScopedSingleFlight } from "@/lib/scoped-single-flight";
import { isJsonObject } from "@/lib/validation/primitives";

const sessionChecks = createScopedSingleFlight();
let authRecoveryPending = false;

export function setAuthRecoveryPending(pending: boolean) {
  authRecoveryPending = pending;
}

export class ApiResponseError extends Error {
  constructor(
    public readonly status: number,
    message: string
  ) {
    super(message);
    this.name = "ApiResponseError";
  }
}

export async function authFetch(url: string, init?: RequestInit, options?: { background?: boolean }): Promise<Response> {
  const method = init?.method?.toUpperCase() ?? "GET";
  if (authRecoveryPending && url.startsWith("/api/lanflow/") && method !== "GET" && method !== "HEAD") {
    return Response.json({ error: "ยังยืนยันตัวตนไม่ได้ กรุณาเชื่อมต่อใหม่" }, { status: 503 });
  }
  const response = await abortableFetch(url, {
    ...init,
    credentials: "same-origin"
  }, !options?.background);
  if (response.status === 401 && typeof window !== "undefined") {
    const body = await response.clone().json().catch(() => ({}));
    if (!init?.signal?.aborted && ["OTP_REQUIRED", "SESSION_REVOKED", "PASSWORD_REQUIRED"].includes(body?.errorCode)) {
      window.dispatchEvent(new CustomEvent("lanflow:auth-required", { detail: body.errorCode }));
      if (window.location.pathname !== "/login") window.location.assign("/login");
    }
  }
  if (response.status === 409 && typeof window !== "undefined") {
    const body = await response.clone().json().catch(() => ({}));
    if (body?.errorCode === CASH_COUNT_OVERDUE_CODE) window.dispatchEvent(new Event("lanflow:cash-count-lock-changed"));
  }
  if (response.ok && typeof window !== "undefined" && init?.method && init.method !== "GET"
    && /^\/api\/lanflow\/(cash-counts|cash-count-alert\/groups)(\/|\?|$)/.test(url)) {
    window.dispatchEvent(new Event("lanflow:cash-count-lock-changed"));
    try { localStorage.setItem("lanflow:cash-count-lock-changed", String(Date.now())); } catch { /* Storage is optional. */ }
  }
  return response;
}

export async function assertApiResponse(response: Response): Promise<void> {
  if (response.ok) return;

  let message = response.statusText || "Request failed";
  try {
    const body: unknown = await response.clone().json();
    if (isJsonObject(body)) {
      const publicMessage = [body.error, body.errorMessage]
        .find((value): value is string => typeof value === "string" && value.trim().length > 0);
      if (publicMessage) message = publicMessage;
    }
  } catch {
    const text = await response.text();
    if (text) message = text;
  }

  throw new ApiResponseError(response.status, message);
}

/** Revalidate before touching a persisted queue, including on reconnect. */
export async function canSyncCurrentSession(ownerUserId: string, locationId?: string, options?: { background?: boolean }): Promise<boolean> {
  if (authRecoveryPending) return false;
  try {
    // Share only overlapping requests. No cached authorization survives a reply.
    const data = await sessionChecks(`${ownerUserId}:${options?.background === true}`, async () => {
      const response = await authFetch("/api/auth/me", { cache: "no-store", signal: AbortSignal.timeout(8_000) }, options);
      if (response.status === 503 && typeof window !== "undefined") {
        window.dispatchEvent(new CustomEvent("lanflow:auth-unavailable", { detail: ownerUserId }));
      }
      return response.ok ? response.json() : null;
    });
    if (!data || authRecoveryPending) return false;
    return data.profile?.id === ownerUserId && ["admin", "super_admin"].includes(data.profile?.role)
      && (!locationId || data.profile?.locationIds?.includes(locationId) === true);
  } catch { return false; }
}

/**
 * Like authFetch, but for JSON payloads.
 * Sets Content-Type automatically.
 */
export function authFetchJson(
  url: string,
  method: string,
  body: unknown,
  extraInit?: RequestInit
): Promise<Response> {
  return authFetch(url, {
    method,
    headers: {
      "Content-Type": "application/json",
      ...(extraInit?.headers as Record<string, string>),
    },
    body: JSON.stringify(body),
    ...extraInit,
  });
}
