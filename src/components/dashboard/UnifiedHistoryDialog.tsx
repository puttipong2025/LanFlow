"use client";
import dynamic from "next/dynamic";
import { useState } from "react";
import OperatorMoneyHistoryDialog from "./OperatorMoneyHistoryDialog";
import { cn } from "@/lib/cn";
const ApproverDialog = dynamic(() => import("./RubberApproverHistoryDialog"), { ssr: false });
export default function UnifiedHistoryDialog({ canViewApprovals, ...props }: {
  canViewApprovals: boolean; ownerScope: string; online: boolean; onClose: () => void; returnFocusElement: HTMLElement | null;
}) {
  const [tab, setTab] = useState<"creator" | "approver">("creator");
  const navigation = <div className="mb-5 flex gap-2 overflow-x-auto border-b border-black/10" aria-label="ประเภทประวัติ">
    {(["creator", ...(canViewApprovals ? ["approver" as const] : [])] as const).map(value => <button key={value} type="button" aria-pressed={value === tab}
      onClick={() => setTab(value)} className={cn("focus-ring min-h-11 shrink-0 border-b-2 px-3 py-2 text-sm font-semibold", value === tab ? "border-leaf text-leaf" : "border-transparent text-ink/60")}>
      {value === "creator" ? "ผู้สร้างรายการ" : "ผู้อนุมัติบิลยาง"}
    </button>)}
  </div>;
  return tab === "approver" && canViewApprovals
    ? <ApproverDialog {...props} navigation={navigation} />
    : <OperatorMoneyHistoryDialog {...props} navigation={navigation} />;
}
