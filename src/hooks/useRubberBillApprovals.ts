import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { useEffect, useState } from "react";

import {
  clearAllRubberBillApprovalSettingsCache,
  loadRubberBillApprovalSettingsCache,
  isRubberBillApprovalSettings,
  saveRubberBillApprovalSettingsCache,
} from "@/lib/rubber-bills/approval";
import { ACTIONABLE_BADGES_QUERY_KEY } from "@/hooks/useActionableBadges";
import { moneyFlowQueryKeys } from "@/lib/money-flow/query-keys";
import { usePurchaseFetch, usePurchaseProduct } from "@/lib/purchase-product-context";
import { getConnectivitySnapshot } from "@/lib/connectivity";
import { acceptRubberManagerCommand, runRubberCentralQueue } from "@/lib/rubber-bills/central-sync";
import type { EffectiveRubberApprovalSettings } from "@/types";

export const RUBBER_BILL_APPROVAL_SETTINGS_KEY = "rubberBillApprovalSettings";

export function useRubberBillApprovals({
  locationId,
  ownerUserId,
}: {
  locationId: string;
  ownerUserId: string;
}) {
  const product = usePurchaseProduct();
  const authFetch = usePurchaseFetch();
  const queryClient = useQueryClient();
  const [cachedSettings, setCachedSettings] = useState(() => ({
    locationId,
    product,
    value: loadRubberBillApprovalSettingsCache(locationId, undefined, product),
  }));

  useEffect(() => {
    setCachedSettings({ locationId, product, value: loadRubberBillApprovalSettingsCache(locationId, undefined, product) });
  }, [locationId, product]);

  const settingsQuery = useQuery({
    queryKey: product === "rubber" ? [RUBBER_BILL_APPROVAL_SETTINGS_KEY, locationId] : [RUBBER_BILL_APPROVAL_SETTINGS_KEY, locationId, product],
    enabled: Boolean(locationId),
    queryFn: async (): Promise<EffectiveRubberApprovalSettings> => {
      const response = await authFetch(`/api/lanflow/rubber-bills/approval-settings?locationId=${encodeURIComponent(locationId)}`);
      const data = await response.json().catch(() => ({}));
      if (!response.ok) throw new Error(
        typeof data?.errorMessage === "string" && data.errorMessage
          ? data.errorMessage : "โหลดกติกาอนุมัติไม่สำเร็จ",
      );
      if (!isRubberBillApprovalSettings(data, locationId)) throw new Error("กติกาบิลยางไม่ตรงตามรูปแบบหรือสาขาที่กำหนด");
      return data;
    },
  });

  useEffect(() => {
    if (!settingsQuery.data) return;
    saveRubberBillApprovalSettingsCache(settingsQuery.data, undefined, undefined, product);
    setCachedSettings({
      locationId: settingsQuery.data.locationId,
      product,
      value: { ...settingsQuery.data, cachedAt: new Date().toISOString() },
    });
  }, [settingsQuery.data, product]);

  function refreshApprovalQueue(scope: { ownerUserId: string; locationId: string }) {
    const feed = moneyFlowQueryKeys.rubberBillOperationalFeedRoot();
    return Promise.all([
      queryClient.invalidateQueries({ queryKey: [...feed, "approvalQueue", scope.ownerUserId, scope.locationId] }),
      queryClient.invalidateQueries({ queryKey: [...feed, scope.ownerUserId, scope.locationId] }),
      queryClient.invalidateQueries({ queryKey: moneyFlowQueryKeys.rubberBillWorkCounts(scope.ownerUserId, scope.locationId) }),
      queryClient.invalidateQueries({ queryKey: moneyFlowQueryKeys.rubberBillWorkCounts(scope.ownerUserId, "all") }),
      queryClient.invalidateQueries({ queryKey: [ACTIONABLE_BADGES_QUERY_KEY] }),
    ]);
  }

  const saveSettingsMutation = useMutation({
    networkMode: "always",
    mutationFn: async ({
      nonCurrentDateRequiresApproval,
      locationId: submissionLocationId,
    }: {
      nonCurrentDateRequiresApproval: boolean;
      locationId: string;
    }) => {
      if (!getConnectivitySnapshot()) throw new Error("การตั้งค่าบิลยางใช้ได้เมื่อออนไลน์เท่านั้น");
      const response = await authFetch(`/api/lanflow/rubber-bills/approval-settings?locationId=${encodeURIComponent(submissionLocationId)}`, {
        method: "PUT",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ nonCurrentDateRequiresApproval }),
      });
      const data = await response.json().catch(() => ({}));
      if (!response.ok) {
        throw new Error(typeof data?.errorMessage === "string" && data.errorMessage
          ? data.errorMessage : "บันทึกการตั้งค่าไม่สำเร็จ");
      }
      if (!isRubberBillApprovalSettings(data, submissionLocationId)
          || data.nonCurrentDateRequiresApproval !== nonCurrentDateRequiresApproval) {
        throw new Error("ระบบไม่ตอบกลับผลการบันทึกกฎวันที่ตามรูปแบบที่กำหนด");
      }
      return data;
    },
    onSuccess: async (settings: EffectiveRubberApprovalSettings) => {
      clearAllRubberBillApprovalSettingsCache();
      queryClient.setQueryData(product === "rubber" ? [RUBBER_BILL_APPROVAL_SETTINGS_KEY, settings.locationId] : [RUBBER_BILL_APPROVAL_SETTINGS_KEY, settings.locationId, product], settings);
      await queryClient.invalidateQueries({ queryKey: [RUBBER_BILL_APPROVAL_SETTINGS_KEY] });
    },
  });

  type ApprovalCommand = { id: string; locationId: string; ownerUserId: string };
  const commandOptions = {
    networkMode: "always" as const,
    onSuccess: (_data: unknown, variables: ApprovalCommand) => {
      void runRubberCentralQueue(queryClient, variables.ownerUserId)
        .catch(error => console.warn("Unable to start approval queue sync", error));
    },
    // Refresh in the background so a slow read cannot delay the local command result.
    onSettled: (_data: unknown, _error: unknown, variables: ApprovalCommand) => {
      void refreshApprovalQueue(variables).catch(error => console.warn("Unable to refresh approval queries", error));
    },
  };
  const approveMutation = useMutation({
    ...commandOptions,
    mutationFn: (variables: ApprovalCommand) =>
      acceptRubberManagerCommand(variables.ownerUserId, variables.locationId, variables.id, "approve", product),
  });

  const deleteMutation = useMutation({
    ...commandOptions,
    mutationFn: (variables: ApprovalCommand) =>
      acceptRubberManagerCommand(variables.ownerUserId, variables.locationId, variables.id, "cancel", product),
  });

  return {
    settings: settingsQuery.data ?? (cachedSettings.locationId === locationId && cachedSettings.product === product ? cachedSettings.value : undefined),
    isLoading: settingsQuery.isLoading,
    isFetching: settingsQuery.isFetching,
    error: settingsQuery.error,
    refreshSettings: settingsQuery.refetch,
    saveGlobalDateRule: (nonCurrentDateRequiresApproval: boolean) => saveSettingsMutation.mutateAsync({
      nonCurrentDateRequiresApproval,
      locationId,
    }),
    approveRequest: (id: string, approvalLocationId: string) => approveMutation.mutateAsync({
      id,
      locationId: approvalLocationId,
      ownerUserId,
    }),
    deleteRequest: (id: string, approvalLocationId: string) => deleteMutation.mutateAsync({
      id,
      locationId: approvalLocationId,
      ownerUserId,
    }),
  };
}
