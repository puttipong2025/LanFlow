import { expect, test } from "@playwright/test";
import * as React from "react";
import type { IncomeExpense, Location, Profile } from "@/types";
import { loadSourceModule } from "./helpers/load-source-module";

const branch = "fd120000-0000-4000-8000-000000000001", owner = "fd120000-0000-4000-8000-000000000002";
const id = "fd120000-0000-4000-8000-000000000003";
function deferred<T>() { let resolve!: (value: T) => void; const promise = new Promise<T>(done => { resolve = done; }); return { promise, resolve }; }
const flush = () => new Promise<void>(resolve => setImmediate(resolve));
type Element = React.ReactElement<Record<string, unknown>>;
function nodes(node: unknown): Element[] {
  if (Array.isArray(node)) return node.flatMap(nodes);
  return React.isValidElement<Record<string, unknown>>(node) ? [node, ...nodes(node.props.children)] : [];
}
function text(node: unknown): string { return Array.isArray(node) ? node.map(text).join("") : React.isValidElement<Record<string, unknown>>(node) ? text(node.props.children) : typeof node === "string" ? node : ""; }

function screen() {
  const slots: unknown[] = [], initialized = new Set<number>();
  const effects: Array<() => void> = [];
  let cursor = 0, shared = 0;
  const read = deferred<Response>(), confirmation = deferred<{ locationId: string }>();
  const synced = deferred<{ status: "synced"; receipt: { id: string; serverBillNo: string; revisionNo: number } }>();
  const row: IncomeExpense = { id, clientTempId: "round4-sale", localBillNo: "LOCAL", serverBillNo: "SALE-ROUND4", syncStatus: "synced",
    idempotencyKey: "original", locationId: branch, type: "income", number: "1", txDate: "2026-12-04", title: "sale", cost: 1000,
    billOption: "บิลขาย", saleLineCount: 1, createdByUserId: owner, createdByName: "fixture", createdByPhone: "000",
    clientCreatedAt: "2026-12-04T00:00:00Z", clientRecordedAt: "2026-12-04T00:00:00Z", revisionNo: 1, recordStatus: "active" };
  const location: Location = { id: branch, code: "A", name: "branch A", active: true, kipSettings: { visible: true, rate: 600, revision: 1 } };
  const profile: Profile = { id: owner, name: "fixture", phone: "000", role: "super_admin", isActive: true, locationIds: [branch] };
  const source = loadSourceModule<typeof import("../src/components/income-expense/IncomeExpenseModule")>("src/components/income-expense/IncomeExpenseModule.tsx", {
    react: { ...React,
      useState: (initial: unknown) => { const index = cursor++; if (!initialized.has(index)) { initialized.add(index); slots[index] = typeof initial === "function" ? initial() : initial; }
        return [slots[index], (value: unknown) => { slots[index] = typeof value === "function" ? value(slots[index]) : value; }]; },
      useRef: (value: unknown) => { const index = cursor++; if (!initialized.has(index)) { initialized.add(index); slots[index] = { current: value }; } return slots[index]; },
      useEffect: (effect: () => void, deps: unknown[]) => { const index = cursor++, previous = slots[index] as unknown[] | undefined;
        if (!previous || deps.some((value, i) => value !== previous[i])) { slots[index] = deps; effects.push(effect); } },
    },
    "@/hooks/useIncomeExpense": { useIncomeExpense: () => ({ transactions: [row], hasMore: false, syncTransaction: async () => synced.promise }), IncomeExpenseStockShortageError: class extends Error {} },
    "@/hooks/useIncomeExpenseApprovals": { useIncomeExpenseApprovals: () => ({ keywords: [] }), getIncomeExpenseApprovalReasons: () => [] },
    "@/hooks/useCashBranchTransfers": { useCashBranchTransfers: () => ({ pendingTransfers: [] }) },
    "@/hooks/useBranchTransferReceipts": { useBranchTransferReceipts: () => ({ pendingTransfers: [] }) },
    "@/hooks/useCashTransferPdfShare": { useCashTransferPdfShare: () => ({}) },
    "@/hooks/useLocations": { useLocations: () => ({ locations: [location] }) },
    "@/hooks/useOnlineStatus": { useOnlineStatus: () => true },
    "@/hooks/usePerRecordSyncRetry": { usePerRecordSyncRetry: () => ({}) },
    "@/hooks/useSharePdf": { useSharePdf: () => ({ busy: false, sharePdf: async () => { shared++; return "shared"; } }) },
    "@/lib/auth-fetch": { authFetch: async () => read.promise },
    "@/lib/run-blocking-edit": { runBlockingEdit: (action: (signal: AbortSignal) => Promise<unknown>) => action(new AbortController().signal) },
    "@/lib/swal": { appSwal: { fire: async () => ({}) }, swalButtonClasses: {}, runBlockingAction: async (_label: string, action: () => unknown) => action() },
    "@/lib/income-expense/persist-submissions": { persistIncomeExpenseSubmissions: async (rows: IncomeExpense[]) => ({ pendingApprovalCount: 0, persistedTransactions: rows }) },
    sonner: { toast: { error: () => {}, success: () => {}, info: () => {} } },
  }, { window: { setTimeout: () => 0, clearTimeout: () => {} }, navigator: { onLine: true } });
  let props = { selectedLocation: location, profile, requestBranchCreate: async () => confirmation.promise };
  let tree: unknown;
  function render() { cursor = 0; tree = source.IncomeExpenseModule(props); for (const effect of effects.splice(0)) effect(); return tree; }
  function find(predicate: (props: Record<string, unknown>) => boolean) { const found = nodes(tree).find(node => predicate(node.props)); if (!found) throw new Error("Control not found"); return found.props; }
  function change(scope: "same" | "branch" | "owner" | "aba") {
    if (scope === "owner") props = { ...props, profile: { ...profile, id: "other-owner" } };
    if (scope === "branch" || scope === "aba") props = { ...props, selectedLocation: { ...location, id: "other-branch" } };
    render();
    if (scope === "aba") { props = { ...props, selectedLocation: location }; render(); }
    render();
  }
  render(); render();
  return { render, find, change, row, confirmation, synced, shared: () => shared,
    release: () => read.resolve(Response.json({ ...row, saleLines: [{ id, incomeSaleItemId: id, stockProductId: id, title: "product", quantity: 1, unitPrice: 1000, lineTotal: 1000, sequenceNo: 1 }] })),
    modal: () => nodes(tree).some(node => typeof node.props.title === "string" && node.props.title.startsWith("รายละเอียด SALE-ROUND4")),
    editModal: () => nodes(tree).some(node => typeof node.props.onSave === "function" && node.props.selectedLocation),
    exchangeModal: () => nodes(tree).some(node => typeof node.props.onSave === "function" && node.props.location && node.props.profile),
    paymentModal: () => nodes(tree).some(node => typeof node.type === "function" && node.type.name === "IncomePaymentDialog"),
  };
}

