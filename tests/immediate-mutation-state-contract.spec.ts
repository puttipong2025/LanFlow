import { purchaseContextDependencies } from "./helpers/purchase-context";
import { expect, test } from "@playwright/test";
import { QueryClient } from "@tanstack/react-query";
import { IDBFactory, IDBObjectStore } from "fake-indexeddb";
import { readFileSync } from "node:fs";
import { resolve } from "node:path";

import {
  removeRubberBillApprovalRequestFromPendingFeedCache,
  removeRubberBillFromOperationalFeedCache,
  removeRubberBillFromOperationalFeedCacheByBillId,
} from "@/lib/rubber-bills/feed-cache";
import { loadSourceModule } from "./helpers/load-source-module";

function readSource(path: string) {
  return readFileSync(resolve(path), "utf8");
}

for (const form of ["receive", "transfer"] as const) {
  for (const [status, uncertain] of [[400, false], [408, true], [429, true], [503, true]] as const) {
    test(`stock ${form} preserves command identity for an uncertain HTTP ${status}`, async () => {
      const states: any[] = [], refs: Array<{ current: unknown }> = [];
      let stateIndex = 0, refIndex = 0;
      let submit!: (event: { preventDefault: () => void }) => Promise<void>;
      const writes: Record<string, unknown>[] = [];
      const drafts: any[] = [];
      const { ApiResponseError } = loadSourceModule<typeof import("../src/lib/auth-fetch")>("src/lib/auth-fetch.ts", {});
      const noop = () => {};
      const module = loadSourceModule<typeof import("../src/components/acid-stock/StockMutationModals")>(
        "src/components/acid-stock/StockMutationModals.tsx", {
          react: {
            useState: (initial: unknown) => {
              const index = stateIndex++;
              if (!(index in states)) states[index] = typeof initial === "function" ? initial() : initial;
              return [states[index], (next: unknown) => { states[index] = typeof next === "function" ? next(states[index]) : next; }];
            },
            useRef: (current: unknown) => refs[refIndex++] ?? (refs[refIndex - 1] = { current }),
          },
          "react/jsx-runtime": { jsx: (type: unknown, props: { onSubmit?: typeof submit }) => {
            if (type === "form") submit = props.onSubmit!;
            return {};
          }, jsxs: (type: unknown, props: { onSubmit?: typeof submit }) => {
            if (type === "form") submit = props.onSubmit!;
            return {};
          } },
          "@/lib/auth-fetch": { ApiResponseError },
          "@/hooks/usePersistentFormDraft": { usePersistentFormDraft: ({ value }: { value: unknown }) => ({
            hydrated: true, clearDraft: async () => {},
            flushDraft: async (override?: unknown) => { drafts.push(override ?? value); },
          }) },
          "@/components/shared/ModalShell": {}, "@/components/shared/Field": {}, "@/components/shared/NumberField": {},
          sonner: { toast: { success: noop } },
        },
      );
      const location = { id: "branch-a", name: "A" } as never;
      const onSave = async (input: Record<string, unknown>) => {
        writes.push(input);
        if (writes.length === 1) throw new ApiResponseError(status, "Stock response failed");
      };
      const render = () => {
        stateIndex = 0; refIndex = 0;
        const common = { ownerUserId: "owner", location, online: true, onClose: noop, onSave,
          products: [{ id: "product", name: "Product" }] as never };
        if (form === "receive") module.ReceiveModal(common);
        else module.TransferModal({ ...common, locations: [location, { id: "branch-b" }] as never, balances: new Map([["product", 10]]) });
      };
      render();
      await submit({ preventDefault: noop });
      expect(drafts.at(-1).ambiguous).toBe(uncertain);
      render();
      await submit({ preventDefault: noop });
      const ids = form === "receive" ? ["entryId"] : ["outId", "inId"];
      for (const key of ids) expect(writes[1][key] === writes[0][key]).toBe(uncertain);
    });
  }
}

