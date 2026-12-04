"use client";
import { PurchaseProductProvider } from "@/lib/purchase-product-context";
import { useState } from "react";
import { cn } from "@/lib/cn";
import { RubberWeightAlertSettings } from "./RubberWeightAlertSettings";
import { CashCountAlertSettings } from "./CashCountAlertSettings";
import type { RubberWeightAlertConfig } from "@/lib/lanflow/rubber-weight-alert";
export function ThresholdAlertSettings(props: {
  initialConfig: RubberWeightAlertConfig; onAccessDenied: () => void;
  onSaved: (config: RubberWeightAlertConfig) => void;
}) {
  const [selectedKind, setKind] = useState<"weight" | "cash" | "count">("weight");
  const kinds = ["weight", "cash", "count"] as const;
  return <div className="space-y-4">
    <div className="flex flex-wrap gap-2" aria-label="ประเภทการตั้งค่าแจ้งเตือน">
      {kinds.map((value) => <button key={value} type="button" aria-pressed={selectedKind === value}
        onClick={() => setKind(value)} className={cn("focus-ring min-h-11 rounded-md border px-4 text-sm font-semibold", selectedKind === value ? "border-river bg-river text-white" : "border-black/15 bg-white text-ink")}>
        {value === "count" ? "นับเงิน" : value === "cash" ? "เงินต่ำกว่าเกณฑ์" : "น้ำหนักยาง/มัน"}
      </button>)}
    </div>
    {selectedKind === "count" ? <CashCountAlertSettings /> : <PurchaseProductProvider key={selectedKind} product="rubber"><RubberWeightAlertSettings {...props} kind={selectedKind} /></PurchaseProductProvider>}
  </div>;
}
