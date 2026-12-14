"use client";
import { readPurchaseProduct } from "@/lib/purchase-product";


import { useInfiniteQuery, useMutation, useQueryClient, type InfiniteData, type QueryClient } from "@tanstack/react-query";

import { invalidateMoneyFlowLocations } from "@/lib/money-flow/invalidation";
import { INCOME_EXPENSE_APPROVAL_REQUESTS_QUERY_KEY } from "@/lib/income-expense/query-keys";
import { moneyFlowQueryKeys } from "@/lib/money-flow/query-keys";
import { createSupabaseBrowserClient } from "@/lib/supabase/client";
import { CASH_COUNT_OVERDUE_MESSAGE, isCashCountOverdueError } from "@/lib/cash-count-lock";
import type { MoneyTransfer, MoneyTransferItem, MoneyTransferSlip, MoneyTransferVirtualStatus } from "@/types";

export type MoneyTransferStatusFilter = MoneyTransferVirtualStatus | "all";
export type MoneyTransferKindFilter = "all" | "single" | "bundle";

type MoneyTransferListPage = {
  rows: MoneyTransfer[];
  statusCounts: Record<string, number>;
  nextCursor: { createdAt: string; id: string } | null;
};

type MoneyTransferListData = InfiniteData<
  MoneyTransferListPage,
  { createdAt: string; id: string } | null
>;

function displayedMoneyTransferStatus(transfer: MoneyTransfer): MoneyTransferVirtualStatus {
  return transfer.virtualStatus ?? transfer.transferStatus;
}

function moneyTransferMatchesSearch(transfer: MoneyTransfer, search: string) {
  if (!search) return true;
  return [
    transfer.customerName,
    transfer.accountNumber,
    transfer.accountName,
    transfer.bankName,
    transfer.transportStaffName,
    transfer.targetLocationName,
    transfer.rubberExportNo,
    transfer.timePayrollEmployeeName,
    transfer.timePayrollSourceLabel,
    transfer.id,
  ].filter(Boolean).join(" ").toLocaleLowerCase("th-TH").includes(search);
}

function compareMoneyTransfersNewestFirst(a: MoneyTransfer, b: MoneyTransfer) {
  const dateOrder = (b.createdAt ?? "").localeCompare(a.createdAt ?? "");
  return dateOrder || b.id.localeCompare(a.id);
}

function findCachedMoneyTransfer(queryClient: QueryClient, transferId: string) {
  const queries = queryClient.getQueryCache().findAll({
    queryKey: moneyFlowQueryKeys.moneyTransferListRoot(),
  });
  for (const query of queries) {
    const data = query.state.data as MoneyTransferListData | undefined;
    const match = data?.pages.flatMap((page) => page.rows).find((row) => row.id === transferId);
    if (match) return match;
  }
  return undefined;
}

function adjustedStatusCounts(
  counts: Record<string, number>,
  queryLocationId: string,
  saved: MoneyTransfer,
  previous: MoneyTransfer | undefined,
  operation: "create" | "update",
) {
  const next = { ...counts };
  const previousLocationId = previous?.locationId;
  const savedBelongsHere = saved.locationId === queryLocationId;
  const previousBelongedHere = previousLocationId === queryLocationId;
  const nextStatus = displayedMoneyTransferStatus(saved);
  if (operation === "create" && !previous) {
    if (!savedBelongsHere) return next;
    next.all = (next.all ?? 0) + 1;
    next[nextStatus] = (next[nextStatus] ?? 0) + 1;
    return next;
  }
  if (!previous) return next;
  const previousStatus = displayedMoneyTransferStatus(previous);
  if (previousBelongedHere && !savedBelongsHere) {
    next.all = Math.max(0, (next.all ?? 0) - 1);
    next[previousStatus] = Math.max(0, (next[previousStatus] ?? 0) - 1);
  } else if (!previousBelongedHere && savedBelongsHere) {
    next.all = (next.all ?? 0) + 1;
    next[nextStatus] = (next[nextStatus] ?? 0) + 1;
  } else if (savedBelongsHere && previousStatus !== nextStatus) {
    next[previousStatus] = Math.max(0, (next[previousStatus] ?? 0) - 1);
    next[nextStatus] = (next[nextStatus] ?? 0) + 1;
  }
  return next;
}