for (const operation of ["write", "delete"] as const) {
  test(`form draft ${operation} rejects a transaction abort after request success and allows retry`, async () => {
    const drafts = loadSourceModule<typeof import("../src/lib/form-drafts")>("src/lib/form-drafts.ts", {}, {
      window: { indexedDB: new IDBFactory() },
    });
    const partition = { ownerUserId: "owner", locationId: "branch", formType: "stock-receive" as const };
    const initial = { quantity: 3 };
    await drafts.writeFormDraft(partition, initial);
    const originalPut = IDBObjectStore.prototype.put;
    const originalDelete = IDBObjectStore.prototype.delete;
    if (operation === "write") {
      IDBObjectStore.prototype.put = function (...args: Parameters<typeof originalPut>) {
        const request = originalPut.apply(this, args);
        request.addEventListener("success", () => this.transaction.abort());
        return request;
      };
    } else {
      IDBObjectStore.prototype.delete = function (...args: Parameters<typeof originalDelete>) {
        const request = originalDelete.apply(this, args);
        request.addEventListener("success", () => this.transaction.abort());
        return request;
      };
    }
    let timeout: ReturnType<typeof setTimeout> | undefined;
    try {
      const pending = operation === "write" ? drafts.writeFormDraft(partition, { quantity: 7 }) : drafts.deleteFormDraft(partition);
      const result = await Promise.race([
        Promise.resolve(pending).then(() => "committed", () => "rejected"),
        new Promise<string>(resolve => { timeout = setTimeout(() => resolve("still pending"), 250); }),
      ]);
      expect(result).toBe("rejected");
      expect(await drafts.readFormDraft(partition)).toEqual(initial);
    } finally {
      if (timeout) clearTimeout(timeout);
      IDBObjectStore.prototype.put = originalPut;
      IDBObjectStore.prototype.delete = originalDelete;
    }
    await drafts.writeFormDraft(partition, { quantity: 7 });
    expect(await drafts.readFormDraft(partition)).toEqual({ quantity: 7 });
    await drafts.deleteFormDraft(partition);
    expect(await drafts.readFormDraft(partition)).toBeNull();
  });
}

test("queued form draft writes retain the value and branch captured when flushed", async () => {
  const refs: Array<{ current: unknown }> = [];
  let refIndex = 0;
  let release!: () => void;
  let started!: () => void;
  const gate = new Promise<void>(resolve => { release = resolve; });
  const firstStarted = new Promise<void>(resolve => { started = resolve; });
  const writes: Array<{ branch: string; quantity: number }> = [];
  const module = loadSourceModule<typeof import("../src/hooks/usePersistentFormDraft")>(
    "src/hooks/usePersistentFormDraft.ts", {
      react: {
        useMemo: (factory: () => unknown) => factory(), useCallback: (callback: unknown) => callback,
        useState: () => [true, () => {}], useEffect: () => {},
        useRef: (current: unknown) => refs[refIndex++] ?? (refs[refIndex - 1] = { current }),
      },
      "@/lib/form-drafts": {
        writeFormDraft: async (partition: { locationId: string }, value: { quantity: number }) => {
          writes.push({ branch: partition.locationId, quantity: value.quantity });
          if (writes.length === 1) { started(); await gate; }
        },
      },
    },
  );
  const render = (branch: string, quantity: number) => {
    refIndex = 0;
    return module.usePersistentFormDraft({ partition: { ownerUserId: "owner", locationId: branch, formType: "stock-receive" },
      enabled: true, value: { quantity }, onRestore: () => {} });
  };
  const original = render("branch-a", 3);
  const first = original.flushDraft();
  await firstStarted;
  const queued = original.flushDraft();
  const explicit = original.flushDraft({ quantity: 5 });
  render("branch-b", 99);
  release();
  await Promise.all([first, queued, explicit]);
  expect(writes).toEqual([
    { branch: "branch-a", quantity: 3 }, { branch: "branch-a", quantity: 3 }, { branch: "branch-a", quantity: 5 },
  ]);
});

