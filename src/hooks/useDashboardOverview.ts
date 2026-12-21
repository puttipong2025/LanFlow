"use client";

import { useQuery } from "@tanstack/react-query";
import { ApiResponseError, assertApiResponse, authFetch } from "@/lib/auth-fetch";
import { dashboardPollInterval } from "@/lib/dashboard-freshness";
import { moneyFlowQueryKeys } from "@/lib/money-flow/query-keys";
import type {
  DashboardBranchSummary,
  DashboardMoneyHistory,
  DashboardMoneyHistoryAction,
  DashboardSnapshot,
} from "@/types/dashboard";

function accessDenied(error: unknown) {
  return error instanceof ApiResponseError && (error.status === 401 || error.status === 403);
}

function canRetryDashboardRead(error: unknown) {
  return !accessDenied(error) && !(error instanceof ApiResponseError && error.status === 400);
}

function retryDashboardRead(failures: number, error: Error) {
  return failures < 1 && canRetryDashboardRead(error);
}

export function useDashboardBranchSummaries(
  ownerUserId: string,
  online: boolean,
  options: { autoFetch?: boolean } = {},
) {
  return useQuery({
    queryKey: [...moneyFlowQueryKeys.dashboardBranchSummaries(), ownerUserId],
    enabled: Boolean(ownerUserId) && online && options.autoFetch !== false,
    queryFn: async ({ client, queryKey, signal }) => {
      const response = await authFetch(
        "/api/lanflow/dashboard/branch-summaries",
        { cache: "no-store", signal },
      );
      // A later outage must not bring back balances from before access was revoked.
      if (!signal.aborted && (response.status === 401 || response.status === 403)) {
        client.setQueryData<DashboardBranchSummary[]>(queryKey, []);
      }
      await assertApiResponse(response);
      return response.json() as Promise<DashboardBranchSummary[]>;
    },
    staleTime: Number.POSITIVE_INFINITY,
    refetchOnReconnect: "always",
    retry: retryDashboardRead,
  });
}

export function useDashboardSnapshot(
  locationId: string,
  online: boolean,
  requestedVersion: number | null = null,
) {
  return useQuery({
    queryKey: moneyFlowQueryKeys.dashboardSnapshot(locationId),
    enabled: Boolean(locationId) && online,
    queryFn: async ({ signal }) => {
      const params = new URLSearchParams({ locationId });
      const response = await authFetch(
        `/api/lanflow/dashboard/snapshot?${params}`,
        { cache: "no-store", signal },
      );
      await assertApiResponse(response);
      return response.json() as Promise<DashboardSnapshot>;
    },
    refetchInterval: ({ state }) => {
      if (!canRetryDashboardRead(state.error)) return false;
      if (state.error && !state.data) return 30_000;
      const interval = dashboardPollInterval(state.data, requestedVersion);
      return state.error && interval !== false ? Math.max(5_000, interval) : interval;
    },
    retry: retryDashboardRead,
  });
}

export function useDashboardMoneyHistory(
  locationId: string,
  online: boolean,
  eventDate: string | null,
  action: DashboardMoneyHistoryAction,
  page: number
) {
  return useQuery({
    queryKey: [
      ...moneyFlowQueryKeys.dashboardMoneyHistory(locationId),
      eventDate,
      action,
      page,
    ],
    enabled: Boolean(locationId) && online,
    queryFn: async ({ signal }) => {
      const params = new URLSearchParams({ locationId });
      if (eventDate) params.set("date", eventDate);
      if (action !== "all") params.set("action", action);
      params.set("page", String(page));
      const response = await authFetch(
        `/api/lanflow/dashboard/feed?${params}`,
        { cache: "no-store", signal },
      );
      await assertApiResponse(response);
      return response.json() as Promise<DashboardMoneyHistory>;
    },
    placeholderData: (previousData, previousQuery) =>
      previousQuery?.queryKey[1] === locationId &&
      previousQuery?.queryKey[2] === eventDate &&
      previousQuery?.queryKey[3] === action
        ? previousData
        : undefined,
    retry: retryDashboardRead,
  });
}
