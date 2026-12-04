import { purchaseProductLabel } from "@/lib/purchase-product";
import type { Location } from "@/types";
import type { DashboardBranchSummary } from "@/types/dashboard";
import { canInspectPurchaseProduct, showsPurchaseProduct } from "@/lib/lanflow/purchase-ui";
import { formatNumber } from "@/lib/format";
import { cn } from "@/lib/cn";

export function BranchPurchaseSummary({ location, snapshot, inspect, stale = false, expanded = false }: {
  location: Location; snapshot: DashboardBranchSummary; inspect: boolean; stale?: boolean; expanded?: boolean;
}) {
  const summary = snapshot.summary;
  if (!summary) return null;
  const products = (["rubber", "cassava", "dried_cassava"] as const).filter(product => canInspectPurchaseProduct(location, product, inspect));
  if (products.length === 0) return null;
  const fresh = !stale && snapshot.snapshotStatus === "ready" && !snapshot.isOverdue;
  return <span className={cn("mt-1", expanded ? "grid gap-1.5 sm:grid-cols-2" : "flex gap-1.5 overflow-x-auto whitespace-nowrap")}>
    {products.map(product => {
      const data = summary.products?.[product] ?? (summary.products === undefined && product === "rubber"
        ? { purchaseToday: summary.purchaseToday, remainingWeight: summary.rubberInventoryWeight } : null);
      const threshold = snapshot.weightThresholdKg;
      const status = !data ? "รอข้อมูล" : !fresh ? "ข้อมูลไม่สด" : threshold === undefined ? "รอข้อมูลเกณฑ์"
        : threshold === null ? "ยังไม่ตั้งเกณฑ์" : data.remainingWeight > threshold ? "เกินเกณฑ์" : "ไม่เกินเกณฑ์";
      return <span key={product} className={cn("min-w-0 rounded-md border border-black/10 bg-white/70 px-2 py-1",
        expanded ? "block" : "flex shrink-0 items-center gap-1.5")} aria-label={`สรุป${purchaseProductLabel(product)}`}>
        <span className="flex items-center gap-1 whitespace-nowrap font-semibold">
          <span>{purchaseProductLabel(product)}</span>
          {!showsPurchaseProduct(location, product) && <span className="rounded bg-ink/5 px-1 text-xs font-normal">ซ่อนในสาขา</span>}
        </span>
        <span className={cn("whitespace-nowrap font-semibold tabular-nums", expanded && "mt-0.5 block",
          status === "เกินเกณฑ์" ? "text-clay" : !fresh || !data ? "text-ink/55" : "text-ink/70")}
          title={`${status}${threshold == null ? "" : ` · เกณฑ์มากกว่า ${formatNumber(threshold)} กก.`}`}>
          คงเหลือ {data ? `${formatNumber(data.remainingWeight)} กก.` : "—"}
        </span>
        {expanded && <>
          {data ? <span className="mt-0.5 block text-pretty tabular-nums">
            วันนี้ {formatNumber(data.purchaseToday.billCount)} บิล · {formatNumber(data.purchaseToday.netWeight)} กก. · เฉลี่ย {data.purchaseToday.averagePrice == null ? "—" : `฿${formatNumber(data.purchaseToday.averagePrice)}/กก.`}
          </span> : <span className="mt-0.5 block text-pretty text-ink/55">รอผลคำนวณล่าสุด</span>}
          <span className={cn("mt-0.5 block text-pretty text-xs", status === "เกินเกณฑ์" ? "font-semibold text-clay" : "text-ink/55")}>{status}</span>
        </>}
      </span>;
    })}
  </span>;
}