test.describe("immediate mutation state contract", () => {
  test("rubber approval status reads cannot overlap and restore stale pending state", async () => {
    const effects: Array<() => (() => void) | void> = [];
    let tick: (() => void) | undefined;
    let reads = 0;
    let release: (() => void) | undefined;
    const pending = new Promise<never[]>(resolve => { release = () => resolve([]); });
    const noop = () => null;
    const module = loadSourceModule<typeof import("../src/components/rubber-bills/RubberBillApprovalModal")>(
      "src/components/rubber-bills/RubberBillApprovalModal.tsx", purchaseContextDependencies({
        react: {
          useState: (value: unknown) => [value, () => {}],
          useRef: (value: unknown) => ({ current: value }),
          useMemo: (factory: () => unknown) => factory(),
          useEffect: (effect: () => void) => effects.push(effect),
        },
        "@/components/shared/AlertDialog": { AlertDialog: noop },
        "@/components/shared/ModalShell": { ModalShell: noop },
        "@/components/rubber-bills/RubberApprovalPolicyPanel": { RubberApprovalPolicyPanel: noop },
        "@/hooks/useLocations": { useLocations: () => ({ locations: [] }) },
        "@/hooks/useOnlineStatus": { useOnlineStatus: () => true },
        "@/hooks/useRubberBillApprovals": { useRubberBillApprovals: () => ({}) },
        "@/hooks/useRubberApprovalPriceAccess": { useRubberApprovalPriceAccess: (_owner: string, ids: string[]) => ({ data: ids.map(requestId => ({ requestId, maxPrice: 1, priceCap: 42, allowed: true })), isFetching: false, isError: false }) },
      "@/hooks/useRubberApprovalQueue": {
          useRubberApprovalQueue: () => ({ bills: [], isLoading: true }),
        },
        "@/lib/rubber-bills/central-sync": { rubberOwnerWork: () => { reads++; return pending; } },
      }), { window: { setInterval: (callback: () => void) => { tick = callback; return 1; }, clearInterval: () => {} } },
    );
    module.RubberBillApprovalModal({ locationId: "branch", profile: { id: "owner" } as never, onClose: noop });
    const cleanup = effects[0]();
    tick?.();
    tick?.();
    expect(reads).toBe(1);
    release?.();
    await pending;
    await expect.poll(() => { tick?.(); return reads; }).toBe(2);
    cleanup?.();
  });
  test("does not recreate a form draft when reconnect flush races with clear", async () => {
    let releaseWrite: (() => void) | undefined;
    let signalWriteStarted: (() => void) | undefined;
    const writeStarted = new Promise<void>((resolve) => {
      signalWriteStarted = resolve;
    });
    const operations: string[] = [];
    const hookModule = loadSourceModule<typeof import("../src/hooks/usePersistentFormDraft")>(
      "src/hooks/usePersistentFormDraft.ts",
      purchaseContextDependencies({
        react: {
          useCallback: (callback: unknown) => callback,
          useEffect: () => {},
          useMemo: (factory: () => unknown) => factory(),
          useRef: (initial: unknown) => ({ current: initial }),
          useState: () => [true, () => {}],
        },
        "@/lib/form-drafts": {
          deleteFormDraft: async () => {
            operations.push("delete");
          },
          readFormDraft: async () => null,
          registerDraftFlusher: () => () => {},
          writeFormDraft: async () => {
            operations.push("write");
            if (operations.filter((operation) => operation === "write").length === 1) {
              signalWriteStarted?.();
              await new Promise<void>((resolve) => {
                releaseWrite = resolve;
              });
            }
          },
        },
      }),
    );
    const draft = hookModule.usePersistentFormDraft({
      partition: {
        ownerUserId: "user-1",
        locationId: "location-1",
        formType: "stock-receive",
      },
      enabled: true,
      value: { quantity: 1 },
      onRestore: () => {},
    });

    const firstFlush = draft.flushDraft();
    await writeStarted;
    const clear = draft.clearDraft();
    const reconnectFlush = draft.flushDraft();
    releaseWrite?.();
    await Promise.all([firstFlush, clear, reconnectFlush]);

    expect(operations).toEqual(["write", "delete"]);
  });

  test("can clear a persisted form draft after an earlier write failed", async () => {
    let deleteCalled = false;
    const hookModule = loadSourceModule<typeof import("../src/hooks/usePersistentFormDraft")>(
      "src/hooks/usePersistentFormDraft.ts",
      purchaseContextDependencies({
        react: {
          useCallback: (callback: unknown) => callback,
          useEffect: () => {},
          useMemo: (factory: () => unknown) => factory(),
          useRef: (initial: unknown) => ({ current: initial }),
          useState: () => [true, () => {}],
        },
        "@/lib/form-drafts": {
          deleteFormDraft: async () => {
            deleteCalled = true;
          },
          readFormDraft: async () => null,
          registerDraftFlusher: () => () => {},
          writeFormDraft: async () => {
            throw new Error("write failed");
          },
        },
      }),
    );
    const draft = hookModule.usePersistentFormDraft({
      partition: {
        ownerUserId: "user-1",
        locationId: "location-1",
        formType: "stock-receive",
      },
      enabled: true,
      value: { quantity: 1 },
      onRestore: () => {},
    });

    let writeError: unknown;
    try {
      await draft.flushDraft();
    } catch (error) {
      writeError = error;
    }
    expect(String(writeError)).toContain("write failed");

    let clearError: unknown;
    try {
      await draft.clearDraft();
    } catch (error) {
      clearError = error;
    }
    expect(clearError).toBeUndefined();
    expect(deleteCalled).toBe(true);
  });

  test("waits for approval query invalidation before mutateAsync resolves", () => {
    const sources = [
      "src/hooks/useRubberBillApprovals.ts",
      "src/hooks/useRubberApprovalGroups.ts",
      "src/hooks/useStockEntryApprovals.ts",
      "src/hooks/useStockProductApprovals.ts",
      "src/hooks/useAcidProducts.ts",
      "src/hooks/useAcidStock.ts",
    ].map(readSource);

    for (const source of sources) {
      expect(source).not.toContain("void queryClient.invalidateQueries");
    }
    expect(sources[0]).toContain("return Promise.all([");
    expect(sources[1]).toContain("return Promise.all([");
    expect(sources[2]).toContain("onSuccess: (data) => Promise.all([");
    expect(sources[3]).toContain("onSuccess: (data) => Promise.all([");
  });

  test("keeps the direct state handoff for server-confirmed admin mutations", () => {
    const adminModule = readSource("src/components/AdminModule.tsx");
    const adminUsersRoute = readSource("src/app/api/lanflow/admin/users/route.ts");

    expect(adminModule).toContain("setUsers((current) => current.some((user) => user.id === data.user!.id)");
    expect(adminModule).not.toContain("toast.success(\"สร้างบัญชีผู้ใช้แล้ว\");\n      await loadUsers();");
    expect(adminUsersRoute).toContain("isActive: true");
    expect(adminUsersRoute).toContain("canAccessSystemManager: capabilities.canManageSystem");
  });

  test("uses synchronous guards for Admin mutations before React can re-render", () => {
    const adminModule = readSource("src/components/AdminModule.tsx");
    const adminContent = readSource("src/components/admin/AdminContent.tsx");

    expect(adminModule).toContain("confirmedPatchLocksRef");
    expect(adminModule).toContain("confirmedPatchLocksRef.current.has(userId)");
    expect(adminContent).toContain("savingRef.current");
    expect(adminContent).toContain("revealLoadingRef.current");
    expect(adminContent).toContain("const [requestId, setRequestId] = useState(() => crypto.randomUUID())");
    expect(adminContent).not.toContain("requestId: crypto.randomUUID() });");
  });

  test("guards settings, reports, and cash-count mutations synchronously", () => {
    const branchSettings = readSource("src/components/admin/BranchConfirmationSettings.tsx");
    const rubberSettings = readSource("src/components/admin/RubberWeightAlertSettings.tsx");
    const reports = readSource("src/components/reports/ReportsModule.tsx");
    const cashCounts = readSource("src/components/cash-counts/CashCountModule.tsx");

    expect(branchSettings).toContain("savingRef.current");
    expect(rubberSettings).toContain("intervalSavingRef.current");
    expect(rubberSettings).toContain("groupSavingRef.current");
    expect(reports).toContain("createLockRef.current");
    expect(reports).toContain("deleteLocksRef.current.has(report.id)");
    expect(cashCounts).toContain("mutationLockRef.current");
  });

  test("guards document transitions and account updates synchronously", () => {
    const sources = {
      receipt: readSource("src/components/rubber-bills/BranchRubberReceiptModal.tsx"),
      wexForm: readSource("src/components/rubber-bills/ExportVehicleWeighBillFormModal.tsx"),
      wexList: readSource("src/components/rubber-bills/ExportVehicleWeighBillsModal.tsx"),
      exportCreate: readSource("src/components/rubber-exports/RubberExportCreateModal.tsx"),
      exportDetail: readSource("src/components/rubber-exports/RubberExportDetailModal.tsx"),
      exports: readSource("src/components/rubber-exports/RubberExportsModule.tsx"),
      approvals: readSource("src/components/rubber-bills/RubberBillApprovalModal.tsx"),
      account: readSource("src/components/lanflow/AccountActions.tsx"),
    };

    expect(sources.receipt).toContain("submitLockRef.current");
    expect(sources.wexForm).toContain("savingRef.current");
    expect(sources.wexList).toContain("deleteLockRef.current");
    expect(sources.exportCreate).toContain("submitLockRef.current");
    expect(sources.exportDetail).toContain("saveLockRef.current");
    expect(sources.exportDetail).toContain("verifyLockRef.current");
    expect(sources.exports).toContain("deleteLocksRef.current");
    expect(sources.exports).toContain("saleLockRef.current");
    expect(sources.exports).toContain("revertLockRef.current");
    expect(sources.approvals).toContain("requestLocksRef.current");
    expect(sources.account).toContain("savingRef.current");
  });

  test("guards Telegram save and test actions synchronously", () => {
    const source = readSource("src/components/lanflow/TelegramBadgeConfigModal.tsx");

    expect(source).toContain("actionLockRef.current");
    expect(source).toContain("if (actionLockRef.current) return;");
  });

  test("guards time-tracking mutations synchronously", () => {
    const employee = readSource("src/components/time-tracking/employee/EmployeeWorkspace.tsx");
    const attendance = readSource("src/components/time-tracking/employee/employee-attendance-actions.ts");
    const payroll = readSource("src/components/time-tracking/payroll/PayrollModal.tsx");

    expect(employee).toContain("mutationLockRef.current");
    expect(employee).toContain("setMutation,");
    expect(attendance).toContain("setMutation(true)");
    expect(payroll).toContain("mutationLockRef.current");
  });

  test("clears deleted rubber-group caches from the revision-protected input", () => {
    const source = readSource("src/hooks/useRubberApprovalGroups.ts");

    expect(source).toContain(
      "onSuccess: (_data, group) => invalidateLocations(group.locationIds)",
    );
    expect(source).not.toContain(
      "onSuccess: (data) => invalidateLocations(data.releasedLocationIds)",
    );
  });

  test("clears every persisted branch cache when the global central price changes", () => {
    const source = readSource("src/hooks/useRubberApprovalGroups.ts");

    expect(source).toContain("clearAllRubberBillApprovalSettingsCache();");
    expect(source).not.toContain("function policyLocationIds(data: GroupsResponse)");
    expect(source).not.toContain("await invalidateLocations(policyLocationIds(data));");
    expect(source).not.toContain("await invalidateLocations(allLocationIds);");
  });

  test("pins the confirmed central price revision until the mutation is submitted", () => {
    const source = readSource("src/components/rubber-bills/RubberApprovalPolicyPanel.tsx");

    expect(source).toContain(
      '| { kind: "central"; value: number; previousValue: number; expectedRevision: number }',
    );
    expect(source).toContain("expectedRevision: confirmation.expectedRevision");
    expect(source).toContain("confirmation.previousValue.toFixed(2)");
    expect(source).not.toContain(
      "await policy.saveCentralPrice({ centralPrice: confirmation.value, expectedRevision: central.revision });",
    );
  });

  test("reports pending approval only after the server confirms the request", () => {
    const source = readSource("src/hooks/useRubberBills.ts");
    const queuedFallback = source.match(
      /return \{\s+\.\.\.calculatedBill,\s+(?:immediatePdfBill,\s+)?syncStatus: "pending"[\s\S]*?\n\s+\};/
    )?.[0] ?? "";

    expect(source).toContain('approvalPending: data.status === "pending_approval"');
    expect(queuedFallback).toContain("approvalPending: false");
    expect(queuedFallback).not.toContain("isRubberBillPriceApprovalRequired");
  });

  test("stores server identity beside queued Rubber Bill updates and deletes", () => {
    const source = readSource("src/hooks/useRubberBills.ts");

    expect(source).toContain('serverId: operation === "update" ? bill.id : undefined');
    expect(source).toContain('serverBillNo: operation === "update" ? bill.serverBillNo : undefined');
    expect(source).toContain("serverId: bill.id,");
    expect(source).toContain("serverBillNo: bill.serverBillNo,");
    expect(source).toContain('...(event.serverId ? { expectedServerId: event.serverId } : {})');
  });

  test("removes a confirmed Rubber Bill only from its scoped operational feeds", async () => {
    const queryClient = new QueryClient();
    const latestKey = ["rubberBillOperationalFeed", "owner-1", "location-1", "latest", "any", ""];
    const anotherLocationKey = ["rubberBillOperationalFeed", "owner-1", "location-2", "latest", "any", ""];
    const anotherOwnerKey = ["rubberBillOperationalFeed", "owner-2", "location-1", "latest", "any", ""];
    const deletedBill = { id: "server-bill-1", clientTempId: "client-bill-1" };
    const retainedBill = { id: "server-bill-2", clientTempId: "client-bill-2" };

    queryClient.setQueryData(latestKey, {
      pages: [{
        bills: [deletedBill, retainedBill],

        nextCursor: null,
        hasMore: false,
      }],
      pageParams: [null],
    });
    queryClient.setQueryData(anotherLocationKey, {
      pages: [{ bills: [deletedBill], nextCursor: null, hasMore: false }],
      pageParams: [null],
    });
    queryClient.setQueryData(anotherOwnerKey, {
      pages: [{ bills: [deletedBill], nextCursor: null, hasMore: false }],
      pageParams: [null],
    });

    await removeRubberBillFromOperationalFeedCache(
      queryClient,
      { ownerUserId: "owner-1", locationId: "location-1" },
      "client-bill-1",
    );

    expect(queryClient.getQueryData(latestKey)).toMatchObject({
      pages: [{ bills: [retainedBill], }],
    });
    expect(queryClient.getQueryData(anotherLocationKey)).toMatchObject({
      pages: [{ bills: [deletedBill] }],
    });
    expect(queryClient.getQueryData(anotherOwnerKey)).toMatchObject({
      pages: [{ bills: [deletedBill], }],
    });
  });

  test("removes an approval-confirmed Rubber Bill by server identity", async () => {
    const queryClient = new QueryClient();
    const latestKey = ["rubberBillOperationalFeed", "owner-1", "location-1", "latest", "any", ""];
    const deletedBill = { id: "server-bill-1", clientTempId: "client-bill-1" };
    const retainedBill = { id: "server-bill-2", clientTempId: "client-bill-2" };
    queryClient.setQueryData(latestKey, {
      pages: [{
        bills: [deletedBill, retainedBill],

        nextCursor: null,
        hasMore: false,
      }],
      pageParams: [null],
    });

    await removeRubberBillFromOperationalFeedCacheByBillId(
      queryClient,
      { ownerUserId: "owner-1", locationId: "location-1" },
      deletedBill.id,
    );

    expect(queryClient.getQueryData(latestKey)).toMatchObject({
      pages: [{
        bills: [retainedBill],

      }],
    });
  });

  test("removes a completed Rubber approval request only from pending feeds", async () => {
    const queryClient = new QueryClient();
    const pendingKey = ["rubberBillOperationalFeed", "owner-1", "location-1", "pending_approval", "any", ""];
    const latestKey = ["rubberBillOperationalFeed", "owner-1", "location-1", "latest", "any", ""];
    const pendingBill = {
      id: "server-bill-1",
      clientTempId: "client-bill-1",
      approvalRequestId: "request-1",
    };
    const page = {
      pages: [{ bills: [pendingBill], nextCursor: null, hasMore: false }],
      pageParams: [null],
    };
    queryClient.setQueryData(pendingKey, page);
    queryClient.setQueryData(latestKey, page);

    await removeRubberBillApprovalRequestFromPendingFeedCache(
      queryClient,
      { ownerUserId: "owner-1", locationId: "location-1" },
      "request-1",
    );

    expect(queryClient.getQueryData(pendingKey)).toMatchObject({ pages: [{ bills: [] }] });
    expect(queryClient.getQueryData(latestKey)).toMatchObject({ pages: [{ bills: [pendingBill] }] });
  });

  test("marks a possible commit before transport and blocks local mutation until replay", () => {
    const source = readSource("src/hooks/useRubberBills.ts");

    expect(source).toContain(
      'serverSubmissionAttempted: false',
    );
    expect(source).toContain(
      'if (event.serverSubmissionAttempted !== true)',
    );
    expect(source.match(/clientEvents\.some\(\(event\) => event\.serverSubmissionAttempted === true/g))
      .toHaveLength(2);
  });

  test("enqueues new Rubber Bill commands only while the record queue snapshot is still current", () => {
    const source = readSource("src/hooks/useRubberBills.ts");

    expect(source.match(/enqueueSyncEvent\(event, clientEvents\)/g)).toHaveLength(2);
  });
});
