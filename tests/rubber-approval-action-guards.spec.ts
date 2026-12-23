import { purchaseContextDependencies } from "./helpers/purchase-context";
import { expect, test } from "@playwright/test";
import { QueryClient, QueryObserver } from "@tanstack/react-query";
import { createElement, type ReactNode } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { loadSourceModule } from "./helpers/load-source-module";

test("the branch loader rejects invalid feed pages and mismatched approval identities", async () => {
  const id = "81000000-0000-4000-8000-000000000001";
  const row = {
    id, location_id: id, row_kind: "bill", work_identity: `bill:${id}`,
    operational_sort_at: "2026-11-09T00:00:00Z", approval_pending: true, approval_request_id: id,
    approval_operation: "update",
  };
  const create = { ...row, row_kind: "approval_create", work_identity: `approval:${id}`, approval_operation: "create", revision_no: 0 };
  const first = { rows: [row], hasMore: true, nextCursor: "next" };
  const end = { rows: [], hasMore: false, nextCursor: null };
  const other = "81000000-0000-4000-8000-000000000002";
  const invalid = [
    [first, { ...end, rows: [{ ...row, id: other, work_identity: `bill:${other}` }] }],
    [first, { ...end, rows: [{ ...row, approval_request_id: other }] }],
    [{ ...first, nextCursor: null }],
    [first, first, end],
    [{ ...end, rows: [{ ...row, operational_sort_at: "invalid" }] }],
    [{ ...end, rows: [{ ...create, approval_request_id: "81000000-0000-4000-8000-000000000002" }] }],
    [{ ...end, rows: [{ ...row, approval_operation: "create" }] }],
  ];

  function load(pages: unknown[]) {
    let index = 0;
    const module = loadSourceModule<typeof import("../src/hooks/useRubberApprovalQueue")>(
      "src/hooks/useRubberApprovalQueue.ts", purchaseContextDependencies({
        react: { useMemo: (factory: () => unknown) => factory() },
        "@tanstack/react-query": {
          useQueries: ({ queries }: { queries: Array<{ queryFn: (context: { signal: AbortSignal }) => unknown }> }) =>
            queries[0].queryFn({ signal: new AbortController().signal }),
        },
        "@/lib/auth-fetch": {
          assertApiResponse: async () => {},
          authFetch: async () => {
            if (index === pages.length) throw new Error("unexpected extra page");
            return Response.json(pages[index++]);
          },
        },
        "@/lib/supabase/client": {},
      }),
    );
    return Promise.resolve(module.useRubberApprovalQueue("owner", [{ id, name: "Branch", code: "B", active: true }], "all", true));
  }

  await expect(load([first, end])).resolves.toHaveLength(1);
  await expect(load([first, { ...end, rows: [row] }])).resolves.toHaveLength(1);
  await expect(load([{ ...end, rows: [create] }])).resolves.toHaveLength(1);
  for (const pages of invalid) await expect(load(pages)).rejects.toThrow("โหลดคิวบิลยาง");
});

test("stalled branch reads release capacity for a healthy fourth branch", async () => {
  const controller = new AbortController();
  const started: string[] = [];
  const module = loadSourceModule<typeof import("../src/hooks/useRubberApprovalQueue")>(
    "src/hooks/useRubberApprovalQueue.ts", purchaseContextDependencies({
      react: { useMemo: (factory: () => unknown) => factory() },
      "@tanstack/react-query": {
        useQueries: ({ queries }: { queries: Array<{ queryFn: (ctx: { signal: AbortSignal }) => Promise<unknown> }> }) =>
          Promise.allSettled(queries.map(query => query.queryFn({ signal: controller.signal }))),
      },
      "@/lib/auth-fetch": {
        assertApiResponse: async () => {},
        authFetch: (url: string, { signal }: { signal: AbortSignal }) => {
          const id = new URL(url, "https://test.local").searchParams.get("locationId")!;
          started.push(id);
          if (id === "d") return Response.json({ rows: [], hasMore: false, nextCursor: null });
          return new Promise((_, reject) => signal.addEventListener("abort", () => reject(signal.reason), { once: true }));
        },
      },
    }), { AbortSignal: { any: AbortSignal.any, timeout: () => AbortSignal.timeout(20) } },
  );
  const locations = ["a", "b", "c", "d"].map(id => ({ id, name: id, code: id, active: true }));
  const pending = module.useRubberApprovalQueue("owner", locations, "all", true);
  try {
    expect(started).toEqual(["a", "b", "c"]);
    await expect.poll(() => started, { timeout: 1000 }).toEqual(["a", "b", "c", "d"]);
    expect(await pending).toMatchObject([{ status: "rejected" }, { status: "rejected" },
      { status: "rejected" }, { status: "fulfilled", value: [] }]);
  } finally { controller.abort(); }
});

