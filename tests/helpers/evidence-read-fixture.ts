import { bangkokDateString } from "../../src/lib/bangkok-date";

export type EvidenceReadRow = { id: string; created_at: string; [column: string]: unknown };
export const evidenceLocationId = "a1000000-0000-4000-8000-000000000001";

export function evidenceReadRows(billCount: number, rowsPerBill: number) {
  const bills: EvidenceReadRow[] = Array.from({ length: billCount }, (_, index) => ({
    id: `a1000000-0000-4000-8000-${String(index + 100).padStart(12, "0")}`,
    revision_no: 0, customer_name: `Customer ${index}`, created_at: "2026-11-22T00:00:00Z",
    location_id: evidenceLocationId, bill_date: bangkokDateString(), record_status: "active", source_rubber_export_id: null,
  }));
  const rows: EvidenceReadRow[] = bills.flatMap((bill, billIndex) => Array.from({ length: rowsPerBill }, (_, index) => ({
    id: `a3000000-0000-4000-8000-${String(billIndex * rowsPerBill + index + 1).padStart(12, "0")}`,
    bill_id: bill.id, item_type: "weigh", created_at: "2026-11-22T00:00:00Z", sequence_no: index + 1, net_weight: 1,
  })));
  return { rubber_bills: bills, rubber_bill_items: rows };
}

export function evidenceReadFixture(data: ReturnType<typeof evidenceReadRows>, options: {
  beforeRead?: (table: keyof typeof data, page: number) => void;
  failPage?: (table: keyof typeof data, page: number) => boolean;
} = {}) {
  const idBatchSizes: number[] = [];
  const reads = { rubber_bills: 0, rubber_bill_items: 0 };
  const supabase = { from: (table: keyof typeof data) => {
    const filters: Array<(row: EvidenceReadRow) => boolean> = [];
    const orders: Array<{ column: string; ascending: boolean }> = [];
    let offset = 0;
    let limit = 1000;
    const query = {
      select: () => query,
      eq: (column: string, value: unknown) => { filters.push(row => row[column] === value); return query; },
      is: (column: string, value: unknown) => { filters.push(row => row[column] === value); return query; },
      in: (column: string, ids: string[]) => {
        idBatchSizes.push(ids.length); filters.push(row => ids.includes(String(row[column]))); return query;
      },
      order: (column: string, options?: { ascending?: boolean }) => {
        orders.push({ column, ascending: options?.ascending !== false }); return query;
      },
      range: (from: number, to: number) => { offset = from; limit = to - from + 1; return query; },
      limit: (size: number) => { limit = size; return query; },
      or: (cursor: string) => {
        const match = /^created_at\.lt\.(.+),and\(created_at\.eq\.(.+),id\.lt\.([^)]+)\)$/.exec(cursor);
        if (!match) throw new Error(`Unexpected test cursor: ${cursor}`);
        filters.push(row => Date.parse(row.created_at) < Date.parse(match[1])
          || (Date.parse(row.created_at) === Date.parse(match[2]) && row.id < match[3]));
        return query;
      },
      then: (resolve: (value: unknown) => unknown) => {
        const page = ++reads[table];
        options.beforeRead?.(table, page);
        if (options.failPage?.(table, page)) return Promise.resolve({ data: null,
          error: { message: "private page diagnostics" } }).then(resolve);
        const sorted = data[table].filter(row => filters.every(filter => filter(row))).sort((a, b) => {
          for (const { column, ascending } of orders) {
            const left = a[column], right = b[column];
            const result = typeof left === "number" && typeof right === "number" ? left - right
              : String(left).localeCompare(String(right));
            if (result) return ascending ? result : -result;
          }
          return 0;
        });
        return Promise.resolve({ data: sorted.slice(offset, offset + Math.min(limit, 1000)), error: null }).then(resolve);
      },
    };
    return query;
  } };
  return { supabase, reads, idBatchSizes };
}
