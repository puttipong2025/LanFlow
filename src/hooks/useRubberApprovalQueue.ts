import { useQueries } from "@tanstack/react-query";
import { useMemo } from "react";

import { assertApiResponse } from "@/lib/auth-fetch";
import { moneyFlowQueryKeys } from "@/lib/money-flow/query-keys";
import { approvalReadSignal, isPendingRubberApprovalIdentity } from "@/lib/rubber-bills/approval";
import { mapRubberBillFeedRow } from "@/lib/rubber-bills/map-feed-row";
import { isIsoTimestamp, isJsonObject, isoTimestampMicros, isUuid } from "@/lib/validation/primitives";
import type { Location, RubberBill } from "@/types";
import { usePurchaseFetch, usePurchaseProduct } from "@/lib/purchase-product-context";

export function limitApprovalBranchLoads() {
  let active = 0;
  const waiting = new Set<() => void>();

  return async function load<T>(signal: AbortSignal, task: () => Promise<T>): Promise<T> {
    signal.throwIfAborted();
    if (active === 3) {
      await new Promise<void>((resolve, reject) => {
        const start = () => {
          signal.removeEventListener("abort", cancel);
          active++;
          resolve();
        };
        const cancel = () => {
          waiting.delete(start);
          reject(signal.reason);
        };
        waiting.add(start);
        signal.addEventListener("abort", cancel, { once: true });
      });
    } else {
      active++;
    }
    try {
      signal.throwIfAborted();
      return await task();
    } finally {
      active--;
      const next = waiting.values().next().value;
      if (next) {
        waiting.delete(next);
        next();
      }
    }
  };
}

async function loadBranchApprovalQueue(locationId: string, signal: AbortSignal, fetcher: ReturnType<typeof usePurchaseFetch>) {
  const bills = new Map<string, RubberBill>();
  const requestIds = new Set<string>();
  const seenCursors = new Set<string>();
  const params = new URLSearchParams({ locationId, mode: "pending_approval", limit: "150" });
  let cursor: string | null = null;
  do {
    if (cursor) params.set("cursor", cursor);
    const response = await fetcher(`/api/lanflow/rubber-bills/feed?${params}`, { signal: approvalReadSignal(signal) });
    await assertApiResponse(response);
    const page: unknown = await response.json().catch(() => null);
    if (!isJsonObject(page) || !Array.isArray(page.rows) || typeof page.hasMore !== "boolean") {
      throw new Error("โหลดคิวบิลยางไม่สำเร็จ เพราะรูปแบบหน้าข้อมูลไม่ถูกต้อง");
    }
    const nextCursor = page.nextCursor;
    if (page.hasMore) {
      if (!page.rows.length || typeof nextCursor !== "string" || !nextCursor || seenCursors.has(nextCursor)) {
        throw new Error("โหลดคิวบิลยางไม่สำเร็จ เพราะไม่สามารถอ่านหน้าถัดไป");
      }
      seenCursors.add(nextCursor);
      cursor = nextCursor;
    } else {
      if (nextCursor !== null) throw new Error("โหลดคิวบิลยางไม่สำเร็จ เพราะข้อมูลหน้าสุดท้ายไม่ถูกต้อง");
      cursor = null;
    }
    for (const row of page.rows) {
      if (!isJsonObject(row)
        || row.location_id !== locationId
        || !isIsoTimestamp(row.operational_sort_at)
        || !isUuid(row.id)
        || !isPendingRubberApprovalIdentity(row)
        || row.work_identity !== `${row.row_kind === "bill" ? "bill" : "approval"}:${row.id}`) {
        throw new Error("โหลดคิวบิลยางไม่สำเร็จ เพราะรูปแบบรายการไม่ถูกต้อง");
      }
      const workIdentity = row.work_identity.toLowerCase();
      const bill = mapRubberBillFeedRow(row);
      const requestId = bill.approvalRequestId!;
      const previous = bills.get(workIdentity);
      if (previous ? previous.approvalRequestId !== requestId : requestIds.has(requestId)) {
        throw new Error("โหลดคิวบิลยางไม่สำเร็จ เพราะรหัสคำขอไม่ตรงกับบิล กรุณาลองใหม่");
      }
      requestIds.add(requestId);
      bills.set(workIdentity, bill);
    }
  } while (cursor);
  return [...bills.values()];
}

export function useRubberApprovalQueue(
  ownerUserId: string, locations: Location[], locationFilter: string, online: boolean,
  pendingLocationIds?: ReadonlySet<string>,
) {
  const product = usePurchaseProduct();
  const fetcher = usePurchaseFetch();
  const loadBranch = useMemo(limitApprovalBranchLoads, []);
  const branches = locations.filter(({ id }) => locationFilter === "all" || id === locationFilter);
  // Counts can be stale. Prioritize likely work without excluding any branch or changing cache keys.
  if (pendingLocationIds?.size) {
    branches.sort((a, b) => Number(pendingLocationIds.has(b.id)) - Number(pendingLocationIds.has(a.id)));
  }
  return useQueries({
    queries: branches.map(({ id }) => ({
      queryKey: moneyFlowQueryKeys.rubberApprovalQueue(ownerUserId, id, product),
      enabled: online,
      queryFn: ({ signal }: { signal: AbortSignal }) =>
        loadBranch(signal, () => loadBranchApprovalQueue(id, signal, fetcher)),
    })),
    combine: (results) => {
      const failed = results.filter((result) => result.isError);
      const ordered = results.flatMap((result) => result.isError ? [] : result.data ?? [])
        .map((bill) => ({
          bill,
          time: isoTimestampMicros(bill.operationalSortAt ?? bill.clientCreatedAt),
          workIdentity: bill.id.startsWith("approval:") ? bill.id : `bill:${bill.id}`,
        }))
        .sort((a, b) => {
          if (a.time !== b.time) return a.time < b.time ? -1 : 1;
          if (a.workIdentity === b.workIdentity) return 0;
          return a.workIdentity < b.workIdentity ? -1 : 1;
        });
      return {
        bills: ordered.map(({ bill }) => bill),
        error: failed[0]?.error,
        // Retrying a branch without cached rows briefly returns it to loading.
        isLoading: results.some((result) => result.isLoading && !result.isFetched),
        settledBranches: results.filter((result) => result.isFetched || result.isSuccess).length,
        totalBranches: results.length,
        isRetrying: results.some((result) => result.isFetching && (result.isError || (result.isLoading && result.isFetched))),
        refreshBranch: (locationId: string) => results[branches.findIndex(branch => branch.id === locationId)]?.refetch({ cancelRefetch: false }),
        retryFailed: () => Promise.all(failed.map((result) => result.refetch({ cancelRefetch: false }))),
      };
    },
  });
}