test("stalled price access returns control to the retry button", async () => {
  const controller = new AbortController();
  const module = loadSourceModule<typeof import("../src/hooks/useRubberApprovalPriceAccess")>(
    "src/hooks/useRubberApprovalPriceAccess.ts", purchaseContextDependencies({
      "@tanstack/react-query": {
        useQuery: ({ queryFn }: { queryFn: (ctx: { signal: AbortSignal }) => Promise<unknown> }) =>
          queryFn({ signal: controller.signal }),
      },
      "@/lib/auth-fetch": {
        authFetch: (_url: string, { signal }: { signal: AbortSignal }) =>
          new Promise((_, reject) => signal.addEventListener("abort", () => reject(signal.reason), { once: true })),
      },
    }), { AbortSignal: { any: AbortSignal.any, timeout: () => AbortSignal.timeout(20) } },
  );
  const watchdog = setTimeout(() => controller.abort(), 800);
  try {
    await expect(Promise.resolve(module.useRubberApprovalPriceAccess("owner", ["request"], true)))
      .rejects.toMatchObject({ name: "TimeoutError" });
  } finally { clearTimeout(watchdog); }
});

test("branch counts prioritize pending locations without filtering stale zeros or crossing cache scopes", () => {
  const branches = ["a", "b", "c", "d", "e"].map(id => ({ id, active: true, name: id, code: id }));
  const pending = new Set(["e", "d", "unknown"]);
  for (const product of ["rubber", "cassava", "dried_cassava"] as const) {
    const module = loadSourceModule<typeof import("../src/hooks/useRubberApprovalQueue")>(
      "src/hooks/useRubberApprovalQueue.ts", purchaseContextDependencies({
        react: { useMemo: (factory: () => unknown) => factory() },
        "@tanstack/react-query": {
          useQueries: ({ queries }: { queries: { queryKey: string[] }[] }) =>
            queries.map(({ queryKey }) => queryKey.slice(-3)),
        },
        "@/lib/auth-fetch": {},
      }, product),
    );
    expect(module.useRubberApprovalQueue("owner", branches, "all", true, pending))
      .toEqual(["d", "e", "a", "b", "c"].map(id => ["owner", id, product]));
    expect(module.useRubberApprovalQueue("other", branches, "b", true, pending)).toEqual([["other", "b", product]]);
    expect(module.useRubberApprovalQueue("owner", branches, "all", true))
      .toEqual(["a", "b", "c", "d", "e"].map(id => ["owner", id, product]));
  }
});

