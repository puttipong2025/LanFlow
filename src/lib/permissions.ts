import type { Profile } from "@/types";

type CapabilityProfile = Pick<
  Profile,
  "role" | "canAccessSystemManager" | "canAccessMoneyTransfer" | "canManageTimePayroll" | "canManageRubberExports" | "canApproveRubberBills" | "canManageMasterData"
>;

export function deriveEffectiveCapabilities(profile: CapabilityProfile | null | undefined) {
  const isSuperAdmin = profile?.role === "super_admin";
  const isAdmin = profile?.role === "admin";
  const canManageSystem = isSuperAdmin || (isAdmin && profile?.canAccessSystemManager === true);

  return {
    canManageSystem,
    canUseMoneyTransfer:
      canManageSystem || (isAdmin && profile?.canAccessMoneyTransfer === true),
    canManageTimePayroll:
      canManageSystem || (isAdmin && profile?.canManageTimePayroll === true),
    canManageRubberExports:
      canManageSystem || (isAdmin && profile?.canManageRubberExports === true),
    canManageMasterData:
      canManageSystem || (isAdmin && profile?.canManageMasterData === true),
    canApproveRubberBills:
      canManageSystem || (isAdmin && profile?.canApproveRubberBills === true),
  };
}

export function profileAccessKey(profile: Profile | null | undefined) {
  if (!profile) return null;
  return JSON.stringify([
    profile.id,
    profile.role,
    profile.primaryLocationId ?? null,
    [...new Set(profile.locationIds)].sort(),
    deriveEffectiveCapabilities(profile),
  ]);
}

export function canManageSystemFeatures(profile: Profile | null | undefined) {
  return deriveEffectiveCapabilities(profile).canManageSystem;
}

export function canManageFeatureAccess(profile: Profile | null | undefined) {
  return profile?.role === "super_admin";
}

export function canApproveRubberBills(profile: CapabilityProfile | null | undefined) {
  return deriveEffectiveCapabilities(profile).canApproveRubberBills;
}

export function profileRoleLabel(profile: CapabilityProfile) {
  if (profile.role === "super_admin") return "Super Admin";
  if (profile.role === "admin") return profile.canAccessSystemManager ? "System Manager" : "Admin";
  return "User";
}

export function canUseMoneyTransfer(profile: Profile | null | undefined) {
  return deriveEffectiveCapabilities(profile).canUseMoneyTransfer;
}

export function canManageTimePayroll(profile: Profile | null | undefined) {
  return deriveEffectiveCapabilities(profile).canManageTimePayroll;
}

export function canUseReports(profile: Profile | null | undefined) {
  return canManageSystemFeatures(profile) || profile?.role === "admin";
}

export function canAccessSourceLocation(profile: Profile | null | undefined, locationId: string) {
  return canManageSystemFeatures(profile) || profile?.locationIds.includes(locationId) === true;
}
