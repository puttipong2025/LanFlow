import { bangkokDateString } from "@/lib/bangkok-date";
import { requireAuth } from "@/lib/server/auth";
import { chunkUniqueIds } from "@/lib/server/chunk-ids";
import { readAllSupabaseRowsByCreatedAt } from "@/lib/supabase-pages";
import { canAccessEvidenceLocation, evidenceError, noStoreJson, withEvidenceErrors } from "@/lib/server/weight-evidence";

export const dynamic = "force-dynamic";

export async function GET(request: Request) {
  return withEvidenceErrors(() => getTodayBills(request));
}

async function getTodayBills(request: Request) {
  const result = await requireAuth(request);
  if (!result.ok) return result.response;
  const locationId = (new URL(request.url).searchParams.get("locationId") ?? "").toLowerCase();
  if (!canAccessEvidenceLocation(result.auth, locationId)) {
    return evidenceError(403, "LOCATION_ACCESS_DENIED", "ไม่มีสิทธิ์เข้าถึงสาขานี้");
  }

  const businessDate = bangkokDateString();
  const bills = await readAllSupabaseRowsByCreatedAt((limit, before) => {
    let query = result.supabase
    .from("rubber_bills")
    .select("id, bill_no, server_bill_no, bill_date, customer_name, revision_no, evidence_completion_id, client_recorded_at, server_received_at, created_at, weight, deduct_weight, net_weight, average_price, deduction_total, net_total")
    .eq("location_id", locationId)
    .eq("bill_date", businessDate)
    .eq("record_status", "active")
    .is("source_rubber_export_id", null)
    .order("created_at", { ascending: false })
    .order("id", { ascending: false })
    .limit(limit);
    if (before) query = query.or(before);
    return query;
  });

  const billIds = bills.map((bill) => bill.id);
  const rowsByBillId = new Map<string, Array<{
    id: string; sequenceNo: number; label: string;
    weightIn: number | null; weightOut: number | null; netWeight: number | null;
  }>>();
  for (const ids of chunkUniqueIds(billIds)) {
    const rows = await readAllSupabaseRowsByCreatedAt((limit, before) => {
      let query = result.supabase
      .from("rubber_bill_items")
      .select("id, bill_id, created_at, sequence_no, description, weight_in, weight_out, net_weight")
      .in("bill_id", ids)
      .eq("item_type", "weigh")
      .order("created_at", { ascending: false })
      .order("id", { ascending: false })
      .limit(limit);
      if (before) query = query.or(before);
      return query;
    });
    for (const row of rows) {
      const weighRows = rowsByBillId.get(row.bill_id) ?? [];
      weighRows.push({
        id: row.id, sequenceNo: row.sequence_no,
        label: row.description ?? `ชั่ง ${row.sequence_no}`,
        weightIn: row.weight_in == null ? null : Number(row.weight_in),
        weightOut: row.weight_out == null ? null : Number(row.weight_out),
        netWeight: row.net_weight == null ? null : Number(row.net_weight),
      });
      rowsByBillId.set(row.bill_id, weighRows);
    }
  }
  for (const rows of rowsByBillId.values()) {
    rows.sort((a, b) => a.sequenceNo - b.sequenceNo || a.id.localeCompare(b.id));
  }

  const responseBills = bills.map((bill) => ({
    id: bill.id,
    billNo: bill.server_bill_no ?? bill.bill_no,
    customerName: bill.customer_name ?? "",
    billDate: bill.bill_date,
    matchingRecordedAt: bill.client_recorded_at ?? bill.server_received_at ?? bill.created_at,
    revisionNo: bill.revision_no,
    completionState: bill.evidence_completion_id == null ? "available" : "completed",
    weight: bill.weight == null ? null : Number(bill.weight),
    deductWeight: bill.deduct_weight == null ? null : Number(bill.deduct_weight),
    netWeight: bill.net_weight == null ? null : Number(bill.net_weight),
    averagePrice: bill.average_price == null ? null : Number(bill.average_price),
    deductionTotal: bill.deduction_total == null ? null : Number(bill.deduction_total),
    netTotal: bill.net_total == null ? null : Number(bill.net_total),
    weighRows: rowsByBillId.get(bill.id) ?? [],
  })).filter((bill) => bill.weighRows.length > 0);

  return noStoreJson({ businessDate, locationId, bills: responseBills });
}
