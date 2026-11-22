import { expect, test } from "@playwright/test";
import { loadSourceModule } from "./helpers/load-source-module";

const env = { GOOGLE_CLIENT_ID: "fixture", GOOGLE_CLIENT_SECRET: "fixture", GOOGLE_REFRESH_TOKEN: "fixture", GOOGLE_DRIVE_FOLDER_ID: "folder" };
type Drive = typeof import("../src/lib/server/google-drive");

test("sequential callers already reuse a valid cached token", async () => {
  let refreshes = 0;
  const drive = loadSourceModule<Drive>("src/lib/server/google-drive.ts", {}, {
    process: { env }, fetch: async (url: string) => {
      if (url.includes("oauth2")) { refreshes++; return Response.json({ access_token: "token", expires_in: 3600 }); }
      return Response.json({ ids: ["reserved-id"] });
    },
  });
  await drive.reservePrivateDriveFileId();
  await drive.reservePrivateDriveFileId();
  expect(refreshes).toBe(1);
});

for (const action of ["claim", "release"] as const) {
  const states = action === "claim" ? ["inactive", "stale", "owned", "owned_by_other"] : ["inactive", "stale", "released", "not_owner"];
  for (const state of states) {
    test(`${action} control preserves canonical ${state} response`, async () => {
      const locationId = "a2000000-0000-4000-8000-000000000001";
      const payload = { state, ...(state === "inactive" ? {} : { currentRevisionNo: 0 }) };
      const route = loadSourceModule<{ POST: (request: Request, context: unknown) => Promise<Response> }>(
        `src/app/api/lanflow/evidence/bills/[billId]/${action}/route.ts`, {
          "@/lib/server/auth": { hasSystemManagerAccess: () => false,
            requireAuth: async () => ({ ok: true, auth: { locationIds: [locationId] },
              supabase: { rpc: async () => ({ data: payload, error: null }) } }) },
        },
      );
      const response = await route.POST(new Request("http://local/completion", {
        method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({
          locationId, completionId: "a2000000-0000-4000-8000-000000000002", revisionNo: 0,
        }),
      }), { params: Promise.resolve({ billId: "a2000000-0000-4000-8000-000000000003" }) });
      expect(response.status).toBe(200);
      expect(await response.json()).toEqual(payload);
    });
  }
}

test("concurrent Drive callers share a single OAuth refresh", async () => {
  let refreshes = 0;
  let release: () => void = () => {};
  const gate = new Promise<void>(resolve => { release = resolve; });
  const drive = loadSourceModule<Drive>("src/lib/server/google-drive.ts", {}, {
    process: { env }, fetch: async (url: string) => {
      if (url.includes("oauth2")) { refreshes++; await gate; return Response.json({ access_token: "token", expires_in: 3600 }); }
      return Response.json({ ids: ["reserved-id"] });
    },
  });
  const requests = Array.from({ length: 4 }, () => drive.reservePrivateDriveFileId());
  release();
  expect(await Promise.all(requests)).toEqual(Array(4).fill("reserved-id"));
  expect(refreshes).toBe(1);
});

for (const payload of [{ expires_in: 3600 }, { access_token: "", expires_in: 3600 }, { access_token: "token", expires_in: "bad" }]) {
  test(`malformed OAuth success is rejected before Drive access ${JSON.stringify(payload)}`, async () => {
    let driveCalls = 0;
    const drive = loadSourceModule<Drive>("src/lib/server/google-drive.ts", {}, {
      process: { env }, fetch: async (url: string) => {
        if (url.includes("oauth2")) return Response.json(payload);
        driveCalls++; return Response.json({ ids: ["reserved-id"] });
      },
    });
    const failure = await drive.reservePrivateDriveFileId().then(() => null, (error: Error) => error.message);
    expect(failure).toBe("Drive OAuth returned an invalid token");
    expect(driveCalls).toBe(0);
  });
}