for (const state of ["waiting", "preview", "complete", "failed", "retrying"] as const) {
  test(`combined queue rendering and action guards while ${state}`, () => {
    const isRetrying = state === "retrying";
    const isLoading = state === "waiting" || state === "preview";
    let priceEnabled = false;
    const noop = () => null;
    const module = loadSourceModule<typeof import("../src/components/rubber-bills/RubberBillApprovalModal")>(
      "src/components/rubber-bills/RubberBillApprovalModal.tsx", purchaseContextDependencies({
        "@/components/shared/AlertDialog": { AlertDialog: noop },
        "@/components/shared/ModalShell": { ModalShell: ({ children, subtitle }: { children: ReactNode; subtitle: string }) => [subtitle, children] },
        "@/components/rubber-bills/RubberApprovalPolicyPanel": { RubberApprovalPolicyPanel: noop },
        "@/hooks/useLocations": { useLocations: () => ({ locations: [{ id: "branch", active: true }] }) },
        "@/hooks/useOnlineStatus": { useOnlineStatus: () => true },
        "@/hooks/useRubberBillApprovals": { useRubberBillApprovals: () => ({}) },
        "@/hooks/useRubberApprovalPriceAccess": { useRubberApprovalPriceAccess: (_owner: string, ids: string[]) => {
          priceEnabled = ids.length > 0;
          return { data: ids.map(requestId => ({ requestId, maxPrice: 1, priceCap: 42, allowed: true })), isFetching: false, isError: false };
        } },
        "@/hooks/useRubberApprovalQueue": { useRubberApprovalQueue: () => ({
          bills: state === "waiting" ? [] : [{ id: "request", approvalRequestId: "request", locationId: "branch",
            customerName: "Healthy branch request", clientCreatedAt: "2026-10-05T00:00:00Z",
            billDate: "2026-10-05", netWeight: 1, price: 1, rubberValue: 1, deductionTotal: 0, netTotal: 1 }],
          error: state === "failed" ? new Error("Failed branch") : undefined,
          isRetrying,
          isLoading,
          settledBranches: isLoading ? 1 : 3,
          totalBranches: 3,
        }) },
        "@/lib/rubber-bills/central-sync": { rubberOwnerWork: async () => [] },
      }),
    );
    const markup = renderToStaticMarkup(createElement(module.RubberBillApprovalModal, {
      locationId: "branch", profile: { id: "owner", role: "admin", isActive: true, canApproveRubberBills: true, locationIds: ["branch"] } as never, onClose: noop,
    }));
    expect(priceEnabled).toBe(false);
    expect(markup).not.toContain("ไม่มีงานรออนุมัติ");
    if (isLoading) {
      expect(markup).toContain("กำลังโหลด 1/3 สาขา");
      if (state === "waiting") {
        expect(markup).toContain("กำลังโหลดงานรออนุมัติ");
        return;
      }
      expect(markup).toContain("โหลดแล้ว 1 รายการ");
      expect(markup).toContain("Healthy branch request");
      expect(markup.match(/<button[^>]*aria-label="อนุมัติ"[^>]*>/)?.[0]).not.toContain('disabled=""');
      expect(markup.match(/<button[^>]*aria-label="ลบคำขอถาวร"[^>]*>/)?.[0]).not.toContain('disabled=""');
      return;
    }
    expect(markup).toContain("Healthy branch request");
    expect(markup).toContain('aria-label="อนุมัติ"');
    expect(markup.match(/<button[^>]*aria-label="อนุมัติ"[^>]*>/)?.[0]).not.toContain('disabled=""');
    if (state === "complete") {
      expect(markup).toContain("รออนุมัติ 1 รายการ");
      return;
    }
    expect(markup).toContain(isRetrying ? "กำลังลองใหม่" : "Failed branch");
    expect(markup).toMatch(isRetrying ? /<button[^>]+disabled=""[^>]*>กำลังลองใหม่<\/button>/ : /<button[^>]*>ลองใหม่<\/button>/);
  });
}

test("the combined queue follows the feed order across time zones and ties", () => {
  const result = (id: string, operationalSortAt: string) => ({ data: [{ id, operationalSortAt }] });
  const module = loadSourceModule<typeof import("../src/hooks/useRubberApprovalQueue")>(
    "src/hooks/useRubberApprovalQueue.ts", purchaseContextDependencies({
      react: { useMemo: (factory: () => unknown) => factory() },
      "@tanstack/react-query": {
        useQueries: ({ combine }: { combine: (results: ReturnType<typeof result>[]) => unknown }) =>
          combine([
            result("10000000-0000-4000-8000-000000000001", "2026-11-09T00:00:00.000002Z"),
            result("approval:20000000-0000-4000-8000-000000000001", "2026-11-09T07:00:00.000002+07:00"),
            result("30000000-0000-4000-8000-000000000001", "2026-11-09T07:00:00.000001+07:00"),
          ]),
      },
      "@/lib/auth-fetch": {},
      "@/lib/supabase/client": {},
    }),
  );
  const queue = module.useRubberApprovalQueue("owner", [], "all", true);
  expect(queue.bills.map(({ id }) => id)).toEqual([
    "30000000-0000-4000-8000-000000000001",
    "approval:20000000-0000-4000-8000-000000000001",
    "10000000-0000-4000-8000-000000000001",
  ]);
});

