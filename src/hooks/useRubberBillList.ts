"use client";

import { useInfiniteQuery, useQuery } from "@tanstack/react-query";

import { buildRubberBillReceiptModel } from "@/components/rubber-bills/bill-display";
import { assertApiResponse } from "@/lib/auth-fetch";
import { usePurchaseFetch, usePurchaseProduct } from "@/lib/purchase-product-context";
import { purchaseProduct } from "@/lib/purchase-product";
import {
  getPendingEvents,
  getRubberBillReceiptSnapshots,
  pruneRubberBillReceiptSnapshots,
  putRubberBillReceiptSnapshots,
} from "@/lib/idb-queue";
import { moneyFlowQueryKeys } from "@/lib/money-flow/query-keys";
import {
  mergeRubberBillLocalEvents,
  rubberBillFromSyncEvent,
  scopeRubberBillLocalEventsToServerRows,
} from "@/lib/rubber-bills/local-feed";
import { mapRubberBillFeedRow } from "@/lib/rubber-bills/map-feed-row";
import { createSupabaseBrowserClient } from "@/lib/supabase/client";
import { isJsonObject } from "@/lib/validation/primitives";
import type { RubberBill } from "@/types";

export type RubberBillListMode = "latest" | "unpriced" | "pending_approval" | "sync_problem";
export type RubberBillDocumentStatus = "any" | "editable" | "report_locked" | "in_transfer";

type FeedPage = {
  bills: RubberBill[];
  nextCursor: string | null;
};

async function localState(ownerUserId: string, locationId: string) {
  const [events, snapshots] = await Promise.all([
    getPendingEvents({ entity: "rubber_bills", ownerUserId, locationId }),
    getRubberBillReceiptSnapshots(locationId).catch(() => []),
  ]);
  return { events, snapshots };
}

export function matchesRubberBillSearch(bill: RubberBill, search: string) {
  if (!search) return true;
  return [bill.billNo, bill.localBillNo, bill.serverBillNo, bill.billDate, bill.customerName,
    bill.billType, bill.createdByName, bill.createdByPhone, bill.approvalProposedSummary?.customerName,
    bill.approvalProposedSummary?.billDate, bill.approvalProposedSummary?.billType].join(" ").toLocaleLowerCase("th-TH").includes(search.trim().toLocaleLowerCase("th-TH"));
}

function matchesMode(bill: RubberBill, mode: RubberBillListMode) {
  if (mode === "unpriced") return (bill.weighItems ?? []).some((item) => item.price <= 0);
  if (mode === "pending_approval") return bill.approvalPending === true;
  if (mode === "sync_problem") return bill.syncStatus === "failed" || bill.syncStatus === "conflict";
  return true;
}

function matchesDocumentStatus(bill: RubberBill, status: RubberBillDocumentStatus) {
  if (status === "editable") return !bill.reportLockNo && !bill.transferLockId && !bill.approvalPending;
  if (status === "report_locked") return Boolean(bill.reportLockNo);
  if (status === "in_transfer") return Boolean(bill.transferLockId);
  return true;
}

function sortBills(bills: RubberBill[], mode: RubberBillListMode) {
  const direction = mode === "latest" ? -1 : 1;
  return [...bills].sort((a, b) => {
    const aSort = a.operationalSortAt ?? a.serverCreatedAt ?? a.clientCreatedAt;
    const bSort = b.operationalSortAt ?? b.serverCreatedAt ?? b.clientCreatedAt;
    return direction * (aSort.localeCompare(bSort) || a.id.localeCompare(b.id));
  });
}

async function persistReceiptSnapshots(bills: RubberBill[], signal: AbortSignal) {
  const snapshots = bills.filter((bill) => bill.serverBillNo).map((bill) => ({
    billId: bill.id,
    locationId: bill.locationId,
    serverBillNo: bill.serverBillNo!,
    serverReceivedAt: bill.serverReceivedAt ?? bill.serverCreatedAt ?? bill.clientRecordedAt,
    revisionNo: bill.revisionNo,
    bill,
    receipt: buildRubberBillReceiptModel(bill),
  }));
  if (snapshots.length === 0) return;
  try {
    await putRubberBillReceiptSnapshots(snapshots, signal);
    if (!signal.aborted) {
      void pruneRubberBillReceiptSnapshots(snapshots[0].locationId, 100)
        .catch((error) => console.warn("Unable to prune paged rubber bill receipts", error));
    }
  } catch (error) {
    console.warn("Unable to cache paged rubber bill receipts", error);
  }
}