export function applySavedMoneyTransferToLists(
  queryClient: QueryClient,
  saved: MoneyTransfer,
  operation: "create" | "update",
) {
  const previous = findCachedMoneyTransfer(queryClient, saved.id);
  const queries = queryClient.getQueryCache().findAll({
    queryKey: moneyFlowQueryKeys.moneyTransferListRoot(),
  });
  for (const query of queries) {
    const [, queryLocationId, rawStatus, rawSearch, rawKind] = query.queryKey;
    if (typeof queryLocationId !== "string" || typeof rawStatus !== "string" || typeof rawSearch !== "string") continue;
    queryClient.setQueryData<MoneyTransferListData>(query.queryKey, (current) => {
      if (!current?.pages.length) return current;
      const status = rawStatus as MoneyTransferStatusFilter;
      const rows = current.pages.flatMap((page) => page.rows).filter((row) => row.id !== saved.id);
      const belongsToLocation = saved.locationId === queryLocationId;
      const matchesStatus = status === "all" || displayedMoneyTransferStatus(saved) === status;
      const matchesKind = rawKind === "bundle" ? saved.isPaymentBundle : rawKind !== "single" || !saved.isPaymentBundle;
      if (belongsToLocation && matchesStatus && matchesKind && moneyTransferMatchesSearch(saved, rawSearch)) rows.push(saved);
      rows.sort(compareMoneyTransfersNewestFirst);

      const rowDelta = rows.length - current.pages.reduce((total, page) => total + page.rows.length, 0);
      let offset = 0;
      const pages = current.pages.map((page, index) => {
        const isLastPage = index === current.pages.length - 1;
        const pageSize = page.rows.length + (index === 0 ? Math.max(0, rowDelta) : 0);
        const pageRows = rows.slice(offset, isLastPage ? rows.length : offset + pageSize);
        offset += pageRows.length;
        return {
          ...page,
          rows: pageRows,
          statusCounts: adjustedStatusCounts(
            page.statusCounts,
            queryLocationId,
            saved,
            previous,
            operation,
          ),
        };
      });
      return { ...current, pages };
    });
  }

  const targetStatus = displayedMoneyTransferStatus(saved);
  const searches = new Set<string>();
  for (const query of queries) {
    const [, queryLocationId, , rawSearch] = query.queryKey;
    if (queryLocationId === saved.locationId && typeof rawSearch === "string") searches.add(rawSearch);
  }
  for (const search of searches) {
    if (!moneyTransferMatchesSearch(saved, search)) continue;
    const targetKey = moneyFlowQueryKeys.moneyTransferList(saved.locationId, targetStatus, search);
    if (queryClient.getQueryData(targetKey)) continue;
    const sibling = queries.find((query) => query.queryKey[1] === saved.locationId);
    const siblingData = sibling
      ? queryClient.getQueryData<MoneyTransferListData>(sibling.queryKey)
      : undefined;
    const statusCounts = siblingData?.pages[0]?.statusCounts
      ?? adjustedStatusCounts({}, saved.locationId, saved, previous, operation);
    queryClient.setQueryData<MoneyTransferListData>(targetKey, {
      pages: [{ rows: [saved], statusCounts, nextCursor: null }],
      pageParams: [null],
    });
  }
}

function mapSlip(row: any): MoneyTransferSlip {
  return {
    id: row.id,
    inputMethod: row.input_method ?? null,
    amount: Number(row.amount ?? 0),
    referenceNumber: row.reference_number,
    fee: Number(row.fee ?? 0),
    senderName: row.sender_name,
    receiverName: row.receiver_name,
    transactionDate: row.transaction_date,
    slipImageUrl: row.slip_image_url,
    sortOrder: Number(row.sort_order ?? 0),
  };
}

function mapItem(row: any): MoneyTransferItem {
  return {
    id: row.id,
    sourceType: row.source_type,
    sourceId: row.source_id,
    ...(row.productType !== undefined && row.productType !== "rubber" ? { productType: readPurchaseProduct(row.productType) } : {}),
    customerName: row.customer_name,
    amount: Number(row.amount ?? 0),
    sourceNumber: row.sourceNumber ?? row.source_number,
    sourceDate: row.sourceDate ?? row.source_date,
    netWeightAfterDeduction: row.netWeightAfterDeduction == null ? null : Number(row.netWeightAfterDeduction),
    averagePrice: row.averagePrice == null ? null : Number(row.averagePrice),
    rubberValue: row.rubberValue == null ? null : Number(row.rubberValue),
    deductedAmount: row.deductedAmount == null ? null : Number(row.deductedAmount),
    netPayableAmount: row.netPayableAmount == null ? null : Number(row.netPayableAmount),
  };
}