for (const scope of ["same", "branch", "owner", "aba"] as const) test(`sale save completion stays in its original scope=${scope}`, async () => {
  const h = screen();
  (h.find(props => typeof props.onClick === "function" && text(props.children).trim() === "เพิ่มรายรับ").onClick as () => void)();
  h.confirmation.resolve({ locationId: branch }); await flush(); h.render();
  const onSave = h.find(props => typeof props.onSave === "function" && Boolean(props.selectedLocation)).onSave as (rows: IncomeExpense[]) => Promise<boolean>;
  const pending = onSave([{ ...h.row, id: h.row.clientTempId, serverBillNo: undefined, revisionNo: 0, syncStatus: "pending" }]);
  await flush(); h.change(scope);
  h.synced.resolve({ status: "synced", receipt: { id, serverBillNo: "SALE-ROUND4", revisionNo: 1 } });
  expect(await pending).toBe(true); h.render();
  expect(h.paymentModal()).toBe(scope === "same");
});

for (const scope of ["branch", "owner", "aba"] as const) test(`an open sale detail closes after scope=${scope}`, async () => {
  const h = screen();
  (h.find(props => props.label === "ดูรายละเอียดบิลขาย").onClick as () => void)();
  h.release(); await flush(); h.render(); expect(h.modal()).toBe(true);
  h.change(scope); expect(h.modal()).toBe(false);
});

