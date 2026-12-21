declare const EdgeRuntime: {
  waitUntil(promise: Promise<unknown>): void;
};

type DashboardRefreshSnapshot = {
  status: "dirty" | "queued" | "running" | "ready" | "failed";
  sourceVersion: number;
  snapshotVersion: number;
  requestedVersion?: number;
  claimedVersion?: number | null;
};

type RpcClient = {
  rpc<T>(name: string, body: Record<string, unknown>, signal?: AbortSignal): Promise<T>;
};

const ACCEPT_TIMEOUT_MS = 10_000;

class RefreshAccessError extends Error {
  constructor(readonly status: 401 | 403) {
    super("dashboard_rpc_access_denied");
  }
}

function jsonResponse(body: unknown, status = 200) {
  return new Response(JSON.stringify(body), {
    status,
    headers: { "content-type": "application/json; charset=utf-8", "cache-control": "private, no-store" },
  });
}

function accessFailure(status: 401 | 403) {
  return jsonResponse({ error: status === 401 ? "session_rejected" : "refresh_access_denied" }, status);
}

function version(value: unknown): value is number {
  return typeof value === "number" && Number.isSafeInteger(value) && value > 0;
}

function endpoint(baseUrl: string, path: string) {
  return baseUrl.replace(/\/+$/, "") + path;
}

function authHeaders(anonKey: string, authorization: string) {
  return {
    apikey: anonKey,
    authorization,
    "content-type": "application/json",
  };
}

function createRpcClient(
  supabaseUrl: string,
  anonKey: string,
  authorization: string,
): RpcClient {
  const headers = authHeaders(anonKey, authorization);
  return {
    async rpc<T>(name: string, body: Record<string, unknown>, signal?: AbortSignal) {
      const response = await fetch(
        endpoint(supabaseUrl, "/rest/v1/rpc/" + encodeURIComponent(name)),
        {
          method: "POST",
          headers,
          body: JSON.stringify(body),
          signal,
        },
      );
      if (!response.ok) {
        if (response.status === 401 || response.status === 403) {
          throw new RefreshAccessError(response.status);
        }
        if (response.status === 400) {
          const detail = await response.json().catch(() => null) as { code?: string; message?: string } | null;
          if (detail?.code === "P0001" && detail.message === "ไม่มีสิทธิ์คำนวณ Dashboard สำหรับสาขานี้") {
            throw new RefreshAccessError(403);
          }
        }
        throw new Error("dashboard_rpc_failed");
      }
      return await response.json() as T;
    },
  };
}

async function processRefresh(
  client: RpcClient,
  locationId: string,
  requestedVersion: number,
) {
  // Two passes cover the only legitimate hand-off case: a request arrives
  // while an older claim is finishing, then the requested version is claimed.
  for (let pass = 0; pass < 2; pass += 1) {
    const claim = await client.rpc<DashboardRefreshSnapshot>(
      "claim_dashboard_refresh_now",
      {
        p_location_id: locationId,
        p_requested_version: requestedVersion,
      },
    );
    if (Number(claim.snapshotVersion) >= requestedVersion) return;
    if (claim.status === "failed") return;

    const claimedVersion = claim.claimedVersion;
    if (!version(claimedVersion)) throw new Error("dashboard_claim_missing");

    const rebuilt = await client.rpc<DashboardRefreshSnapshot>(
      "rebuild_dashboard_refresh_now",
      {
        p_location_id: locationId,
        p_claimed_version: claimedVersion,
      },
    );
    if (
      Number(rebuilt.snapshotVersion) >= requestedVersion ||
      rebuilt.status === "failed"
    ) {
      return;
    }
  }
}

Deno.serve(async (request) => {
  if (request.method !== "POST") {
    return jsonResponse({ error: "method_not_allowed" }, 405);
  }

  const supabaseUrl = Deno.env.get("SUPABASE_URL");
  const anonKey = Deno.env.get("SUPABASE_ANON_KEY");
  const authorization = request.headers.get("authorization");
  if (!supabaseUrl || !anonKey) return jsonResponse({ error: "refresh_unavailable" }, 503);
  if (!authorization) return accessFailure(401);

  const body = (await request.json().catch(() => null)) as {
    locationId?: unknown;
  } | null;
  if (typeof body?.locationId !== "string") {
    return jsonResponse({ error: "invalid_location" }, 400);
  }

  const client = createRpcClient(supabaseUrl, anonKey, authorization);
  const acceptSignal = AbortSignal.any([request.signal, AbortSignal.timeout(ACCEPT_TIMEOUT_MS)]);
  let queued: DashboardRefreshSnapshot;
  try {
    const session = await fetch(endpoint(supabaseUrl, "/auth/v1/user"), {
      headers: authHeaders(anonKey, authorization),
      signal: acceptSignal,
    });
    if (session.status === 401 || session.status === 403) return accessFailure(session.status);
    if (!session.ok) return jsonResponse({ error: "refresh_unavailable" }, 503);

    queued = await client.rpc<DashboardRefreshSnapshot>(
      "queue_dashboard_refresh",
      { p_location_id: body.locationId },
      acceptSignal,
    );
  } catch (error) {
    if (error instanceof RefreshAccessError) return accessFailure(error.status);
    return jsonResponse({ error: "refresh_unavailable" }, 503);
  }

  const requestedVersion = queued?.requestedVersion;
  if (!version(requestedVersion) || queued.sourceVersion !== requestedVersion
    || (queued.status !== "queued" && queued.status !== "running")
    || !Number.isSafeInteger(queued.snapshotVersion) || queued.snapshotVersion < 0
    || queued.snapshotVersion >= requestedVersion) {
    return jsonResponse({ error: "refresh_unavailable" }, 503);
  }

  EdgeRuntime.waitUntil(
    processRefresh(client, body.locationId, requestedVersion).catch((error) => {
      console.error(
        "Dashboard refresh background task failed:",
        error instanceof Error ? error.message : "unknown_error",
      );
    }),
  );

  return jsonResponse(queued, 202);
});
