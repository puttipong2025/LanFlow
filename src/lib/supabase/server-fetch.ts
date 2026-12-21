import { isAuthRefreshConflict } from "@/lib/server/auth-access-failure";

// Share only in-flight refreshes for the exact same credentials on this instance.
// Other instances are protected by bounded retries and per-client cookie guards.
const refreshes = new Map<string, Promise<Response>>();

async function isRefreshConflict(response: Response) {
  if (response.status !== 409) return false;
  const body = await response.clone().json().catch(() => null);
  return isAuthRefreshConflict({
    status: response.status,
    code: body?.code ?? body?.error_code,
    message: body?.msg ?? body?.message,
  });
}

async function refresh(url: string, options: RequestInit) {
  let response = await fetch(url, options);
  for (const waitMs of [100, 250]) {
    if (!await isRefreshConflict(response)) return response;
    await response.body?.cancel();
    await new Promise((resolve) => setTimeout(resolve, waitMs));
    response = await fetch(url, options);
  }
  return response;
}

async function refreshSession(request: Request, canShare: boolean): Promise<Response> {
  const body = await request.text();
  // Vercel Edge can run fetch in a different realm from the incoming Request.
  // Pass an explicit URL and replayable JSON body through that bridge.
  const options: RequestInit = {
    method: request.method,
    headers: Object.fromEntries(request.headers),
    body,
    signal: request.signal,
    redirect: request.redirect,
  };
  let refreshToken: unknown;
  try { refreshToken = JSON.parse(body)?.refresh_token; } catch { /* Let Auth reject malformed JSON. */ }
  if (!canShare || typeof refreshToken !== "string") return refresh(request.url, options);
  const digest = await crypto.subtle.digest("SHA-256", new TextEncoder().encode(JSON.stringify([
    request.url, request.headers.get("apikey"), request.headers.get("authorization"), refreshToken,
  ])));
  const key = Array.from(new Uint8Array(digest), (byte) => byte.toString(16).padStart(2, "0")).join("");
  let pending = refreshes.get(key);
  if (!pending) {
    const boundedOptions = { ...options, signal: AbortSignal.timeout(8_000) };
    if (refreshes.size >= 256) return refresh(request.url, boundedOptions);
    pending = refresh(request.url, boundedOptions)
      .finally(() => { refreshes.delete(key); });
    refreshes.set(key, pending);
  }
  return (await pending).clone();
}

export function createSupabaseServerTransport() {
  let refreshConflict = false;
  return {
    // Keep this flag per client: one session's failure must never suppress
    // cookie updates or authentication for a different request/session.
    hasRefreshConflict: () => refreshConflict,
    fetch: async (input: RequestInfo | URL, init?: RequestInit) => {
      // Constructing from a Request transfers its body. Inspect metadata first
      // so ordinary requests reach fetch with their original body untouched.
      const method = init?.method ?? (typeof input !== "string" && "method" in input ? input.method : "GET");
      if (method.toUpperCase() !== "POST") return fetch(input, init);
      const url = new URL(typeof input === "string" ? input : "url" in input ? input.url : input.href);
      const receipt = url.pathname.endsWith("/rest/v1/rpc/get_rubber_queue");
      if (receipt || url.pathname.endsWith("/rest/v1/rpc/delete_rubber_bill_approval_request")) {
        const response = await fetch(input, init);
        // The SDK rewrites an empty 404 as 204, the success response for a void delete.
        if (response.status === 404) throw new Error("Approval RPC unavailable");
        // The SDK maps both an empty 200 and JSON null to data:null. Only JSON null proves absence.
        if (receipt && response.status === 200 && !(await response.clone().text())) throw new Error("Empty queue receipt response");
        return response;
      }
      if (!url.pathname.endsWith("/auth/v1/token") || url.searchParams.get("grant_type") !== "refresh_token") {
        return fetch(input, init);
      }
      const request = new Request(input, init);
      const response = await refreshSession(request, !init?.signal && !(input instanceof Request));
      refreshConflict = await isRefreshConflict(response);
      return response;
    },
  };
}