export function useRubberBillList({
  ownerUserId,
  locationId,
  mode,
  documentStatus,
  search,
}: {
  ownerUserId: string;
  locationId: string;
  mode: RubberBillListMode;
  documentStatus: RubberBillDocumentStatus;
  search: string;
}) {
  const product = usePurchaseProduct();
  const authFetch = usePurchaseFetch();
  const normalizedSearch = search.trim().toLocaleLowerCase("th-TH");
  const localQuery = useQuery({
    queryKey: ["rubberBillLocalState", ownerUserId, locationId],
    enabled: Boolean(ownerUserId && locationId), networkMode: "always",
    queryFn: async () => ({ events: await getPendingEvents({ entity: "rubber_bills", ownerUserId, locationId }) }), staleTime: 0,
  });
  const query = useInfiniteQuery({
    queryKey: moneyFlowQueryKeys.rubberBillOperationalFeed(
      ownerUserId, locationId, mode, documentStatus, normalizedSearch, product,
    ),
    initialPageParam: null as string | null,
    enabled: Boolean(ownerUserId && locationId),
    // This query owns both the server feed and the IndexedDB fallback. TanStack's
    // default "online" mode would pause an invalidated query while offline and
    // hide a draft that was just added to the local queue.
    networkMode: "always",
    queryFn: async ({ pageParam, signal }): Promise<FeedPage> => {
      if (mode === "sync_problem") {
        const events = await getPendingEvents({ entity: "rubber_bills", ownerUserId, locationId });
        const bills = events
          .filter((event) => event.status === "failed" || event.status === "conflict")
          .sort((a, b) => b.timestamp - a.timestamp || b.id.localeCompare(a.id))
          .map((event) => rubberBillFromSyncEvent(event, ownerUserId))
          .filter((bill): bill is RubberBill => bill !== null)
          .filter((bill) => purchaseProduct(bill) === product && matchesRubberBillSearch(bill, normalizedSearch));
        return { bills, nextCursor: null };
      }
      if (typeof navigator !== "undefined" && !navigator.onLine) {
        const { events, snapshots } = await localState(ownerUserId, locationId);
        const normalEvents = events.filter((event) => event.status === "pending" || event.payload.background === true);
        const cached = snapshots.map((snapshot) => snapshot.bill).filter(bill => purchaseProduct(bill) === product);
        const merged = mergeRubberBillLocalEvents(cached, normalEvents, ownerUserId)
          .filter((bill) => purchaseProduct(bill) === product && matchesMode(bill, mode))
          .filter((bill) => matchesDocumentStatus(bill, documentStatus))
          .filter((bill) => matchesRubberBillSearch(bill, normalizedSearch));
        return {
          bills: sortBills(merged, mode),
          nextCursor: null,
        };
      }

      const params = new URLSearchParams({
        locationId,
        mode,
        documentStatus,
        search: normalizedSearch,
        limit: "50",
      });
      if (pageParam) params.set("cursor", pageParam);
      const response = await authFetch(`/api/lanflow/rubber-bills/feed?${params}`, { signal });
      await assertApiResponse(response);
      const payload: unknown = await response.json().catch(() => null);
      signal.throwIfAborted();
      const invalidPage = "โหลดรายการบิลยางไม่สำเร็จ เพราะรูปแบบหน้าข้อมูลไม่ถูกต้อง";
      if (!isJsonObject(payload) || !Array.isArray(payload.rows) || !payload.rows.every(isJsonObject)
          || typeof payload.hasMore !== "boolean") {
        throw new Error(invalidPage);
      }
      const { nextCursor } = payload;
      if ((nextCursor !== null && typeof nextCursor !== "string")
          || payload.hasMore !== (nextCursor !== null)
          || (nextCursor !== null && (!payload.rows.length || !nextCursor.trim() || nextCursor === pageParam))) {
        throw new Error(invalidPage);
      }
      const serverBills = payload.rows.map(mapRubberBillFeedRow);
      // A page is sufficient for additive caching, but never authoritative for
      // deleting receipts that may live outside the loaded cursor window.
      // Approval rows can include transient proposed values and must not replace
      // the current-revision receipt snapshot used by offline printing.
      if (mode !== "pending_approval") await persistReceiptSnapshots(serverBills, signal);
      const currentEvents = (await getPendingEvents({ entity: "rubber_bills", ownerUserId, locationId }))
        .filter(event => event.status === "pending" || event.payload.background === true);
      const localEvents = documentStatus === "editable"
        ? scopeRubberBillLocalEventsToServerRows(serverBills, currentEvents, pageParam === null)
        : currentEvents;
      const merged = mergeRubberBillLocalEvents(
        serverBills,
        localEvents,
        ownerUserId,
        documentStatus === "editable"
          ? "replace"
          : pageParam === null
          ? "replace"
          : mode === "pending_approval"
            || documentStatus === "report_locked"
            || documentStatus === "in_transfer"
            ? "server_authoritative"
            : "suppress",
      )
        .filter((bill) => purchaseProduct(bill) === product && matchesMode(bill, mode))
        .filter((bill) => matchesDocumentStatus(bill, documentStatus))
        .filter((bill) => matchesRubberBillSearch(bill, normalizedSearch));
      return {
        bills: sortBills(merged, mode),
        nextCursor,
      };
    },
    getNextPageParam: (lastPage) => lastPage.nextCursor ?? undefined,
    refetchOnWindowFocus: true,
    staleTime: 30_000,
  });

  const cachedBills = query.data?.pages.flatMap((page) => page.bills) ?? [];
  const localEvents = localQuery.data?.events.filter(event => event.status === "pending" || event.payload.background) ?? [];
  const bills = mode === "sync_problem" ? cachedBills : sortBills(mergeRubberBillLocalEvents(cachedBills,
    documentStatus === "editable" ? scopeRubberBillLocalEventsToServerRows(cachedBills, localEvents, true) : localEvents, ownerUserId)
    .filter(bill => purchaseProduct(bill) === product && matchesMode(bill, mode) && matchesDocumentStatus(bill, documentStatus) && matchesRubberBillSearch(bill, normalizedSearch)), mode);
  return {
    bills,
    isLoading: query.isLoading,
    isFetchingNextPage: query.isFetchingNextPage,
    hasMore: Boolean(query.hasNextPage),
    fetchNextPage: query.fetchNextPage,
    error: query.error,
  };
}

