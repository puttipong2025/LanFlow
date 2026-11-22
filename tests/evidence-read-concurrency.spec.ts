import { expect, test } from "@playwright/test";
import { loadSourceModule } from "./helpers/load-source-module";
import { evidenceLocationId, evidenceReadRows, evidenceReadFixture } from "./helpers/evidence-read-fixture";

for (const [billCount, rowCount] of [[502, 1], [1, 502]]) {
  test(`unchanged multi-page data remains complete (${billCount} bills x ${rowCount} rows)`, async () => {
    const fixture = evidenceReadFixture(evidenceReadRows(billCount, rowCount));
    const route = loadSourceModule<typeof import("../src/app/api/lanflow/evidence/today-bills/route")>(
      "src/app/api/lanflow/evidence/today-bills/route.ts", {
        "@/lib/server/auth": { hasSystemManagerAccess: () => false,
          requireAuth: async () => ({ ok: true, auth: { locationIds: [evidenceLocationId] }, supabase: fixture.supabase }) },
      },
    );
    const response = await route.GET(new Request(`http://local/today?locationId=${evidenceLocationId}`));
    expect(response.status).toBe(200);
    const body = await response.json();
    expect(body.bills).toHaveLength(billCount);
    expect(body.bills.every((bill: { weighRows: unknown[] }) => bill.weighRows.length === rowCount)).toBe(true);
    for (const bill of body.bills) {
      expect(bill.weighRows.map((row: { sequenceNo: number }) => row.sequenceNo))
        .toEqual(Array.from({ length: rowCount }, (_, index) => index + 1));
    }
  });
}

for (const mutation of ["bill-insert", "bill-delete", "row-delete"] as const) {
  test(`today-bills does not skip surviving work or duplicate bills during ${mutation}`, async () => {
    const data = evidenceReadRows(mutation === "row-delete" ? 1 : 502, mutation === "row-delete" ? 502 : 1);
    const expected = mutation === "row-delete" ? [...data.rubber_bill_items] : [...data.rubber_bills];
    const removedId = expected[250].id;
    const target = mutation === "row-delete" ? "rubber_bill_items" : "rubber_bills";
    const fixture = evidenceReadFixture(data, { beforeRead: (table, page) => {
      if (table !== target || page !== 2) return;
      if (mutation === "bill-insert") {
        data.rubber_bills.unshift({ ...data.rubber_bills[0], id: "a1000000-0000-4000-8000-999999999999", created_at: "2026-11-22T01:00:00Z" });
      } else data[table] = data[table].filter(row => row.id !== removedId);
    } });
    const route = loadSourceModule<typeof import("../src/app/api/lanflow/evidence/today-bills/route")>(
      "src/app/api/lanflow/evidence/today-bills/route.ts", {
        "@/lib/server/auth": { hasSystemManagerAccess: () => false,
          requireAuth: async () => ({ ok: true, auth: { locationIds: [evidenceLocationId] }, supabase: fixture.supabase }) },
      },
    );
    const response = await route.GET(new Request(`http://local/today?locationId=${evidenceLocationId}`));
    expect(response.status).toBe(200);
    const result = await response.json();
    const rows: Array<{ id: string }> = mutation === "row-delete" ? result.bills[0].weighRows : result.bills;
    const ids = rows.map(row => row.id);
    expect(new Set(ids).size).toBe(ids.length);
    const surviving = expected.filter(row => mutation === "bill-insert" || row.id !== removedId).map(row => row.id);
    expect(surviving.filter(id => !ids.includes(id))).toEqual([]);
  });
}
