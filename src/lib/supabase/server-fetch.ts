import { isAuthRefreshConflict } from "@/lib/server/auth-access-failure";

// Share only in-flight refreshes for the exact same credentials on this instance.
// Other instances are protected by bounded retries and per-client cookie guards.
const refreshes = new Map<string, Promise<Response>>();

async function isRefreshConflict(response: Response) {
  if (response.status !== 409) return false;
  const body = await response.clone().json().catch(() => null);
  return isAuthRefreshConflict({ ...body, status: response.status });
}

async function refresh(url: string, options: RequestInit) {
  for (const waitMs of [0, 100, 250]) {
    if (waitMs) await new Promise((resolve) => setTimeout(resolve, waitMs));
    const response = await fetch(url, options);
    if (!await isRefreshConflict(response) || waitMs === 250) return response;
    await response.body?.cancel();
  }
  throw new Error("Unreachable refresh state");
}

function isRefreshRequest(request: Request) {
  const url = new URL(request.url);
  return request.method === "POST" && url.pathname.endsWith("/auth/v1/token")
    && url.searchParams.get("grant_type") === "refresh_token";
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
      const request = new Request(input, init);
      if (!isRefreshRequest(request)) return fetch(input, init);
      const response = await refreshSession(request, !init?.signal && !(input instanceof Request));
      refreshConflict = await isRefreshConflict(response);
      return response;
    },
  };
}