export function mapMoneyTransferRow(row: any): MoneyTransfer {
  return {
    id: row.id,
    clientTempId: row.client_temp_id ?? row.id,
    idempotencyKey: row.idempotency_key ?? `server:${row.id}`,
    locationId: row.location_id,
    customerId: row.customer_id,
    customerName: row.customer_name,
    accountNumber: row.account_number,
    accountName: row.account_name,
    bankName: row.bank_name,
    netAmountToPay: Number(row.net_amount_to_pay ?? 0),
    accountingDate: row.accounting_date ?? null,
    receiptContractVersion: row.branch_receipt_contract_version == null ? null : 1,
    branchReceiptStatus: row.branch_receipt_status ?? null,
    branchReceivedByName: row.branch_received_by_name ?? null,
    branchReceivedAt: row.branch_received_at ?? null,
    virtualStatus: row.virtual_status ?? row.virtualStatus ?? row.transfer_status,
    paidAmount: row.paid_amount == null ? undefined : Number(row.paid_amount),
    sourceCount: row.source_count == null ? undefined : Number(row.source_count),
    slipCount: row.slip_count == null ? undefined : Number(row.slip_count),
    branchPaidAmount: row.branch_paid_amount == null ? undefined : Number(row.branch_paid_amount),
    purchaseCashReturned: Number(row.purchase_cash_returned ?? 0),
    hasPurchaseCancellation: row.has_purchase_cancellation === true,
    transferType: row.transfer_type ?? "customer",
    rubberExportId: row.rubber_export_id ?? null,
    rubberExportNo: row.rubber_export_no ?? null,
    timePayrollEmployeeName: row.time_payroll_employee_name ?? null,
    timePayrollSourceLabel: row.time_payroll_source_label ?? null,
    transportCost: row.transport_cost == null ? undefined : Number(row.transport_cost),
    transportStaffId: row.transport_staff_id,
    transportStaffName: row.transport_staff_name,
    targetLocationId: row.target_location_id,
    targetLocationName: row.target_location_name,
    transferStatus: row.transfer_status,
    syncStatus: row.sync_status ?? "synced",
    recordStatus: row.record_status ?? "active",
    revisionNo: Number(row.revision_no ?? 0),
    createdByUserId: row.created_by_user_id,
    createdByName: row.created_by_name,
    createdByPhone: row.created_by_phone,
    createdAt: row.created_at,
    updatedAt: row.updated_at,
    reportLockNo: row.report_lock_no ?? null,
    isPaymentBundle: Boolean(row.is_payment_bundle),
    bundleParentId: row.bundle_parent_id ?? null,
    bundleFrozenAt: row.bundle_frozen_at ?? null,
    outstandingAmount: row.outstanding_amount == null ? undefined : Number(row.outstanding_amount),
    bundleAllocatedAmount: row.bundle_allocated_amount == null ? undefined : Number(row.bundle_allocated_amount),
    bundleRemainingAmount: row.bundle_remaining_amount == null ? undefined : Number(row.bundle_remaining_amount),
    matchedChildId: row.matched_child_id ?? null,
    bundleSummary: row.bundle_summary ? {
      childCount: Number(row.bundle_summary.childCount ?? 0),
      originalTotal: Number(row.bundle_summary.originalTotal ?? 0),
      childPaidTotal: Number(row.bundle_summary.childPaidTotal ?? 0),
      amountDue: Number(row.bundle_summary.amountDue ?? 0),
      bundlePaidTotal: Number(row.bundle_summary.bundlePaidTotal ?? 0),
      allocatedTotal: Number(row.bundle_summary.allocatedTotal ?? 0),
      branchPaidAmount: Number(row.bundle_summary.branchPaidAmount ?? 0),
      remaining: Number(row.bundle_summary.remaining ?? 0),
      overpayment: Number(row.bundle_summary.overpayment ?? 0),
      status: row.bundle_summary.status,
    } : undefined,
    bundleChildren: Array.isArray(row.children) ? row.children.map(mapMoneyTransferRow) : undefined,
    slips: Array.isArray(row.slips)
      ? row.slips.map(mapSlip)
      : Array.isArray(row.money_transfer_slips) ? row.money_transfer_slips.map(mapSlip) : undefined,
    items: Array.isArray(row.money_transfer_items) ? row.money_transfer_items.map(mapItem) : undefined,
  };
}

