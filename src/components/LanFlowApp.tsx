"use client";
import { purchaseProductPath } from "@/lib/purchase-product";

import { readPurchaseProduct } from "@/lib/purchase-product";

import { PurchaseProductProvider } from "@/lib/purchase-product-context";
import type { PurchaseProduct } from "@/lib/purchase-product";
import { PurchaseUiContext } from "@/lib/lanflow/purchase-ui-context";
import { showsPurchaseTab, canMountPurchaseTab, visiblePurchaseBadges, visibleThresholdAlert, type PurchaseUiSource } from "@/lib/lanflow/purchase-ui";
import { useBrowserApprovals } from "@/hooks/useBrowserApprovals";
import { withBonusLeaveGuard } from "@/lib/branch-bonus/navigation";
import { ShieldCheck } from "lucide-react";
import dynamic from "next/dynamic";
import { toast } from "sonner";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { useAuthContext } from "@/components/AuthProvider";

import type { Location, Profile } from "@/types";
import { assertApiResponse, authFetch } from "@/lib/auth-fetch";
import { useLanFlowOfflineSyncCoordinator } from "@/hooks/useLanFlowOfflineSyncCoordinator";
import { useActionableBadges } from "@/hooks/useActionableBadges";
import { useBranchCreateGuard } from "@/hooks/useBranchCreateGuard";
import { useRubberWeightAlert } from "@/hooks/useRubberWeightAlert";
import { useCashCountLocks } from "@/hooks/useCashCountLocks";
import { CashCountLockNotice } from "@/components/cash-counts/CashCountLockNotice";
import { CashCountLockScreen } from "@/components/cash-counts/CashCountLockScreen";
import {
  readBootstrapCache,
  readBootstrapCacheGeneration,
  clearBusinessBootstrapCache,
  readLastLocationPreference,
  resolveSelectedLocationId,
  writeBootstrapCache,
  writeLastLocationPreference,
} from "@/lib/lanflow/bootstrap-cache";
import { bootstrapAccessChanged, fetchBootstrap } from "@/lib/lanflow/bootstrap-request";
import {
  BRANCH_CONFIRMATION_DEFAULT_MINUTES,
  clearBranchCreateGuardState,
  resolveBranchConfirmationMinutes,
} from "@/lib/lanflow/branch-create-guard";
import { type Tab } from "@/components/lanflow/tabs";
import { Dashboard } from "@/components/dashboard/Dashboard";
import { AppHeader } from "@/components/lanflow/AppHeader";
import { NavigationTabs } from "@/components/lanflow/NavigationTabs";
import { AccountActions } from "@/components/lanflow/AccountActions";
import {
  canAccessSourceLocation,
  canManageSystemFeatures,
  canManageTimePayroll,
  canUseMoneyTransfer,
  canUseReports,
  profileAccessKey,
} from "@/lib/permissions";
import {
  getOfflineTabBlockMessage,
  isTabBlockedOffline,
  OFFLINE_FALLBACK_TAB,
} from "@/lib/offline-module-policy";
import { isDeviceOnline } from "@/lib/connectivity";
import { useOnlineStatus } from "@/hooks/useOnlineStatus";
import { useServiceUnavailable } from "@/lib/service-health";
import { useRubberBillOcrQueue, type RubberBillOcrQueueItem } from "@/hooks/useRubberBillOcrQueue";
import { RubberWeightAlertDialog } from "@/components/lanflow/RubberWeightAlertDialog";
import {
  DEFAULT_RUBBER_WEIGHT_ALERT_CONFIG,
  resolveRubberWeightAlertConfig,
  type RubberWeightAlertConfig,
} from "@/lib/lanflow/rubber-weight-alert";

function ModuleLoadingState() {
  return (
    <div
      role="status"
      aria-live="polite"
      aria-busy="true"
      className="rounded-xl border border-black/10 bg-white p-5 shadow-sm"
    >
      <div aria-hidden="true" className="space-y-4">
        <div className="h-7 w-48 rounded-md bg-mint" />
        <div className="grid gap-3 sm:grid-cols-3">
          <div className="h-24 rounded-lg bg-sand" />
          <div className="h-24 rounded-lg bg-sand" />
          <div className="h-24 rounded-lg bg-sand" />
        </div>
        <div className="h-36 rounded-lg bg-sand" />
      </div>
      <p className="mt-4 text-pretty text-sm font-semibold text-ink/65">
        กำลังโหลดโมดูล...
      </p>
    </div>
  );
}

