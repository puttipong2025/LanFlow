import { WifiOff } from "lucide-react";
import { type Tab, tabs } from "@/components/lanflow/tabs";
import type { Profile } from "@/types";
import type { Location } from "@/types";
import { showsPurchaseTab } from "@/lib/lanflow/purchase-ui";
import type { ModuleBadgeCounts } from "@/hooks/useActionableBadges";
import { canManageSystemFeatures, canUseMoneyTransfer, canUseReports } from "@/lib/permissions";
import { getOfflineTabBlockMessage } from "@/lib/offline-module-policy";

export function canViewNavigationTab(tab: Tab, profile: Profile) {
  if (tab === "admin") return canManageSystemFeatures(profile) || ["super_admin", "admin"].includes(profile.role);
  if (tab === "money-transfer") return canUseMoneyTransfer(profile);
  if (tab === "branch-bonus") return canManageSystemFeatures(profile);
  if (tab === "reports" || tab === "rubber-export" || tab === "cassava-export" || tab === "dried-cassava-export" || tab === "cash-count") return canUseReports(profile);
  return true;
}

export function NavigationTabs({
  activeTab,
  onTabChange,
  profile,
  moduleBadgeCounts,
  online, location
}: {
  activeTab: Tab;
  onTabChange: (tab: Tab) => void;
  profile: Profile;
  moduleBadgeCounts: ModuleBadgeCounts;
  online: boolean;
  location?: Location;
}) {
  return (
    <nav className="landscape-compact-navigation mx-auto flex w-full max-w-7xl gap-2 overflow-x-auto px-3 pb-4 sm:flex-wrap sm:overflow-visible sm:px-4">
      {tabs.filter((tab) => canViewNavigationTab(tab.id, profile) && showsPurchaseTab(tab.id, location)).map((tab) => {
        const Icon = tab.icon;
        const active = activeTab === tab.id;
        const badgeCount = online ? (moduleBadgeCounts[tab.id] ?? 0) : 0;
        const offlineBlockMessage = online ? null : getOfflineTabBlockMessage(tab.id);
        const isOfflineBlocked = Boolean(offlineBlockMessage);

        return (
          <button
            key={tab.id}
            type="button"
            onClick={() => onTabChange(tab.id)}
            disabled={isOfflineBlocked}
            title={offlineBlockMessage ?? tab.label}
            aria-label={badgeCount > 0 ? `${tab.label} มีงานที่จัดการได้ ${badgeCount} รายการ` : tab.label}
            aria-pressed={active}
            className={`focus-ring relative flex h-10 shrink-0 items-center gap-2 rounded-lg border px-3 text-sm font-semibold shadow-sm ${
              isOfflineBlocked
                ? "cursor-not-allowed border-black/5 bg-field text-ink/40 shadow-none"
                : active
                  ? "border-leaf bg-leaf text-white"
                  : "border-mint bg-white text-ink/75 hover:border-leaf/30 hover:bg-mint/40 hover:text-ink"
            }`}
          >
            <Icon size={17} />
            {tab.label}
            {isOfflineBlocked && <WifiOff size={13} />}
            {badgeCount > 0 && (
              <span
                aria-hidden="true"
                className="ml-0.5 min-w-5 rounded-full bg-amber px-1.5 py-0.5 text-center text-[10px] font-extrabold leading-none text-white tabular-nums"
                title={`${badgeCount} งานที่จัดการได้`}
              >
                {badgeCount > 99 ? "99+" : badgeCount}
              </span>
            )}
          </button>
        );
      })}
    </nav>
  );
}
