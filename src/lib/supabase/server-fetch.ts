import { isAuthRefreshConflict } from "@/lib/server/auth-access-failure";

// Share only in-flight refreshes for the exact same credentials on this instance.
// Other instances are protected by bounded retries and per-client cookie guards.
const refreshes = new Map<string, Promise<Response>>();

async function isRefreshConflict(response: Response) {
  if (response.status !== 409) return false;
  const body = await response.clone().json().catch(() => null);
  return isAuthRefreshConflict({ ...body, status: response.status });
}

async function refresh(request: Request) {
  for (const waitMs of [0, 100, 250]) {
    if (waitMs) await new Promise((resolve) => setTimeout(resolve, waitMs));
    const response = await fetch(request.clone());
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

async function serverFetch(input: RequestInfo | URL, init?: RequestInit): Promise<Response> {
  const request = new Request(input, init);
  if (!isRefreshRequest(request)) return fetch(input, init);

  const body = await request.clone().json().catch(() => null);
  if (typeof body?.refresh_token !== "string" || init?.signal || input instanceof Request) return refresh(request);
  const digest = await crypto.subtle.digest("SHA-256", new TextEncoder().encode(JSON.stringify([
    request.url, request.headers.get("apikey"), request.headers.get("authorization"), body.refresh_token,
  ])));
  const key = Array.from(new Uint8Array(digest), (byte) => byte.toString(16).padStart(2, "0")).join("");
  let pending = refreshes.get(key);
  if (!pending) {
    if (refreshes.size >= 256) return refresh(request);
    pending = refresh(new Request(request, { signal: AbortSignal.timeout(8_000) }))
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
      const response = await serverFetch(input, init);
      if (isRefreshRequest(new Request(input, init))) refreshConflict = await isRefreshConflict(response);
      return response;
    },
  };
}