const CustomersModule = dynamic(
  () => import("./CustomersModule").then((module) => module.CustomersModule),
  { loading: ModuleLoadingState },
);
const TransportModule = dynamic(
  () => import("./TransportModule").then((module) => module.TransportModule),
  { loading: ModuleLoadingState },
);
const MoneyTransferModule = dynamic(
  () => import("./MoneyTransferModule").then((module) => module.MoneyTransferModule),
  { loading: ModuleLoadingState },
);
const AdminModule = dynamic(
  () => import("./AdminModule").then((module) => module.AdminModule),
  { loading: ModuleLoadingState },
);
const TimeTrackingModule = dynamic(
  () => import("./TimeTrackingModule").then((module) => module.TimeTrackingModule),
  { loading: ModuleLoadingState },
);
const RubberBillsModule = dynamic(
  () => import("@/components/rubber-bills/RubberBillsModule").then((module) => module.RubberBillsModule),
  { loading: ModuleLoadingState },
);
const IncomeExpenseModule = dynamic(
  () => import("@/components/income-expense/IncomeExpenseModule").then((module) => module.IncomeExpenseModule),
  { loading: ModuleLoadingState },
);
const AcidStockModule = dynamic(
  () => import("@/components/acid-stock/AcidStockModule").then((module) => module.AcidStockModule),
  { loading: ModuleLoadingState },
);
const ReportsModule = dynamic(
  () => import("@/components/reports/ReportsModule").then((module) => module.ReportsModule),
  { loading: ModuleLoadingState },
);
const RubberExportsModule = dynamic(
  () => import("@/components/rubber-exports/RubberExportsModule").then((module) => module.RubberExportsModule),
  { loading: ModuleLoadingState },
);
const CashCountModule = dynamic(
  () => import("@/components/cash-counts/CashCountModule").then((module) => module.CashCountModule),
  { loading: ModuleLoadingState },
);
const BranchBonusModule = dynamic(() => import("@/components/branch-bonus/IndividualBonusModule").then(m => m.IndividualBonusModule), { loading: ModuleLoadingState });
type AppReadinessProps = { onReadyChange: (ready: boolean) => void };

export function LanFlowApp({ onReadyChange }: AppReadinessProps) {
  const auth = useAuthContext();
  if (auth.profile?.role === "user") return <UserTimePayrollApp onReadyChange={onReadyChange} />;
  return <BusinessLanFlowApp onReadyChange={onReadyChange} />;
}

function UserTimePayrollApp({ onReadyChange }: AppReadinessProps) {
  const auth = useAuthContext();
  const ownerId = auth.profile?.id;
  const access = profileAccessKey(auth.profile);
  const online = useOnlineStatus();
  const [profile, setProfile] = useState<Profile | null>(null);
  const [state, setState] = useState<"loading" | "ready" | "error">("loading");
  useEffect(() => { onReadyChange(!online || state !== "loading"); }, [online, state, onReadyChange]);

  useEffect(() => {
    const url = new URL(window.location.href);
    if (!url.searchParams.has("tab") && !url.searchParams.has("bill")) return;
    url.searchParams.delete("tab");
    url.searchParams.delete("bill");
    window.history.replaceState(null, "", url);
  }, []);

  useEffect(() => {
    if (!online || !access || !ownerId) return;
    const controller = new AbortController();

    async function loadUserProfile(ownerId: string) {
      setState("loading");
      try {
        const data = await fetchBootstrap({ ownerId, access, signal: controller.signal, refreshProfile: auth.refreshProfile });
        if (controller.signal.aborted) return;

        clearBusinessBootstrapCache(data.profile.id);
        clearBranchCreateGuardState(data.profile.id);
        // Retain pending work after a downgrade; the User shell has no business
        // sync hooks and every replay must revalidate its owner's business role.
        setProfile(data.profile);
        setState("ready");
      } catch (error) {
        if (controller.signal.aborted) return;
        console.error("User time and payroll bootstrap failed", error);
        setState("error");
      }
    }

    void loadUserProfile(ownerId);
    return () => controller.abort();
  }, [access, auth.refreshProfile, online, ownerId]);

  const header = (
    <section className="border-b border-mint bg-white shadow-sm">
      <div className="mx-auto flex w-full max-w-7xl items-center justify-between gap-4 px-4 py-4">
        <div className="min-w-0">
          <h1 className="text-balance text-xl font-bold text-ink">เวลาและเงินเดือน</h1>
          <p className="truncate text-sm text-ink/60">
            {auth.profile?.name} · {online ? "ออนไลน์" : "ออฟไลน์"}
          </p>
        </div>
        <AccountActions online={online} onLogout={auth.logout} />
      </div>
    </section>
  );

  if (!online) {
    return (
      <main className="min-h-screen bg-sand">
        {header}
        <section className="mx-auto w-full max-w-3xl px-4 py-10">
          <div role="status" className="rounded-xl border border-black/10 bg-white p-5 shadow-sm">
            <h2 className="text-balance text-lg font-bold text-ink">ต้องเชื่อมต่ออินเทอร์เน็ต</h2>
            <p className="mt-2 text-pretty text-sm text-ink/65">เวลาและเงินเดือนใช้งานได้เมื่อออนไลน์เท่านั้น</p>
          </div>
        </section>
      </main>
    );
  }

  if (state === "loading") return null;

  if (state === "error" || !profile) {
    return (
      <main className="min-h-screen bg-sand">
        {header}
        <section className="mx-auto w-full max-w-3xl px-4 py-10">
          <div role="alert" className="rounded-xl border border-danger/25 bg-white p-5 shadow-sm">
            <h2 className="text-balance text-lg font-bold text-danger">โหลดสิทธิ์ไม่สำเร็จ</h2>
            <p className="mt-2 text-pretty text-sm text-ink/65">กรุณารีเฟรชหน้าเพื่อลองอีกครั้ง</p>
          </div>
        </section>
      </main>
    );
  }

  if (!profile.primaryLocationId) {
    return (
      <main className="min-h-screen bg-sand">
        {header}
        <section className="mx-auto w-full max-w-3xl px-4 py-10 text-center">
          <div className="rounded-xl border border-black/10 bg-white p-6 shadow-sm">
            <ShieldCheck size={32} className="mx-auto text-leaf" />
            <h2 className="mt-3 text-balance text-lg font-bold text-ink">ยังไม่ได้กำหนดสาขาหลัก</h2>
            <p className="mt-2 text-pretty text-sm text-ink/65">กรุณาติดต่อผู้ดูแลระบบก่อนใช้งานเวลาและเงินเดือน</p>
          </div>
        </section>
      </main>
    );
  }

  return (
    <main className="min-h-screen bg-sand">
      {header}
      <section className="mx-auto w-full max-w-7xl px-3 py-5 sm:px-4 sm:py-6">
        <TimeTrackingModule profile={profile} online={online} locations={[]} />
      </section>
    </main>
  );
}