test("retrying the combined queue refetches only failed branches", async () => {
  const attempts: string[] = [];
  const failedError = new Error("Failed branch");
  const result = (id: string, error?: Error) => ({
    data: [{ id, operationalSortAt: "2026-11-09T00:00:00Z" }],
    error,
    isError: Boolean(error),
    refetch: async () => { attempts.push(id); },
  });
  const module = loadSourceModule<typeof import("../src/hooks/useRubberApprovalQueue")>(
    "src/hooks/useRubberApprovalQueue.ts", purchaseContextDependencies({
      react: { useMemo: (factory: () => unknown) => factory() },
      "@tanstack/react-query": {
        useQueries: ({ combine }: { combine: (results: ReturnType<typeof result>[]) => unknown }) =>
          combine([result("healthy"), result("failed", failedError)]),
      },
      "@/lib/auth-fetch": {},
      "@/lib/supabase/client": {},
    }),
  );
  const queue = module.useRubberApprovalQueue("owner", [], "all", true);
  expect(queue.bills.map(({ id }) => id)).toEqual(["healthy"]);
  expect(queue.error).toBe(failedError);
  await queue.retryFailed();
  expect(attempts).toEqual(["failed"]);
});

test("retrying a branch without cached data keeps the healthy queue visible", async () => {
  const client = new QueryClient({ defaultOptions: { queries: { retry: false, gcTime: Infinity } } });
  let release!: () => void;
  const held = new Promise<void>(resolve => { release = resolve; });
  let shouldFail = true;
  const healthy = { id: "healthy", clientCreatedAt: "2026-11-09T00:00:00Z" };
  const recovered = { ...healthy, id: "recovered" };
  const observer = new QueryObserver(client, {
    queryKey: ["branch"], enabled: false,
    queryFn: async () => {
      await held;
      if (shouldFail) throw new Error("Failed branch");
      return [recovered];
    },
  });
  const unsubscribe = observer.subscribe(() => {});
  const module = loadSourceModule<typeof import("../src/hooks/useRubberApprovalQueue")>(
    "src/hooks/useRubberApprovalQueue.ts", purchaseContextDependencies({
      react: { useMemo: (factory: () => unknown) => factory() },
      "@tanstack/react-query": {
        useQueries: ({ combine }: { combine: (results: unknown[]) => unknown }) =>
          combine([{ data: [healthy], isFetched: true, isSuccess: true }, observer.getCurrentResult()]),
      },
      "@/lib/auth-fetch": {},
    }),
  );
  const queue = () => module.useRubberApprovalQueue("owner", [], "all", true);
  try {
    const initial = observer.refetch();
    expect(queue()).toMatchObject({ isLoading: true, isRetrying: false });
    release();
    await initial;
    expect(queue().error?.message).toBe("Failed branch");

    shouldFail = false;
    const retry = queue().retryFailed();
    expect(queue()).toMatchObject({ bills: [healthy], isLoading: false, isRetrying: true, settledBranches: 2 });
    await retry;
    expect(queue()).toMatchObject({ bills: [healthy, recovered], isLoading: false, isRetrying: false });
  } finally {
    release();
    unsubscribe();
    client.clear();
  }
});