for (const phase of ["oauth", "lookup", "upload", "permission"] as const) {
  test(`stalled evidence ${phase} request is bounded by an abort deadline`, async () => {
    const drive = loadSourceModule<Drive>("src/lib/server/google-drive.ts", {}, {
      process: { env },
      AbortSignal: { timeout: () => AbortSignal.timeout(1), any: AbortSignal.any.bind(AbortSignal) },
      fetch: async (url: string, init?: RequestInit) => {
        const stage = url.includes("oauth2") ? "oauth" : url.includes("/permissions") ? "permission"
          : url.includes("upload/drive") ? "upload" : "lookup";
        if (stage === phase) {
          if (!init?.signal) throw new Error(`missing deadline:${phase}`);
          return new Promise<Response>((_resolve, reject) => {
            const abort = () => reject(new Error(`aborted:${phase}`));
            if (init.signal!.aborted) abort(); else init.signal!.addEventListener("abort", abort, { once: true });
          });
        }
        if (stage === "oauth") return Response.json({ access_token: "token", expires_in: 3600 });
        if (stage === "lookup") return Response.json({ files: [] });
        if (stage === "upload") return Response.json({ id: "file" });
        return Response.json({});
      },
    });
    const failure = await drive.uploadEvidenceImageToDrive(Buffer.from([1, 2]), "image/jpeg", "evidence.jpg", "key")
      .then(() => null, (error: Error) => error.message);
    expect(failure).toBe(`aborted:${phase}`);
  });
}

test("a shared failed token refresh is cleared so the next caller can retry", async () => {
  let refreshes = 0;
  const drive = loadSourceModule<Drive>("src/lib/server/google-drive.ts", {}, {
    process: { env }, fetch: async (url: string) => {
      if (url.includes("oauth2")) {
        refreshes++;
        return refreshes === 1 ? Response.json({}, { status: 503 })
          : Response.json({ access_token: "token", expires_in: 3600 });
      }
      return Response.json({ ids: ["reserved-id"] });
    },
  });
  const outcomes = await Promise.all(Array.from({ length: 4 }, () => drive.reservePrivateDriveFileId()
    .then(() => "success", (error: Error) => error.message)));
  expect(outcomes).toEqual(Array(4).fill("Drive OAuth refresh failed"));
  expect(refreshes).toBe(1);
  expect(await drive.reservePrivateDriveFileId()).toBe("reserved-id");
  expect(refreshes).toBe(2);
});

test("private image downloads retain caller cancellation alongside the timeout", async () => {
  const controller = new AbortController();
  const drive = loadSourceModule<Drive>("src/lib/server/google-drive.ts", {}, {
    process: { env }, fetch: async (url: string, init?: RequestInit) => {
      if (url.includes("oauth2")) return Response.json({ access_token: "token", expires_in: 3600 });
      if (url.includes("generateIds")) return Response.json({ ids: ["reserved-id"] });
      expect(init?.signal).toBeTruthy();
      return new Promise<Response>((_resolve, reject) => {
        const abort = () => reject(new Error("caller cancelled"));
        if (init!.signal!.aborted) abort(); else init!.signal!.addEventListener("abort", abort, { once: true });
      });
    },
  });
  await drive.reservePrivateDriveFileId();
  const download = drive.downloadPrivateImageFromDrive("file", controller.signal);
  controller.abort();
  expect(await download.then(() => null, (error: Error) => error.message)).toBe("caller cancelled");
});

for (const action of ["claim", "release"] as const) {
  for (const payload of [null, { state: "unexpected" }, { state: "owned", currentRevisionNo: "0" }]) {
    test(`${action} rejects malformed successful RPC data ${JSON.stringify(payload)}`, async () => {
      const locationId = "a2000000-0000-4000-8000-000000000001";
      const path = `src/app/api/lanflow/evidence/bills/[billId]/${action}/route.ts`;
      const route = loadSourceModule<{ POST: (request: Request, context: unknown) => Promise<Response> }>(path, {
        "@/lib/server/auth": {
          requireAuth: async () => ({ ok: true, auth: { locationIds: [locationId] },
            supabase: { rpc: async () => ({ data: payload, error: null }) } }),
          hasSystemManagerAccess: () => false,
        },
      });
      const response = await route.POST(new Request("http://local/completion", {
        method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({
          locationId, completionId: "a2000000-0000-4000-8000-000000000002", revisionNo: 0,
        }),
      }), { params: Promise.resolve({ billId: "a2000000-0000-4000-8000-000000000003" }) });
      expect(response.status).toBe(503);
      const data = await response.json();
      expect(data.error.retryable).toBe(true);
    });
  }
}