export function useMoneyTransferList({
  locationId,
  status = "all",
  search = "",
  kind = "all",
}: {
  locationId: string;
  status?: MoneyTransferStatusFilter;
  search?: string;
  kind?: MoneyTransferKindFilter;
}) {
  const supabase = createSupabaseBrowserClient();
  const normalizedSearch = search.trim().toLocaleLowerCase("th-TH");
  const query = useInfiniteQuery({
    queryKey: moneyFlowQueryKeys.moneyTransferList(locationId, status, normalizedSearch, kind),
    initialPageParam: null as { createdAt: string; id: string } | null,
    enabled: Boolean(locationId),
    queryFn: async ({ pageParam }) => {
      const { data, error } = await supabase.rpc("get_money_transfer_list", {
        p_location_id: locationId,
        p_status: status,
        p_search: normalizedSearch,
        p_cursor_created_at: pageParam?.createdAt ?? null,
        p_cursor_id: pageParam?.id ?? null,
        p_page_size: 50,
        p_kind: kind,
      });
      if (error) throw new Error(error.message);
      const payload = (data ?? {}) as any;
      return {
        rows: (payload.rows ?? []).map(mapMoneyTransferRow) as MoneyTransfer[],
        statusCounts: (payload.statusCounts ?? {}) as Record<string, number>,
        nextCursor: payload.hasMore && payload.nextCreatedAt && payload.nextId
          ? { createdAt: String(payload.nextCreatedAt), id: String(payload.nextId) }
          : null,
      };
    },
    getNextPageParam: (lastPage) => lastPage.nextCursor ?? undefined,
    staleTime: 30_000,
  });
  return {
    transfers: query.data?.pages.flatMap((page) => page.rows) ?? [],
    statusCounts: query.data?.pages[0]?.statusCounts ?? {},
    hasMore: Boolean(query.hasNextPage),
    loadMore: query.fetchNextPage,
    isLoadingMore: query.isFetchingNextPage,
  };
}

export function isMoneyTransferMissingError(error: Error) {
  return error.message === "Money transfer not found"
    || error.message === "MONEY_TRANSFER_NOT_FOUND"
    || error.message.startsWith("MT_NOT_FOUND:");
}

export async function loadMoneyTransferDetail(transferId: string, signal?: AbortSignal) {
  const supabase = createSupabaseBrowserClient();
  const request = supabase.rpc("get_money_transfer_detail", { p_transfer_id: transferId });
  const { data, error } = await (signal ? request.abortSignal(signal) : request);
  if (error) throw new Error(error.message);
  return mapMoneyTransferRow(data);
}

export async function getMoneyTransferReceiptSourceDetails(transferId: string, signal?: AbortSignal) {
  const supabase = createSupabaseBrowserClient();
  const request = supabase.rpc("get_money_transfer_receipt_source_details", {
    p_transfer_id: transferId,
  });
  const { data, error } = await (signal ? request.abortSignal(signal) : request);
  if (error) throw new Error(error.message || "โหลดรายละเอียดต้นทางไม่สำเร็จ");
  const items = (data as any)?.items;
  if (!Array.isArray(items)) throw new Error("รูปแบบรายละเอียดต้นทางไม่ถูกต้อง");
  return items.map((item) => mapItem({
    ...item,
    id: item.itemId,
    source_type: item.sourceType,
    source_id: item.sourceId,
    customer_name: item.customerName,
    amount: item.netPayableAmount,
  }));
}

export function moneyTransferError(error: { message?: string }) {
  if (isCashCountOverdueError(error.message)) {
    if (typeof window !== "undefined") window.dispatchEvent(new Event("lanflow:cash-count-lock-changed"));
    return new Error(CASH_COUNT_OVERDUE_MESSAGE);
  }
  const message = error.message ?? "บันทึกรายการโอนเงินไม่สำเร็จ";
  if (message.includes("MT_SOURCE_ALREADY_USED")) return new Error("แหล่งจ่ายถูกใช้ในรายการโอนอื่นแล้ว กรุณาโหลดรายการใหม่");
  if (message.includes("MT_REVISION_CONFLICT")) return new Error("ข้อมูลถูกแก้ไขแล้ว กรุณาโหลดใหม่ก่อนบันทึก");
  if (message.includes("MT_OCR_DUPLICATE")) return new Error("สลิป OCR นี้ถูกใช้ในรายการที่ยังใช้งานอยู่แล้ว");
  if (message.includes("MT_IDEMPOTENCY_PAYLOAD_MISMATCH")) return new Error("คำขอบันทึกซ้ำมีข้อมูลไม่ตรงกับครั้งแรก กรุณาโหลดรายการใหม่");
  return new Error(message.replace(/^.*MT_[A-Z_]+:\s*/, ""));
}