function BusinessLanFlowApp({ onReadyChange }: AppReadinessProps) {
  const auth = useAuthContext();
  const authProfileId = auth.profile?.id;
  const authAccess = profileAccessKey(auth.profile);
  const queueOwnerUserId = authProfileId ?? "";
  
  const [activeTab, setActiveTab] = useState<Tab>("dashboard");
  const [purchaseSource, setPurchaseSource] = useState<PurchaseUiSource>(null);
  const [locations, setLocations] = useState<Location[]>([]);
  const [profile, setProfile] = useState<Profile>(auth.profile as Profile);
  const [selectedLocationId, setSelectedLocationId] = useState(
    auth.profile?.primaryLocationId ?? auth.profile?.locationIds[0] ?? ""
  );
  const [pendingMoneyTransferSource, setPendingMoneyTransferSource] = useState<{
    transferId: string;
    locationId: string;
  } | null>(null);
  const [pendingRubberBillSource, setPendingRubberBillSource] = useState<{
    locationId: string;
    billDate?: string;
  } | null>(null);
  const [pendingRubberExportSource, setPendingRubberExportSource] = useState<{
    exportId: string;
    locationId: string;
  } | null>(null);
  const [ocrUploadItems, setOcrUploadItems] = useState<RubberBillOcrQueueItem[]>([]);
  const online = useOnlineStatus();
  const rubberBillOcrQueue = useRubberBillOcrQueue({
    items: ocrUploadItems,
    setItems: setOcrUploadItems,
    online,
  });
  const [isLoaded, setIsLoaded] = useState(false);
  const [bootstrapFailed, setBootstrapFailed] = useState(false);
  const [bootstrapAttempt, setBootstrapAttempt] = useState(0);
  const cacheGeneration = useRef<string | null>(null);
  useEffect(() => { onReadyChange(isLoaded || bootstrapFailed); }, [isLoaded, bootstrapFailed, onReadyChange]);
  const [confirmationMinutes, setConfirmationMinutes] = useState(
    BRANCH_CONFIRMATION_DEFAULT_MINUTES,
  );
  const [rubberWeightAlertConfig, setRubberWeightAlertConfig] = useState(
    DEFAULT_RUBBER_WEIGHT_ALERT_CONFIG,
  );
  const serviceUnavailable = useServiceUnavailable();

  useEffect(() => {
    const controller = new AbortController();

    async function loadDatabaseData() {
      if (!authProfileId) {
        setIsLoaded(true);
        return;
      }
      const generation = readBootstrapCacheGeneration(authProfileId);
      cacheGeneration.current = generation;

      if (!isDeviceOnline()) {
        const cached = readBootstrapCache(authProfileId, authAccess);
        if (cached) {
          setLocations(cached.locations);
          setProfile(cached.profile);
          setSelectedLocationId(resolveSelectedLocationId(
            cached.locations,
            cached.profile.locationIds,
            cached.selectedLocationId,
            cached.profile.primaryLocationId ?? null,
          ));
          setConfirmationMinutes(cached.confirmationMinutes);
          setRubberWeightAlertConfig(cached.rubberWeightAlertConfig);
        }
        setIsLoaded(Boolean(cached));
        setBootstrapFailed(!cached);
        return;
      }

      try {
        const data = await fetchBootstrap({ ownerId: authProfileId, access: authAccess, signal: controller.signal, refreshProfile: auth.refreshProfile });
        if (controller.signal.aborted) return;

        const cached = readBootstrapCache(authProfileId, authAccess);
        const nextConfirmationMinutes = resolveBranchConfirmationMinutes(
          data.confirmationMinutes,
          cached?.confirmationMinutes,
        );
        const nextRubberWeightAlertConfig = resolveRubberWeightAlertConfig(
          data.rubberWeightAlertConfig,
          cached?.rubberWeightAlertConfig,
        );

        const locId = resolveSelectedLocationId(
          data.locations,
          data.profile.locationIds,
          readLastLocationPreference(authProfileId),
          data.profile.primaryLocationId ?? null,
        );
        setLocations(data.locations);
        setProfile(data.profile);
        setConfirmationMinutes(nextConfirmationMinutes);
        setRubberWeightAlertConfig(nextRubberWeightAlertConfig);
        setSelectedLocationId((currentLocationId) =>
          currentLocationId !== locId && !isDeviceOnline()
            ? currentLocationId
            : locId
        );

        if (isDeviceOnline()) {
          writeBootstrapCache(authProfileId, {
            locations: data.locations,
            profile: data.profile,
            selectedLocationId: locId,
            confirmationMinutes: nextConfirmationMinutes,
            rubberWeightAlertConfig: nextRubberWeightAlertConfig,
          }, generation);
        }
        setIsLoaded(true);
      } catch (error) {
        if (controller.signal.aborted) return;
        console.error("LanFlow database load failed", error);
        const cached = error === bootstrapAccessChanged ? null : readBootstrapCache(authProfileId, authAccess);
        if (cached) {
          setLocations(cached.locations);
          setProfile(cached.profile);
          setConfirmationMinutes(cached.confirmationMinutes);
          setRubberWeightAlertConfig(cached.rubberWeightAlertConfig);
          const cachedLocationId = resolveSelectedLocationId(
            cached.locations,
            cached.profile.locationIds,
            readLastLocationPreference(authProfileId) ?? cached.selectedLocationId,
            cached.profile.primaryLocationId ?? null,
          );
          setSelectedLocationId((currentLocationId) =>
            currentLocationId !== cachedLocationId && !isDeviceOnline()
              ? currentLocationId
              : cachedLocationId
          );
        }
        setIsLoaded(Boolean(cached));
        setBootstrapFailed(!cached);
      }
    }

    void loadDatabaseData();

    return () => controller.abort();
  }, [authProfileId, authAccess, auth.refreshProfile, bootstrapAttempt]);

  const canAccessMoneyTransfer = canUseMoneyTransfer(profile);
  const canAccessReports = canUseReports(profile);
  const browserApprovals = useBrowserApprovals(activeTab !== "admin");
  const { counts: actionableBadgeCounts, error: badgeError, refresh: refreshBadges } = useActionableBadges(authProfileId ?? "", isLoaded, activeTab !== "time-tracking");

  useEffect(() => {
    if (activeTab === "money-transfer" && !canAccessMoneyTransfer) {
      setPurchaseSource(null);
      setActiveTab("dashboard");
    }
  }, [activeTab, canAccessMoneyTransfer]);
  useEffect(() => {
    if (((activeTab === "reports" || activeTab === "rubber-export" || activeTab === "cassava-export" || activeTab === "cash-count") && !canAccessReports) || (activeTab === "branch-bonus" && !canManageSystemFeatures(profile))) {
      setPurchaseSource(null);
      setActiveTab("dashboard");
    }
  }, [activeTab, canAccessReports, profile]);
  useEffect(() => {
    if (!isTabBlockedOffline(activeTab, online)) return;
    const message = getOfflineTabBlockMessage(activeTab);
    if (message) toast.error(message);
    setPurchaseSource(null);
    setActiveTab(OFFLINE_FALLBACK_TAB);
  }, [activeTab, online]);

  // Persist selected location on change
  useEffect(() => {
    if (online && authProfileId && isLoaded && locations.length > 0) {
      writeLastLocationPreference(authProfileId, selectedLocationId);
      writeBootstrapCache(authProfileId, {
        locations,
        profile,
        selectedLocationId,
        confirmationMinutes,
        rubberWeightAlertConfig,
      }, cacheGeneration.current);
    }
  }, [selectedLocationId, locations, profile, authProfileId, isLoaded, online, confirmationMinutes, rubberWeightAlertConfig]);

  const businessCacheStatus = useLanFlowOfflineSyncCoordinator({
    locationId: selectedLocationId,
    ownerUserId: queueOwnerUserId,
    authPaused: auth.mode === "reconnecting",
  });

  const selectedLocation = locations.find((location) => location.id === selectedLocationId) ?? locations[0];
  const managedLocations = useMemo(
    () => locations.filter((location) => location.active && profile.locationIds.includes(location.id)),
    [locations, profile.locationIds],
  );
  const { requestBranchCreate, branchCreateDialog } = useBranchCreateGuard({
    userId: profile.id,
    primaryLocationId: profile.primaryLocationId ?? null,
    activeLocationId: selectedLocation?.id ?? "",
    managedLocations,
    isLoaded,
    online,
    confirmationMinutes,
  });
  const updateRubberWeightAlertConfig = useCallback((nextConfig: RubberWeightAlertConfig) => {
    setRubberWeightAlertConfig((current) => (
      current.thresholdKg === nextConfig.thresholdKg
        && current.intervalMinutes === nextConfig.intervalMinutes
        ? current
        : nextConfig
    ));
  }, []);
  const rubberWeightAlert = useRubberWeightAlert({
    userId: profile.id, scopeKey: JSON.stringify([profile.role, profile.locationIds, profile.canAccessSystemManager]),
    enabled: isLoaded
      && online
      && (profile.role === "admin" || profile.role === "super_admin"),
    config: rubberWeightAlertConfig,
    onConfigChange: updateRubberWeightAlertConfig,
  });
  const cashLocks = useCashCountLocks(isLoaded && profile.role !== "user", JSON.stringify([profile.id, profile.role, profile.locationIds, profile.canAccessSystemManager, selectedLocationId]), online, selectedLocationId, (activeTab === "rubber" || activeTab === "cassava" || activeTab === "dried-cassava") && profile.locationIds.includes(selectedLocationId));
  const [lockAlertOpen, setLockAlertOpen] = useState(false);
  const selectedLock = cashLocks.states.find((s) => s.locationId === selectedLocationId);

  useEffect(() => {
    if (ocrUploadItems.length === 0) return;
    const warnBeforeUnload = (event: BeforeUnloadEvent) => {
      event.preventDefault();
      event.returnValue = "มีรายการอ่านใบชั่งที่ยังไม่ได้เพิ่มเป็นบิลยาง";
      return event.returnValue;
    };
    window.addEventListener("beforeunload", warnBeforeUnload);
    return () => window.removeEventListener("beforeunload", warnBeforeUnload);
  }, [ocrUploadItems.length]);
  const visibleActionableBadgeCounts = useMemo(
    () => online ? Object.fromEntries(Object.entries(actionableBadgeCounts).map(([id, counts]) =>
      [id, visiblePurchaseBadges(counts, locations.find(l => l.id === id), canManageSystemFeatures(profile))])) : {},
    [actionableBadgeCounts, online, locations, profile],
  );
  const selectedModuleBadgeCounts = { ...(visibleActionableBadgeCounts[selectedLocationId] ?? {}), admin: browserApprovals.total };
  const locationBadgeTotals = useMemo(() => {
    const totals: Record<string, number> = {};
    for (const location of locations) {
      totals[location.id] = Object.values(visibleActionableBadgeCounts[location.id] ?? {})
        .reduce((sum, count) => sum + (count ?? 0), 0) + (browserApprovals.byLocation[location.id] ?? 0);
    }
    return totals;
  }, [locations, visibleActionableBadgeCounts, browserApprovals.byLocation]);

  if (bootstrapFailed) {
    return (
      <main className="grid min-h-dvh place-content-center gap-4 bg-sand p-4 text-center">
        <div role="alert">
          <h1 className="text-xl font-bold text-ink">โหลดข้อมูลเริ่มต้นไม่สำเร็จ</h1>
          <p className="mt-2 text-ink/70">{online ? "กรุณาลองโหลดข้อมูลอีกครั้ง" : "กรุณาเชื่อมต่ออินเทอร์เน็ตเพื่อลองใหม่"}</p>
        </div>
        <button type="button" className="focus-ring rounded-md bg-commit px-4 font-semibold text-white disabled:opacity-50" disabled={!online} onClick={() => {
          setBootstrapFailed(false);
          setBootstrapAttempt(attempt => attempt + 1);
        }}>ลองใหม่</button>
        <AccountActions online={online} onLogout={auth.logout} />
      </main>
    );
  }
  if (!isLoaded || !profile) return null;

  if (profile.locationIds.length === 0 && canManageTimePayroll(profile)) {
    return (
      <main className="min-h-screen bg-sand">
        <section className="border-b border-mint bg-white shadow-sm">
          <div className="mx-auto flex w-full max-w-7xl items-center justify-between gap-4 px-4 py-4">
            <div>
              <h1 className="text-balance text-xl font-bold text-ink">เวลาและเงินเดือน</h1>
              <p className="text-pretty text-sm text-ink/60">
                {canManageSystemFeatures(profile)
                  ? "ไม่มีสาขาหลัก · ใช้เครื่องมือเวลาและเงินเดือนตามสิทธิ์ส่วนกลาง"
                  : "ไม่มีสาขาหลัก · ใช้บริการตนเองเท่านั้น"}
              </p>
            </div>
            <AccountActions online={online} onLogout={auth.logout} />
          </div>
        </section>
        <section className="mx-auto w-full max-w-7xl px-3 py-5 sm:px-4 sm:py-6">
          <TimeTrackingModule profile={profile} online={online} locations={[]} />
        </section>
      </main>
    );
  }

  if (locations.length === 0 || !selectedLocationId) {
    return (
      <div className="flex min-h-screen flex-col items-center justify-center bg-sand p-4 text-center">
        <div className="mb-4 grid h-16 w-16 place-items-center rounded-full bg-white shadow-sm">
          <ShieldCheck size={32} className="text-leaf" />
        </div>
        <h1 className="text-xl font-bold text-ink">ไม่มีสิทธิ์เข้าถึงสาขา</h1>
        <p className="mt-2 text-sm text-ink/70">
          บัญชีของคุณยังไม่ได้รับการกำหนดสาขา<br />
          กรุณาติดต่อผู้ดูแลระบบเพื่อกำหนดสาขาให้คุณ
        </p>
        <AccountActions
          online={online}
          onLogout={auth.logout}
          className="mt-6"
        />
      </div>
    );
  }

  async function addLocation(request: {
    name: string;
    code: string;
    requestId: string;
  }) {
    try {
      const response = await authFetch("/api/lanflow/admin/locations", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(request),
      });
      await assertApiResponse(response);
      const data = await response.json() as { location: Location };
      const newLoc = data.location;
      setLocations((current) =>
        current.some((location) => location.id === newLoc.id)
          ? current
          : [...current, newLoc]
      );
      setProfile((current) => ({
        ...current,
        locationIds: current.locationIds.includes(newLoc.id)
          ? current.locationIds
          : [...current.locationIds, newLoc.id],
      }));
      changeSelectedLocation(newLoc.id);
      return true;
    } catch (error) {
      console.error("Add location error:", error);
      return false;
    }
  }

  function canOpenSourceLocation(locationId: string) {
    return canAccessSourceLocation(profile, locationId);
  }

  function changeSelectedLocation(locationId: string, onSelected?: () => void) {
    if (locationId !== selectedLocationId && !isDeviceOnline()) return;
    withBonusLeaveGuard(() => { setPurchaseSource(null); setSelectedLocationId(locationId); if (!showsPurchaseTab(activeTab, locations.find(l => l.id === locationId))) setActiveTab("dashboard"); onSelected?.(); });
  }

  function openMoneyTransferSource(transferId: string, locationId: string) {
    if (!online) {
      toast.error("โมดูลโอนเงินใช้ได้เมื่อออนไลน์เท่านั้น");
      return;
    }
    if (!canAccessMoneyTransfer) return;
    if (!canOpenSourceLocation(locationId)) return;
    changeSelectedLocation(locationId, () => {
      setPendingMoneyTransferSource({ transferId, locationId }); setActiveTab("money-transfer");
    });
  }

  function openRubberBillSource(locationId: string, billDate?: string, product: PurchaseProduct = "rubber") {
    if (!canOpenSourceLocation(locationId)) return;
    changeSelectedLocation(locationId, () => {
      setPendingRubberBillSource({ locationId, billDate });
      setPurchaseSource({ locationId, tab: purchaseProductPath(product) as Tab });
      setActiveTab(purchaseProductPath(product) as Tab);
    });
  }

  function openRubberExportSource(exportId: string, locationId: string, product: PurchaseProduct = "rubber") {
    if (!online) {
      toast.error("ส่งออกยางใช้ได้เมื่อออนไลน์เท่านั้น");
      return;
    }
    if (!canAccessReports || !canOpenSourceLocation(locationId)) return;
    changeSelectedLocation(locationId, () => {
      setPendingRubberExportSource({ exportId, locationId });
      setPurchaseSource({ locationId, tab: `${purchaseProductPath(product)}-export` as Tab });
      setActiveTab(`${purchaseProductPath(product)}-export` as Tab);
    });
  }

  return (
    <PurchaseUiContext.Provider value={locations}><main className="min-h-screen bg-sand">
      <section className="border-b border-mint bg-white shadow-sm">
        <AppHeader alertCheck={profile.role === "admin" || profile.role === "super_admin" ? rubberWeightAlert : undefined}
          profile={profile}
          locations={locations}
          selectedLocationId={selectedLocationId}
          locationBadgeTotals={locationBadgeTotals} locationBadgeCounts={badgeError ? undefined : visibleActionableBadgeCounts}
          onLocationChange={changeSelectedLocation}
          onLogout={() => withBonusLeaveGuard(() => void auth.logout())}
          online={online} authPaused={auth.mode === "reconnecting"} browserApprovalCounts={browserApprovals.byLocation} businessCacheStatus={businessCacheStatus}
          serviceUnavailable={serviceUnavailable}
        />
        <NavigationTabs
          activeTab={activeTab}
          onTabChange={tab => withBonusLeaveGuard(() => { setPurchaseSource(null); setActiveTab(tab); })}
          profile={profile}
          moduleBadgeCounts={selectedModuleBadgeCounts}
          location={selectedLocation}
          online={online}
        />
      </section>

      {badgeError && <div role="status" className="mx-auto max-w-7xl px-4 pt-3 text-sm text-clay"><p className="text-pretty">โหลดจำนวนงานล่าสุดไม่ได้ <button type="button" onClick={() => void refreshBadges()} className="focus-ring underline">ลองโหลดใหม่</button></p></div>}
      <section className={`landscape-compact-content mx-auto w-full px-3 py-5 sm:px-4 sm:py-6 ${["rubber", "rubber-export", "cassava", "cassava-export", "dried-cassava", "dried-cassava-export"].includes(activeTab) ? "max-w-[1800px]" : "max-w-7xl"}`}>
        {selectedLock && <CashCountLockNotice state={selectedLock} offset={cashLocks.offset} working={cashLocks.working === selectedLock.locationId} onUnlock={() => void cashLocks.unlock(selectedLock.locationId)} onOpen={() => { setLockAlertOpen(true); void rubberWeightAlert.checkNow(); }} />}
        {cashLocks.error && <div role="alert" className="my-2 space-y-2 text-sm text-clay"><p className="text-pretty">{cashLocks.error}</p><button type="button" onClick={() => void cashLocks.refresh()} className="focus-ring min-h-11 rounded-md bg-river px-3 font-semibold text-white">ลองโหลดสถานะล็อกใหม่</button></div>}
        {activeTab === "dashboard" && (
          <Dashboard
            selectedLocation={selectedLocation}
            online={online}
            canConfigureDashboard={canManageSystemFeatures(profile)}
            canRequestDashboardRefresh={
              canManageSystemFeatures(profile) || profile.role === "admin"
            }
          />
        )}
        {(activeTab === "rubber" || activeTab === "cassava" || activeTab === "dried-cassava") && canMountPurchaseTab(activeTab, selectedLocation, purchaseSource) && (
          <PurchaseProductProvider key={activeTab} product={readPurchaseProduct(activeTab === "dried-cassava" ? "dried_cassava" : activeTab)}>
          <RubberBillsModule
            selectedLocation={selectedLocation}
            profile={profile}
            initialSearch={
              pendingRubberBillSource?.locationId === selectedLocationId
                ? pendingRubberBillSource.billDate ?? null
                : null
            }
            onInitialSearchHandled={() => setPendingRubberBillSource(null)}
            ocrQueue={rubberBillOcrQueue}
            requestBranchCreate={requestBranchCreate}
            onOpenExport={(id, locationId, product) => openRubberExportSource(id, locationId, product)}
          />
          </PurchaseProductProvider>
        )}
        {(activeTab === "rubber-export" || activeTab === "cassava-export" || activeTab === "dried-cassava-export") && canAccessReports && canMountPurchaseTab(activeTab, selectedLocation, purchaseSource) && (
          <PurchaseProductProvider key={activeTab} product={activeTab === "dried-cassava-export" ? "dried_cassava" : activeTab === "cassava-export" ? "cassava" : "rubber"}>
          <RubberExportsModule
            selectedLocation={selectedLocation}
            online={online}
            initialExportId={
              pendingRubberExportSource?.locationId === selectedLocationId
                ? pendingRubberExportSource.exportId
                : null
            }
            onInitialExportHandled={() => setPendingRubberExportSource(null)}
            onOpenReports={() => { setPurchaseSource(null); setActiveTab("reports"); }} onOpenBranchBonus={canManageSystemFeatures(profile) ? () => { setPurchaseSource(null); setActiveTab("branch-bonus"); } : undefined}
            requestBranchCreate={requestBranchCreate}
          />
          </PurchaseProductProvider>
        )}
        {activeTab === "customers" && (
          <CustomersModule key={`${profile.id}:${selectedLocationId}:${profile.canManageMasterData}:${profile.canAccessSystemManager}`} profile={profile} locations={locations} locationId={selectedLocationId} online={online} />
        )}
        {activeTab === "transport" && (
          <TransportModule key={`${profile.id}:${selectedLocationId}:${profile.canManageMasterData}:${profile.canAccessSystemManager}`} profile={profile} locationId={selectedLocationId} online={online} />
        )}
        {activeTab === "money-transfer" && canAccessMoneyTransfer && (
          <MoneyTransferModule
            locationId={selectedLocationId}
            locations={locations}
            online={online}
            profile={profile}
            onOpenRubberExport={canAccessReports ? openRubberExportSource : undefined}
            initialEditTransferId={
              pendingMoneyTransferSource?.locationId === selectedLocationId
                ? pendingMoneyTransferSource.transferId
                : null
            }
            onInitialEditTransferHandled={() => setPendingMoneyTransferSource(null)}
          />
        )}
        {activeTab === "cash" && (
          <IncomeExpenseModule
            selectedLocation={selectedLocation}
            profile={profile}
            requestBranchCreate={requestBranchCreate}
            onOpenMoneyTransferSource={canAccessMoneyTransfer ? openMoneyTransferSource : undefined}
            onOpenRubberBillSource={openRubberBillSource}
            onOpenRubberExportSource={openRubberExportSource}
            onOpenTimeTrackingSource={() => { setPurchaseSource(null); setActiveTab("time-tracking"); }}
          />
        )}
        {activeTab === "cash-count" && canAccessReports && (
          <CashCountModule
            selectedLocation={selectedLocation}
            profile={profile}
            online={online}
          />
        )}
        {activeTab === "branch-bonus" && canManageSystemFeatures(profile) && <BranchBonusModule key={profile.id} profile={profile} online={online} onOpenSource={openRubberExportSource} />}
        {activeTab === "acid-stock" && (
          <AcidStockModule
            selectedLocation={selectedLocation}
            profile={profile}
            locations={locations}
            online={online}
          />
        )}
        {activeTab === "time-tracking" && (
          <TimeTrackingModule profile={profile} online={online} locations={locations} selectedLocationId={selectedLocationId} />
        )}
        {activeTab === "reports" && canAccessReports && (
          <ReportsModule
            selectedLocation={selectedLocation}
            profile={profile}
            online={online}

          />
        )}
        {activeTab === "admin" && (
          <AdminModule
            locations={managedLocations}
            profile={profile} onSelfNameSaved={name => { setProfile(current => ({ ...current, name })); void auth.refreshProfile(); }}
            confirmationMinutes={confirmationMinutes}
            rubberWeightAlertConfig={rubberWeightAlertConfig}
            onRubberWeightAlertSaved={updateRubberWeightAlertConfig}
            onAddLocation={addLocation}
          />
        )}
      </section>
      {cashLocks.blocked && <CashCountLockScreen state={selectedLock} locations={locations} locationId={selectedLocationId} online={online} error={cashLocks.error} working={!!cashLocks.working} remaining={cashLocks.remaining} onChange={changeSelectedLocation} onCheck={cashLocks.refresh} onUnlock={() => cashLocks.unlock(selectedLocationId)} onLogout={auth.logout} />}{branchCreateDialog}
      <RubberWeightAlertDialog
        alert={cashLocks.blocked ? null : visibleThresholdAlert(rubberWeightAlert.alert, locations.filter(l => canAccessSourceLocation(profile, l.id)), {
          manual: rubberWeightAlert.manual, canInspect: canManageSystemFeatures(profile),
        }) ?? (lockAlertOpen ? { config: rubberWeightAlertConfig, configuredCount: 0, checkedCount: 0, candidates: [], unavailable: [] } : null)}
        locks={cashLocks.states} offset={cashLocks.offset} working={cashLocks.working} lockError={cashLocks.error} onUnlock={(id) => void cashLocks.unlock(id)} forceCount={lockAlertOpen}
        onAcknowledge={() => { setLockAlertOpen(false); rubberWeightAlert.acknowledge(); }}
      />
    </main></PurchaseUiContext.Provider>
  );
}
