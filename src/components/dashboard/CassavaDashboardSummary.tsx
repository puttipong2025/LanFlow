import { purchaseProductLabel } from "@/lib/purchase-product";
import type { DashboardSummary } from "@/types/dashboard";
import { formatCurrency, formatNumber } from "@/lib/format";

export function CassavaDashboardSummary({ data, hidden = false, product = "cassava" }: { data: DashboardSummary["cassava"]; hidden?: boolean; product?: "cassava" | "dried_cassava" }) {
  if (!data) return <p role="status" className="text-pretty text-sm text-ink/60">รอผลคำนวณ{purchaseProductLabel(product)}ล่าสุด</p>;
  const remaining = data.rubberRemaining;
  const today = data.purchaseToday;
  return <section className="space-y-4 rounded-xl border border-mint/80 bg-white p-5 shadow-panel" aria-label={`ภาพรวม${purchaseProductLabel(product)}`}>
    <div><h2 className="text-balance text-lg font-bold">ภาพรวม{purchaseProductLabel(product)} {hidden && <span className="text-xs font-normal text-ink/55">ซ่อนในสาขา</span>}</h2>
      <p className="text-pretty text-sm text-ink/60">คงเหลือรวมรับจากสาขา หักรายการส่งออกแล้ว · ยอดเงินรวมในรับ–จ่ายของสาขา</p></div>
    <dl className="grid gap-4 text-sm sm:grid-cols-2 xl:grid-cols-4">
      <div><dt className="text-ink/60">น้ำหนักคงเหลือ</dt><dd className="text-xl font-bold tabular-nums">{formatNumber(remaining.netWeight)} กก.</dd><dd className="tabular-nums">วันนี้ {formatNumber(today.netWeight)} กก.</dd></div>
      <div><dt className="text-ink/60">จำนวนบิลคงเหลือ</dt><dd className="text-xl font-bold tabular-nums">{formatNumber(remaining.billCount)} บิล</dd><dd className="tabular-nums">วันนี้ {formatNumber(today.billCount)} บิล</dd></div>
      <div><dt className="text-ink/60">มูลค่าคงเหลือ</dt><dd className="text-xl font-bold tabular-nums">{formatCurrency(remaining.rubberValue)}</dd><dd className="tabular-nums">วันนี้ {formatCurrency(today.rubberValue)}</dd></div>
      <div><dt className="text-ink/60">ราคาเฉลี่ยคงเหลือ</dt><dd className="text-xl font-bold tabular-nums">{remaining.averagePrice == null ? "—" : formatNumber(remaining.averagePrice)} บาท/กก.</dd><dd className="tabular-nums">รอราคา {remaining.unpricedBillCount} · รออนุมัติ {remaining.pendingApprovalCount} บิล</dd></div>
      <div><dt className="text-ink/60">รับซื้อ 7 วัน</dt><dd className="tabular-nums">{formatNumber(data.purchase7Days.netWeight)} กก. · {formatCurrency(data.purchase7Days.paidTotal)}</dd></div>
      <div><dt className="text-ink/60">น้ำหนักลดลง 7 วัน</dt><dd className="tabular-nums">{formatNumber(data.waterLoss7Days.weight)} กก. · {data.waterLoss7Days.percent == null ? "—" : formatNumber(data.waterLoss7Days.percent)}%</dd></div>
      {remaining.branchReceipts && <><div><dt className="text-ink/60">รับจากสาขา</dt><dd className="tabular-nums">{formatNumber(remaining.branchReceipts.crossBranch.netWeight)} กก.</dd></div>
        <div><dt className="text-ink/60">รับคืนภายในสาขา</dt><dd className="tabular-nums">{formatNumber(remaining.branchReceipts.sameBranch.netWeight)} กก.</dd></div></>}
    </dl>
  </section>;
}