test("approval loads at most three branches, releases slots and skips aborted waiting branches", async () => {
  const { limitApprovalBranchLoads } = loadSourceModule<typeof import("../src/hooks/useRubberApprovalQueue")>(
    "src/hooks/useRubberApprovalQueue.ts", purchaseContextDependencies({}),
  );
  const load = limitApprovalBranchLoads();
  const starts: number[] = [];
  const release = new Map<number, () => void>();
  const branches = Array.from({ length: 6 }, () => new AbortController());
  const pending = branches.map(({ signal }, index) => load(signal, () => {
    starts.push(index);
    return new Promise<void>((resolve) => release.set(index, resolve));
  }).catch((error: unknown) => error));
  expect(starts).toEqual([0, 1, 2]);
  branches[3].abort();
  release.get(1)!();
  await expect.poll(() => starts).toEqual([0, 1, 2, 4]);
  release.get(4)!();
  await expect.poll(() => starts).toEqual([0, 1, 2, 4, 5]);
  for (const done of release.values()) done();
  expect((await Promise.all(pending))[3]).toHaveProperty("name", "AbortError");
});

test("approval confirmation keeps blocked requests open and still deduplicates same-render actions", async () => {
  const references: { current: unknown }[] = [];
  let stateIndex = 0, refIndex = 0;
  let selected: { kind: string; bill: { approvalRequestId: string; locationId: string; clientCreatedAt: string; approvalReasons?: string[]; approvalOperation?: string } } = { kind: "approve", bill: { approvalRequestId: "0", locationId: "branch", clientCreatedAt: "2026-12-21T00:00:00Z" } };
  let dialog: { onConfirm: () => void; confirmDisabled?: boolean; description?: string };
  let checkingPrice = false;
  let queueLoading = false;
  let priceAllowed = true;
  let online = true, present = true, locked = false, cancellation = false, reviewReady = false, missingPrice = false, priceError = false;
  let checkedIds: string[] = [];
  let refreshedFields: Record<string, unknown> = {};
  let closed = false;
  let release!: () => void;
  const held = new Promise<void>(resolve => { release = resolve; });
  const calls: string[] = [];
  const action = async (id: string) => { calls.push(id); await held; };
  const noop = () => null;
  const alert = () => null;
  const jsx = (type: unknown, props: typeof dialog) => {
    if (type === alert) dialog = props;
    return {};
  };
  const module = loadSourceModule<typeof import("../src/components/rubber-bills/RubberBillApprovalModal")>(
    "src/components/rubber-bills/RubberBillApprovalModal.tsx", purchaseContextDependencies({
      "react/jsx-runtime": { jsx, jsxs: jsx },
      react: {
        useState: (value: unknown) => stateIndex++ === 6
          ? [selected, (next: unknown) => { closed = next === null; }]
          : stateIndex === 8 ? [reviewReady, noop] : [value, noop],
        useRef: (value: unknown) => references[refIndex++] ?? (references[refIndex - 1] = { current: value }),
        useMemo: (factory: () => unknown) => factory(), useEffect: noop,
      },
      sonner: { toast: { message: noop, error: noop } },
      "@/components/shared/AlertDialog": { AlertDialog: alert },
      "@/components/shared/ModalShell": { ModalShell: noop },
      "@/components/rubber-bills/RubberApprovalPolicyPanel": { RubberApprovalPolicyPanel: noop },
      "@/hooks/useLocations": { useLocations: () => ({ locations: [{ id: "branch", active: true }] }) },
      "@/hooks/useOnlineStatus": { useOnlineStatus: () => online },
      "@/hooks/useRubberBillApprovals": { useRubberBillApprovals: () => ({ approveRequest: action, deleteRequest: action }) },
      "@/hooks/useRubberApprovalPriceAccess": { useRubberApprovalPriceAccess: (_owner: string, ids: string[]) => {
        checkedIds = ids; return {
        data: missingPrice ? [] : [{ requestId: selected.bill.approvalRequestId, priceCap: 42, allowed: priceAllowed }],
        isFetching: checkingPrice, isError: priceError,
      }; } },
      "@/hooks/useRubberApprovalQueue": { useRubberApprovalQueue: () => ({ bills: present ? [{ ...selected.bill, ...refreshedFields }] : [], isLoading: queueLoading }) },
      "@/lib/rubber-bills/central-sync": { rubberOwnerWork: async () => [] },
    }));
  const render = (id: string, kind: string, elevated = true) => {
    selected = { kind, bill: { approvalRequestId: id, locationId: "branch", clientCreatedAt: "2026-12-21T00:00:00Z", approvalReasons: locked ? ["locked_correction"] : [], approvalOperation: cancellation ? "delete" : "update" } };
    stateIndex = 0; refIndex = 0;
    module.RubberBillApprovalModal({ locationId: "branch", profile: { id: "owner", isActive: true, canApproveRubberBills: true, locationIds: ["branch"], role: elevated ? "super_admin" : "admin" } as never, onClose: noop });
    return dialog;
  };
  expect(render("0", "approve", false).confirmDisabled).toBeFalsy();
  queueLoading = true;
  for (const kind of ["approve", "delete"]) {
    const loading = render("0", kind);
    expect(loading.confirmDisabled).toBe(false);
    expect(calls).toEqual([]);
  }
  queueLoading = false;
  checkingPrice = true;
  const checking = render("0", "approve", false);
  checking.onConfirm();
  expect(closed).toBe(false);
  expect(calls).toEqual([]);
  expect(checking.confirmDisabled).toBe(true);
  expect(checking.description).toContain("กำลังตรวจเพดานอนุมัติ");

  checkingPrice = false;
  priceAllowed = false;
  const blocked = render("0", "approve", false);
  expect(blocked.confirmDisabled).toBe(true);
  expect(blocked.description).toContain("ราคาสูงกว่าเพดาน");
  blocked.onConfirm();
  expect(closed).toBe(false);
  expect(calls).toEqual([]);
  priceAllowed = true;
  expect(checkedIds).toEqual(["0"]);
  for (const kind of ["approve", "delete"]) {
    online = false;
    expect(render("0", kind).confirmDisabled).toBe(true);
    online = true;
    present = false;
    expect(render("0", kind).confirmDisabled).toBe(true);
    present = true;
    for (const change of [{ id: "another-bill" }, { revisionNo: 2 }, { approvalOperation: "delete" },
      { approvalReasons: ["locked_correction"] }, { customerName: "เปลี่ยนลูกค้า" }, { price: 60 }]) {
      refreshedFields = change;
      const stale = render("0", kind, false);
      expect(stale.confirmDisabled).toBe(true);
      stale.onConfirm();
      expect(calls).toEqual([]);
      expect(checkedIds).toEqual([]);
    }
    refreshedFields = { receivedAgeHours: 3 };
    expect(render("0", kind, false).confirmDisabled).toBe(false);
    refreshedFields = {};
    locked = true;
    expect(render("0", kind, false).confirmDisabled).toBe(true);
    expect(checkedIds).toEqual([]);
    locked = false;
  }
  missingPrice = true;
  expect(render("0", "approve", false).confirmDisabled).toBe(true);
  expect(render("0", "delete", false).confirmDisabled).toBe(false);
  expect(checkedIds).toEqual([]);
  priceError = true;
  expect(render("0", "approve", false).description).toContain("ตรวจเพดานไม่สำเร็จ");
  missingPrice = false; priceError = false;
  locked = true;
  expect(render("0", "delete").description).toContain("ลบเฉพาะคำขอแก้ไข");
  expect(render("0", "delete").confirmDisabled).toBe(false);
  cancellation = true;
  expect(render("0", "approve").confirmDisabled).toBe(true);
  reviewReady = true;
  expect(render("0", "approve").confirmDisabled).toBe(false);
  locked = false; cancellation = false;
  for (let i = 0; i < 10; i++) {
    const approve = render(String(i), "approve", i > 0).onConfirm;
    approve(); approve();
    render(String(i), "delete").onConfirm();
  }
  expect(closed).toBe(true);
  expect(calls).toEqual(Array.from({ length: 10 }, (_, i) => String(i)));
  release(); await held;
});