export function useRubberBillWorkCounts(ownerUserId: string, locationId: string) {
  const product = usePurchaseProduct();
  const supabase = createSupabaseBrowserClient();
  return useQuery({
    queryKey: moneyFlowQueryKeys.rubberBillWorkCounts(ownerUserId, locationId, product),
    enabled: Boolean(ownerUserId && locationId),
    networkMode: "always",
    queryFn: async () => {
      const events = await getPendingEvents({ entity: "rubber_bills", ownerUserId, locationId }).catch(() => []);
      if (typeof navigator !== "undefined" && !navigator.onLine) {
        return {
          unpriced: 0,
          pendingApproval: 0,
          syncProblem: new Set(events.filter((event) => (event.payload.productType ?? "rubber") === product && (event.status === "failed" || event.status === "conflict")).map((event) => event.id)).size,
        };
      }
      const request = supabase.rpc("get_rubber_bill_work_counts", { p_location_id: locationId });
      const { data, error } = await (product !== "rubber" ? request.setHeader("X-Lanflow-Product", product) : request);
      if (error) throw new Error(error.message);
      const value = (data ?? {}) as Record<string, unknown>;
      return {
        unpriced: Number(value.unpriced ?? 0),
        pendingApproval: Number(value.pendingApproval ?? 0),
        syncProblem: new Set(events.filter((event) => (event.payload.productType ?? "rubber") === product && (event.status === "failed" || event.status === "conflict")).map((event) => event.id)).size,
      };
    },
    refetchInterval: 60_000,
    staleTime: 30_000,
    placeholderData: (previous) => previous,
  });
}