function decideRoute() {
  let calls = 0;
  const api = loadSourceModule<{ POST: (request: Request, context: { params: Promise<{ id: string }> }) => Promise<Response> }>(
    "src/app/api/lanflow/income-expense/approval-requests/[id]/decide/route.ts", {
      "@/lib/server/auth": { requireSystemManager: async () => ({ ok: true, supabase: { rpc: async () => {
        calls++; return { data: { status: "approved", requestId: id, incomeExpenseId: branch }, error: null };
      } } }) },
    });
  return { calls: () => calls, post: (body: BodyInit, headers?: HeadersInit) => api.POST(new Request("http://localhost/decide", { method: "POST", body, headers, duplex: "half" } as RequestInit), { params: Promise.resolve({ id }) }) };
}

test("approval decision refuses an oversized declared body before reading it", async () => {
  const api = decideRoute(); const response = await api.post("{}", { "Content-Length": "8193" });
  expect(response.status).toBe(413); expect(api.calls()).toBe(0);
});
test("approval decision cancels an oversized chunked body", async () => {
  let reads = 0, cancelled = false;
  const stream = new ReadableStream<Uint8Array>({ pull(controller) { reads++; if (reads === 5) controller.close(); else controller.enqueue(new Uint8Array(4096).fill(32)); }, cancel() { cancelled = true; } }, { highWaterMark: 0 });
  const api = decideRoute(); const response = await api.post(stream);
  expect(response.status).toBe(413); expect(cancelled).toBe(true); expect(reads).toBe(3); expect(api.calls()).toBe(0);
});
test("approval decision rejects invalid UTF-8 before altering a comment", async () => {
  const api = decideRoute();
  const response = await api.post(Buffer.concat([Buffer.from('{"decision":"approved","comment":"'), Buffer.from([0xff]), Buffer.from('"}')]));
  expect(response.status).toBe(400); expect(api.calls()).toBe(0);
});
test("approval decision keeps valid Thai text at the exact byte boundary", async () => {
  const api = decideRoute(), raw = JSON.stringify({ decision: "approved", comment: "เหตุผล 📋" });
  expect((await api.post(raw + " ".repeat(8192 - Buffer.byteLength(raw)))).status).toBe(200);
  expect(api.calls()).toBe(1);
});
test("approval decision retains malformed JSON rejection without invoking RPC", async () => {
  const api = decideRoute(); expect((await api.post("{")).status).toBe(400); expect(api.calls()).toBe(0);
});

for (const action of ["view", "edit", "pdf", "add", "exchange"] as const) for (const scope of ["same", "branch", "owner", "aba"] as const) {
  test(`${action} ignores a late result after scope=${scope}`, async () => {
    const h = screen();
    const button = h.find(props => action === "view" ? props.label === "ดูรายละเอียดบิลขาย"
      : action === "edit" ? props.label === "แก้ไข"
      : action === "pdf" ? props["aria-label"] === "แชร์ PDF บิลขาย SALE-ROUND4"
      : typeof props.onClick === "function" && text(props.children).trim() === (action === "add" ? "เพิ่มรายรับ" : "แลกเงิน"));
    (button.onClick as () => void)();
    h.change(scope);
    h.release(); h.confirmation.resolve({ locationId: branch });
    await flush(); h.render();
    const visible = action === "pdf" ? h.shared() > 0 : action === "view" ? h.modal()
      : action === "exchange" ? h.exchangeModal() : h.editModal();
    expect(visible).toBe(scope === "same");
  });
}
