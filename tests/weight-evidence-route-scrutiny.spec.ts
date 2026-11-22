import { expect, test } from "@playwright/test";
import { loadSourceModule } from "./helpers/load-source-module";
import { evidenceReadRows, evidenceReadFixture } from "./helpers/evidence-read-fixture";
import {
  canAccessEvidenceLocation, parseBackupIdentityHeaders, parseCompletionClaimPayload,
  parseEvidenceRevision,
} from "../src/lib/server/weight-evidence";

const locationId = "a1000000-0000-4000-8000-000000000001";
const billId = "a1000000-0000-4000-8000-000000000002";
const completionId = "a1000000-0000-4000-8000-000000000003";
const auth = { id: "operator", sub: "operator", role: "admin", locationIds: [locationId], canAccessSystemManager: false };

function authBoundary(supabase: unknown) {
  return {
    requireAuth: async () => ({ ok: true, auth, supabase }),
    hasSystemManagerAccess: () => false,
  };
}

for (const [billCount, rowCount] of [[2, 2], [1001, 1], [1, 1001]]) {
  test(`today-bills returns complete work beyond the database cap (${billCount} bills x ${rowCount} rows)`, async () => {
    const { supabase, idBatchSizes } = evidenceReadFixture(evidenceReadRows(billCount, rowCount));
    const route = loadSourceModule<typeof import("../src/app/api/lanflow/evidence/today-bills/route")>(
      "src/app/api/lanflow/evidence/today-bills/route.ts", { "@/lib/server/auth": authBoundary(supabase) },
    );
    const response = await route.GET(new Request(`http://local/today-bills?locationId=${locationId}`));
    expect(response.status).toBe(200);
    const body = await response.json();
    expect(body.bills).toHaveLength(billCount);
    expect(body.bills.every((bill: { weighRows: unknown[] }) => bill.weighRows.length === rowCount)).toBe(true);
    expect(idBatchSizes.every(size => size <= 100)).toBe(true);
  });
}

for (const revision of [null, "", "0x0", "1e0", "2147483648"]) {
  test(`backup identity rejects missing or noncanonical/out-of-range revision ${JSON.stringify(revision)}`, () => {
    const headers = new Headers({ "x-lanflow-location-id": locationId, "x-lanflow-completion-id": completionId });
    if (revision !== null) headers.set("x-lanflow-revision-no", revision);
    expect(parseBackupIdentityHeaders(headers)).toBeNull();
  });
  test(`status rejects invalid revision ${JSON.stringify(revision)} before querying`, async () => {
    let queries = 0;
    const route = loadSourceModule<typeof import("../src/app/api/lanflow/evidence/bills/[billId]/status/route")>(
      "src/app/api/lanflow/evidence/bills/[billId]/status/route.ts", {
        "@/lib/server/auth": authBoundary({ from: () => { queries++; throw new Error("must not query"); } }),
      },
    );
    const query = new URLSearchParams({ locationId, completionId });
    if (revision !== null) query.set("revisionNo", revision);
    const result = await route.GET(new Request(`http://local/status?${query}`), { params: Promise.resolve({ billId }) });
    expect(result.status).toBe(400);
    expect(queries).toBe(0);
  });
}

test("evidence identifiers preserve PostgreSQL UUID casing semantics", () => {
  const profile: Parameters<typeof canAccessEvidenceLocation>[0] = {
    sub: "operator", role: "admin", locationIds: [locationId], primaryLocationId: locationId,
    name: "Operator", phone: "0800000000", canAccessSystemManager: false, canAccessMoneyTransfer: false,
    canManageTimePayroll: false, canManageRubberExports: false,
  };
  expect(canAccessEvidenceLocation(profile, locationId.toUpperCase())).toBe(true);
  expect(parseCompletionClaimPayload({ locationId: locationId.toUpperCase(), completionId: completionId.toUpperCase(), revisionNo: 0 }))
    .toMatchObject({ locationId, completionId });
});

test("claim rejects PostgreSQL integer overflow before calling the database", () => {
  expect(parseCompletionClaimPayload({ locationId, completionId, revisionNo: 2147483648 })).toBeNull();
  expect(parseCompletionClaimPayload({ locationId, completionId, revisionNo: 0, manualCorrectionCount: 2147483648 })).toBeNull();
});

