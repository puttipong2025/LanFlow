import { expect, test } from "@playwright/test";
import { NextResponse } from "next/server";
import { createHash } from "node:crypto";
import { loadSourceModule } from "../helpers/load-source-module";
import { bankImage } from "../../src/lib/server/cash-count-bank-ocr";
import { isUuid } from "../../src/lib/validation/primitives";

const id = "cc310000-0000-4000-8000-000000000001";
const bytes = Buffer.from("iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAusB9Wl6nT8AAAAASUVORK5CYII=", "base64");
type Step = "session" | "evidence" | "reserve" | "reserved-read" | "upload-start" | "upload-mark";

function harness(failure: Step | null = null) {
  let fault = failure, missingSession = false, missingEvidence = false;
  let rpcCalls = 0, reservations = 0;
  const uploads: string[] = [];
  const session = { location_id: id, status: "active", expires_at: "2099-01-01T00:00:00Z" };
  const evidence = { slot_id: id, image_sha256: createHash("sha256").update(bytes).digest("hex"), drive_file_id: null as string | null, drive_uploaded_at: null as string | null };
  const error = { code: "57014", message: "private database transport diagnostic" };
  const admin = { from(table: string) {
    let columns = "", patch: Record<string, unknown> | null = null;
    const read = async () => {
      const step = table === "cash_count_sessions" ? "session" : columns === "*" ? "evidence" : "reserved-read";
      return { data: fault === step ? null : table === "cash_count_sessions" ? missingSession ? null : { ...session } : missingEvidence ? null : { ...evidence }, error: fault === step ? error : null };
    };
    const query = {
      select(value: string) { columns = value; return query; }, eq() { return query; }, is() { return query; },
      update(value: Record<string, unknown>) { patch = value; return query; },
      single: read, maybeSingle: read,
      then(resolve: (result: unknown) => unknown) {
        const step = patch?.drive_file_id ? "reserve" : patch?.upload_started_at ? "upload-start" : "upload-mark";
        if (fault !== step) Object.assign(evidence, patch);
        return Promise.resolve({ error: fault === step ? error : null }).then(resolve);
      },
    };
    return query;
  } };
  const route = loadSourceModule<{ POST: (request: Request) => Promise<Response> }>("src/app/api/lanflow/cash-counts/route.ts", {
    "next/server": { NextResponse, after: () => undefined },
    "@/lib/server/auth": { requireAuth: async () => ({ ok: true, auth: { sub: id, locationIds: [id] }, supabase: {
      rpc: async () => { rpcCalls++; return { data: { id }, error: null }; },
    } }) },
    "@/lib/server/cash-count-evidence-cleanup": {},
    "./supabase-admin": { createSupabaseAdminClient: () => admin },
    "./cash-count-bank-ocr": { bankImage }, "./management-route-error": { isUuid },
    "./google-drive": {
      reservePrivateDriveFileId: async () => { reservations++; return "reserved-file"; },
      uploadPrivateImageToDrive: async (_bytes: Buffer, _type: string, _name: string, fileId: string) => { uploads.push(fileId); return { fileId }; },
    },
  });
  async function submit() {
    const form = new FormData(); form.set("sessionId", id); form.set("evidenceId", id); form.set("confirmed", "true");
    form.set("actualCounts", JSON.stringify({ "1000": 1, "500": 0, "100": 0, "50": 0, "20": 0, "10": 0, "5": 0, "2": 0, "1": 0 }));
    form.set("image", new File([bytes], "bank.png", { type: "image/png" }));
    return route.POST(new Request("http://localhost", { method: "POST", body: form }));
  }
  return { submit, session, evidence, uploads, calls: () => rpcCalls, reservations: () => reservations,
    recover: () => { fault = null; }, removeSession: () => { missingSession = true; }, removeEvidence: () => { missingEvidence = true; } };
}

for (const step of ["session", "evidence", "reserve", "reserved-read", "upload-start", "upload-mark"] as const) {
  test(`multipart ${step} database failure returns private 503 and submits only after recovery`, async () => {
    const h = harness(step);
    const response = await h.submit();
    expect(response.status).toBe(503);
    expect(response.headers.get("Cache-Control")).toContain("no-store");
    expect(JSON.stringify(await response.json())).not.toMatch(/private|ไม่มีสิทธิ์|รูปไม่ตรง/);
    expect(h.calls()).toBe(0);
    if (step === "session" || step === "evidence") { expect(h.reservations()).toBe(0); expect(h.uploads).toHaveLength(0); }
    h.recover();
    expect((await h.submit()).status).toBe(201);
    expect(h.calls()).toBe(1);
    expect(h.reservations()).toBe(step === "reserve" ? 2 : 1);
    expect(h.uploads).toHaveLength(step === "upload-mark" ? 2 : 1);
    expect(h.uploads.every((fileId) => fileId === "reserved-file")).toBe(true);
  });
}

test("multipart genuine missing data, mismatched image and expiry retain client errors", async () => {
  const missing = harness(); missing.removeSession();
  expect((await missing.submit()).status).toBe(403);
  const missingEvidence = harness(); missingEvidence.removeEvidence();
  expect((await missingEvidence.submit()).status).toBe(400);
  const swapped = harness(); swapped.evidence.image_sha256 = "b".repeat(64);
  expect((await swapped.submit()).status).toBe(400);
  const expired = harness(); expired.session.expires_at = "2000-01-01T00:00:00Z";
  expect((await expired.submit()).status).toBe(409);
  expect([missing, missingEvidence, swapped, expired].every((h) => h.uploads.length === 0)).toBe(true);
});
