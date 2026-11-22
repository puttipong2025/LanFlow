import { expect, test } from "@playwright/test";
import { loadSourceModule } from "./helpers/load-source-module";

const locationId = "a4000000-0000-4000-8000-000000000001";
const billId = "a4000000-0000-4000-8000-000000000002";
const rowId = "a4000000-0000-4000-8000-000000000003";
const completionId = "a4000000-0000-4000-8000-000000000004";
const key = `${completionId}:1:${rowId}:rubber`;
const stored = { state: "stored", fileId: "file-a", webViewUrl: "https://drive.google.com/file/d/file-a/view" };

function harness(payload: unknown, lostAcknowledgment = false) {
  let mapping: unknown = null;
  let uploads = 0;
  let writes = 0;
  const route = loadSourceModule<typeof import("../src/app/api/lanflow/evidence/bills/[billId]/rows/[rowId]/[role]/backup/route")>(
    "src/app/api/lanflow/evidence/bills/[billId]/rows/[rowId]/[role]/backup/route.ts", {
      "@/lib/server/auth": { hasSystemManagerAccess: () => false,
        requireAuth: async () => ({ ok: true, auth: { locationIds: [locationId] }, supabase: {
          from: (table: string) => {
            const query = { select: () => query, eq: () => query, maybeSingle: async () => ({ error: null,
              data: table === "rubber_bills" ? { id: billId, revision_no: 1, record_status: "active", source_rubber_export_id: null, evidence_completion_id: completionId }
                : table === "rubber_bill_items" ? { id: rowId, sequence_no: 1 } : mapping }) };
            return query;
          },
          rpc: async () => {
            writes++;
            if (lostAcknowledgment) {
              mapping = { evidence_key: key, drive_file_id: stored.fileId, web_view_url: stored.webViewUrl };
              throw new Error("lost database response after commit");
            }
            return { data: payload, error: null };
          },
        } }) },
      "@/lib/server/google-drive": { uploadEvidenceImageToDrive: async () => {
        uploads++; return { fileId: stored.fileId, webViewLink: stored.webViewUrl };
      } },
    },
  );
  const post = () => {
    const form = new FormData();
    form.set("image", new File([new Uint8Array([0xff, 0xd8, 0xff])], "evidence.jpg", { type: "image/jpeg" }));
    return route.POST(new Request("http://local/backup", { method: "POST", body: form,
      headers: { "x-lanflow-location-id": locationId, "x-lanflow-completion-id": completionId, "x-lanflow-revision-no": "1" } }),
    { params: Promise.resolve({ billId, rowId, role: "rubber" }) });
  };
  return { post, uploads: () => uploads, writes: () => writes };
}

for (const payload of [{ state: "stored" }, { ...stored, fileId: "" }, { ...stored, webViewUrl: null }]) {
  test(`backup rejects incomplete stored success ${JSON.stringify(payload)}`, async () => {
    const h = harness(payload);
    const response = await h.post();
    expect(response.status).toBe(503);
    expect((await response.json()).error.retryable).toBe(true);
  });
}

test("backup control retains canonical successful metadata", async () => {
  const h = harness(stored);
  const response = await h.post();
  expect(response.status).toBe(200);
  expect(await response.json()).toEqual(stored);
});

test("a lost database acknowledgment after upload retries without uploading or writing twice", async () => {
  const h = harness(stored, true);
  expect((await h.post()).status).toBe(503);
  const retry = await h.post();
  expect(retry.status).toBe(200);
  expect(await retry.json()).toEqual({ ...stored, state: "uploaded" });
  expect(h.uploads()).toBe(1);
  expect(h.writes()).toBe(1);
});
