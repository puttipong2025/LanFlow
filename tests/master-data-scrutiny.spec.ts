import { expect, test } from "@playwright/test";
import { loadSourceModule } from "./helpers/load-source-module";

const id = "8d080000-0000-4000-8000-000000000001";

function permissionRoute(options: { error?: { code: string; message: string }; throws?: boolean; transportSyntax?: boolean; denied?: boolean } = {}) {
  const calls: unknown[] = [];
  const { PATCH } = loadSourceModule<typeof import("../src/app/api/lanflow/admin/users/[id]/master-data-access/route")>(
    "src/app/api/lanflow/admin/users/[id]/master-data-access/route.ts", {
      "@/lib/server/auth": { requireSystemManager: async () => options.denied
        ? { ok: false, response: Response.json({ error: "Denied" }, { status: 403 }) }
        : { ok: true, supabase: { rpc: async (...args: unknown[]) => {
          calls.push(args);
          if (options.transportSyntax) throw new SyntaxError("Invalid upstream JSON");
          if (options.throws) throw new Error("private.master_data_commands transport detail");
          return { data: true, error: options.error ?? null };
        } } } },
    }, { JSON, SyntaxError },
  );
  const send = (body = JSON.stringify({ canManageMasterData: true }), pathId = id) => PATCH(
    new Request("http://local", { method: "PATCH", body }) as never,
    { params: Promise.resolve({ id: pathId }) },
  );
  return { calls, send, PATCH };
}

test("permission route redacts unexpected database diagnostics and disables caching", async () => {
  const f = permissionRoute({ error: { code: "XX000", message: "private.master_data_commands secret diagnostic" } });
  const response = await f.send();
  expect(response.status).toBe(500);
  expect(await response.text()).not.toContain("private.master_data_commands");
  expect(response.headers.get("cache-control")).toContain("no-store");
});

test("permission route contains thrown transport failures in JSON", async () => {
  const f = permissionRoute({ throws: true });
  const response = await f.send();
  expect(response.status).toBe(503);
  expect(response.headers.get("content-type")).toContain("application/json");
  expect(await response.text()).not.toContain("private.master_data_commands");
});

test("upstream JSON decode failures are retryable; malformed request JSON remains a client error", async () => {
  const upstream = permissionRoute({ transportSyntax: true });
  expect((await upstream.send()).status).toBe(503);
  const client = permissionRoute();
  expect((await client.send("{")).status).toBe(400);
  expect(client.calls).toEqual([]);
});

test("permission route bounds a streamed body before calling RPC", async () => {
  const f = permissionRoute();
  const response = await f.send(JSON.stringify({ canManageMasterData: true, padding: "x".repeat(4096) }));
  expect(response.status).toBe(413);
  expect(f.calls).toEqual([]);
});

test("permission route rejects invalid UTF-8 instead of replacing malformed bytes", async () => {
  const f = permissionRoute();
  const body = Buffer.concat([Buffer.from('{"canManageMasterData":true,"padding":"'), Buffer.from([0xff]), Buffer.from('"}')]);
  const response = await f.PATCH(new Request("http://local", { method: "PATCH", body }) as never,
    { params: Promise.resolve({ id }) });
  expect(response.status).toBe(400);
  expect(f.calls).toEqual([]);
});

test("permission route authorization still precedes body parsing", async () => {
  const f = permissionRoute({ denied: true });
  expect((await f.send("not json")).status).toBe(403);
  expect(f.calls).toEqual([]);
});

test("permission route still rejects malformed IDs and accepts ordinary valid requests", async () => {
  const f = permissionRoute();
  expect((await f.send(undefined, "invalid")).status).toBe(400);
  expect(f.calls).toEqual([]);
  expect((await f.send()).status).toBe(200);
  expect(f.calls).toHaveLength(1);
});