test("valid revisions including zero remain supported and foreign branches remain denied", () => {
  for (const revisionNo of [0, 1, 2147483647]) {
    expect(parseEvidenceRevision(String(revisionNo))).toBe(revisionNo);
    expect(parseBackupIdentityHeaders(new Headers({ "x-lanflow-location-id": locationId,
      "x-lanflow-completion-id": completionId, "x-lanflow-revision-no": String(revisionNo) })))
      .toMatchObject({ revisionNo });
  }
  const profile: Parameters<typeof canAccessEvidenceLocation>[0] = {
    sub: "operator", role: "admin", locationIds: [locationId], primaryLocationId: locationId,
    name: "Operator", phone: "0800000000", canAccessSystemManager: false, canAccessMoneyTransfer: false,
    canManageTimePayroll: false, canManageRubberExports: false,
  };
  expect(canAccessEvidenceLocation(profile, billId)).toBe(false);
});

for (const owner of [null, completionId, billId]) {
  test(`status recognizes valid zero and ownership ${String(owner)}`, async () => {
    const builder = {
      select: () => builder, eq: () => builder,
      maybeSingle: async () => ({ data: { revision_no: 0, record_status: "active", evidence_completion_id: owner }, error: null }),
    };
    const route = loadSourceModule<typeof import("../src/app/api/lanflow/evidence/bills/[billId]/status/route")>(
      "src/app/api/lanflow/evidence/bills/[billId]/status/route.ts", {
        "@/lib/server/auth": authBoundary({ from: () => builder }),
      },
    );
    const query = new URLSearchParams({ locationId: locationId.toUpperCase(), completionId: completionId.toUpperCase(), revisionNo: "0" });
    const response = await route.GET(new Request(`http://local/status?${query}`), { params: Promise.resolve({ billId }) });
    expect(response.status).toBe(200);
    expect(await response.json()).toMatchObject({ currentRevisionNo: 0,
      state: owner === null ? "available" : owner === completionId ? "owned" : "owned_by_other" });
  });
}

for (const failTable of ["rubber_bills", "rubber_bill_items"]) {
  test(`today-bills never publishes partial results after a late ${failTable} page failure`, async () => {
    const data = failTable === "rubber_bills" ? evidenceReadRows(501, 1) : evidenceReadRows(1, 501);
    const { supabase, reads } = evidenceReadFixture(data, { failPage: (table, page) => table === failTable && page === 2 });
    const route = loadSourceModule<typeof import("../src/app/api/lanflow/evidence/today-bills/route")>(
      "src/app/api/lanflow/evidence/today-bills/route.ts", { "@/lib/server/auth": authBoundary(supabase) },
    );
    const response = await route.GET(new Request(`http://local/today-bills?locationId=${locationId}`));
    expect(response.status).toBe(503);
    expect(await response.text()).not.toContain("private page diagnostics");
    if (failTable === "rubber_bill_items") expect(reads.rubber_bill_items).toBe(2);
  });
}

for (const action of ["claim", "release", "status", "today-bills", "backup"] as const) {
  test(`${action} contains thrown transport errors in retryable JSON`, async () => {
    const file = action === "today-bills" ? `src/app/api/lanflow/evidence/today-bills/route.ts`
      : action === "backup" ? "src/app/api/lanflow/evidence/bills/[billId]/rows/[rowId]/[role]/backup/route.ts"
      : `src/app/api/lanflow/evidence/bills/[billId]/${action}/route.ts`;
    const fail = () => { throw new Error("private transport diagnostics"); };
    const route = loadSourceModule<{ GET: (...args: unknown[]) => Promise<Response>; POST: (...args: unknown[]) => Promise<Response> }>(file, {
      "@/lib/server/auth": authBoundary({ rpc: fail, from: fail }),
      "@/lib/server/google-drive": { uploadEvidenceImageToDrive: fail },
    });
    const query = new URLSearchParams({ locationId, completionId, revisionNo: "0" });
    const method = action === "claim" || action === "release" ? "POST" : "GET";
    const request = new Request(`http://local/api?${query}`, {
      method, headers: { "content-type": "application/json", "x-lanflow-location-id": locationId,
        "x-lanflow-completion-id": completionId, "x-lanflow-revision-no": "0" },
      ...(method === "POST" ? { body: JSON.stringify({ locationId, completionId, revisionNo: 0 }) } : {}),
    });
    const response = await route[method](request, { params: Promise.resolve({ billId,
      rowId: "a1000000-0000-4000-8000-000000000004", role: "rubber" }) });
    expect(response.status).toBe(503);
    expect(response.headers.get("cache-control")).toContain("no-store");
    const body = await response.json();
    expect(body.error.retryable).toBe(true);
    expect(JSON.stringify(body)).not.toContain("private transport diagnostics");
  });
}
