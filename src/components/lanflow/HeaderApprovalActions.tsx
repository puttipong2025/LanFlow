"use client";

import dynamic from "next/dynamic";
import { useState } from "react";

import { useIncomeExpensePendingApprovalCount } from "@/hooks/useIncomeExpenseApprovals";
import { usePurchasePendingApprovalCounts } from "@/hooks/usePurchasePendingApprovalCounts";
import { PurchaseProductProvider } from "@/lib/purchase-product-context";
import { canApproveRubberBills, canManageSystemFeatures } from "@/lib/permissions";
import type { Location, Profile } from "@/types";
import { showsPurchaseProduct, visibleApprovalCount } from "@/lib/lanflow/purchase-ui";

const RubberBillApprovalModal = dynamic(() => import("@/components/rubber-bills/RubberBillApprovalModal")
  .then((module) => module.RubberBillApprovalModal));
const IncomeExpenseApprovalModal = dynamic(() => import("@/components/income-expense/IncomeExpenseApprovalModal")
  .then((module) => module.IncomeExpenseApprovalModal));

export function HeaderApprovalActions({ profile, locations, locationId, online }: {
  profile: Profile;
  locations: Location[];
  locationId: string;
  online: boolean;
}) {
  const [open, setOpen] = useState<"rubber" | "cassava" | "dried_cassava" | "incomeExpense" | null>(null);
  const canManageSettings = canManageSystemFeatures(profile);
  const canApproveRubber = canApproveRubberBills(profile);
  const productCounts = usePurchasePendingApprovalCounts(profile.id, locations, online && canApproveRubber);
  const incomeExpenseCount = useIncomeExpensePendingApprovalCount(online && canManageSettings);
  const visibleCount = (product: "rubber" | "cassava" | "dried_cassava") => {
    const data = visibleApprovalCount(productCounts.data, locations, product, canManageSettings);
    return { data, isError: productCounts.isError || Boolean(productCounts.data && data === undefined) };
  };
  const actions = [
    { id: "incomeExpense", label: "ตั้งค่าและอนุมัติรับ-จ่าย", shortLabel: "รับ-จ่าย", emoji: "💰", count: incomeExpenseCount },
    { id: "rubber", label: canManageSettings ? "ตั้งค่าและอนุมัติบิลยาง" : "อนุมัติบิลยาง", shortLabel: "ยาง", emoji: "🌳", count: visibleCount("rubber") },
    { id: "cassava", label: canManageSettings ? "ตั้งค่าและอนุมัติบิลหัวมัน" : "อนุมัติบิลหัวมัน", shortLabel: "หัวมัน", emoji: "🍠", count: visibleCount("cassava") },
    { id: "dried_cassava", label: canManageSettings ? "ตั้งค่าและอนุมัติบิลมันแห้ง" : "อนุมัติบิลมันแห้ง", shortLabel: "มันแห้ง", emoji: "☀️", count: visibleCount("dried_cassava") },
  ] as const;

  return (
    <>
      <div className="flex w-fit min-w-0 max-w-full flex-nowrap items-center gap-1 self-start overflow-x-auto p-1" role="group" aria-label="ตั้งค่าและอนุมัติ">
      {actions.filter(({ id }) => id !== "incomeExpense" ? canApproveRubber && (canManageSettings || locations.some(l => showsPurchaseProduct(l, id))) : canManageSettings).map(({ id, label, shortLabel, emoji, count }) => {
        const countUnavailable = online && count.isError;
        const pending = online && !countUnavailable ? count.data ?? 0 : 0;
        const accessibleLabel = pending > 0 ? `${label} รออนุมัติ ${pending} รายการ` : label;
        return (
          <button
            key={id}
            type="button"
            onClick={() => setOpen(id)}
            disabled={!online}
            aria-label={accessibleLabel}
            title={countUnavailable ? "โหลดจำนวนงานรออนุมัติไม่สำเร็จ"
              : online ? accessibleLabel : `${label}ใช้ได้เมื่อออนไลน์เท่านั้น`}
            className="focus-ring inline-flex w-auto shrink-0 items-center justify-center gap-1 whitespace-nowrap rounded-md bg-settings px-2 py-1 text-sm font-semibold text-white hover:bg-settings/90 disabled:cursor-not-allowed disabled:bg-slate-300"
          >
            <span aria-hidden="true">⚙️ {emoji}</span>
            <span>{shortLabel}</span>
            {pending > 0 && (
              <span aria-hidden="true" className="min-w-5 rounded-full bg-amber px-1.5 py-0.5 text-center text-[10px] font-extrabold leading-none text-white">
                {pending > 99 ? "99+" : pending}
              </span>
            )}
          </button>
        );
      })}
      </div>
      {(open === "rubber" || open === "cassava" || open === "dried_cassava") && (
        <PurchaseProductProvider key={open} product={open}>
        <RubberBillApprovalModal
          profile={profile}
          locationId={locationId}
          visibleLocationIds={locations.filter(l => canManageSettings || showsPurchaseProduct(l, open)).map(l => l.id)}
          pendingLocationIds={new Set(locations
            .filter(({ id }) => (productCounts.data?.byLocation?.[id]?.[open] ?? 0) > 0)
            .map(({ id }) => id))}
          onClose={() => setOpen(null)}
        />
        </PurchaseProductProvider>
      )}
      {open === "incomeExpense" && (
        <IncomeExpenseApprovalModal
          canEditSettings={profile.role === "super_admin" && profile.isActive}
          initialLocationId="all"
          onClose={() => setOpen(null)}
        />
      )}
    </>
  );
}