export function useMoneyTransferMutations(
  locationId: string,
  ownerUserId = "",
  onReconciliationError?: () => void,
) {
  const supabase = createSupabaseBrowserClient();
  const queryClient = useQueryClient();
  const refreshSavedLocations = (saved: MoneyTransfer, submitted: MoneyTransfer) =>
    invalidateMoneyFlowLocations(queryClient, ownerUserId, [
      locationId,
      saved.locationId,
      saved.targetLocationId,
      submitted.locationId,
      submitted.targetLocationId,
    ], { throwOnError: true });
  const reconcileSavedTransfer = (
    saved: MoneyTransfer,
    submitted: MoneyTransfer,
    operation: "create" | "update",
  ) => {
    applySavedMoneyTransferToLists(queryClient, saved, operation);
    void refreshSavedLocations(saved, submitted).catch(() => onReconciliationError?.());
  };
  async function saveTransfer(transfer: MoneyTransfer, operation: "create" | "update") {
      const { data, error } = await supabase.rpc("save_money_transfer", {
        p_payload: { ...transfer, operation },
      });
      if (error) throw moneyTransferError(error);
      return mapMoneyTransferRow(data);
  }
  const addTransfer = useMutation({
    mutationFn: (transfer: MoneyTransfer) => saveTransfer(transfer, "create"),
    onSuccess: (saved, submitted) => reconcileSavedTransfer(saved, submitted, "create"),
  });
  const updateTransfer = useMutation({
    mutationFn: (transfer: MoneyTransfer) => saveTransfer(transfer, "update"),
    onSuccess: (saved, submitted) => reconcileSavedTransfer(saved, submitted, "update"),
  });
  const updateWorkTransferSlips = useMutation({
    mutationFn: async (transfer: MoneyTransfer) => {
      const { data, error } = await supabase.rpc("save_source_owned_money_transfer_slips", {
        p_transfer_id: transfer.id,
        p_expected_revision: transfer.revisionNo ?? 0,
        p_slips: transfer.slips ?? [],
      });
      if (error) throw moneyTransferError(error);
      return mapMoneyTransferRow(data);
    },
    onSuccess: (saved, submitted) => reconcileSavedTransfer(saved, submitted, "update"),
  });
  const deleteTransfer = useMutation({
    mutationFn: async ({ id, revisionNo }: Pick<MoneyTransfer, "id" | "revisionNo">) => {
      const transfer = await loadMoneyTransferDetail(id);
      const rpc = transfer.transferType === "branch"
        ? "request_branch_money_transfer_delete"
        : "delete_money_transfer";
      const { data, error } = await supabase.rpc(rpc, {
        p_transfer_id: id,
        p_expected_revision: revisionNo ?? 0,
      });
      if (error) throw new Error(error.message || "ลบรายการโอนเงินไม่สำเร็จ");
      const status = (data as { status?: unknown } | null)?.status;
      if (status !== "deleted" && status !== "pending_approval") {
        throw new Error("ลบรายการโอนเงินไม่สำเร็จ");
      }
      return { status, transfer };
    },
    onError: (error) => {
      if (isMoneyTransferMissingError(error) || /^(?:MT_REVISION_CONFLICT|(?:MT_)?REPORT_LOCKED):/.test(error.message)) {
        void queryClient.invalidateQueries({
          queryKey: [...moneyFlowQueryKeys.moneyTransferListRoot(), locationId],
        });
      }
    },
    onSuccess: ({ transfer }) => Promise.all([
      invalidateMoneyFlowLocations(queryClient, ownerUserId, [
        locationId,
        transfer.locationId,
        transfer.targetLocationId,
      ]),
      ...(transfer.transferType === "branch" ? [
        queryClient.invalidateQueries({ queryKey: [INCOME_EXPENSE_APPROVAL_REQUESTS_QUERY_KEY] }),
      ] : []),
    ]),
  });
  return { addTransfer, updateTransfer, updateWorkTransferSlips, deleteTransfer };
}
