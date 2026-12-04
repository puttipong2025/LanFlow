import { usePurchaseCopy } from "@/lib/purchase-product-context";
import type { RubberExportWorkDetails as Details } from "@/types/rubber-export-payment";
const MONEY = new Intl.NumberFormat("th-TH", { style: "currency", currency: "THB" });
const NUMBER = new Intl.NumberFormat("th-TH", { minimumFractionDigits: 2, maximumFractionDigits: 2 });

export function RubberExportWorkDetails({ details }: { details: Details }) {
  const copy = usePurchaseCopy();

  return <div className="space-y-4">
    <div className="grid gap-3 rounded-md bg-field p-3 text-sm sm:grid-cols-2 lg:grid-cols-4">
      <div><span className="text-ink/60">เลขที่ส่งออก / สาขา</span><strong className="block">{details.exportNo} · {details.locationName}</strong></div>
      <div><span className="text-ink/60">ค่าทำงานต่อกิโลกรัม</span><strong className="block tabular-nums">{MONEY.format(details.workRate ?? 0)}</strong></div>
      <div><span className="text-ink/60">ค่าดำเนินการอื่น</span><strong className="block tabular-nums">{MONEY.format(details.otherOperatingCost)}</strong></div>
      <div><span className="text-ink/60">รวมค่าทำงาน</span><strong className="block tabular-nums">{MONEY.format(details.workTotal ?? 0)}</strong></div>
    </div>
    <div className="overflow-x-auto rounded-md border border-black/10">
      <table className="w-full whitespace-nowrap text-sm"><thead className="bg-field text-left text-xs text-ink/60"><tr>
        <th scope="col" className="px-3 py-3">เลขที่บิล</th><th scope="col" className="px-3 py-3">ลูกค้า</th>
        <th scope="col" className="px-3 py-3 text-right">น้ำหนักสุทธิ</th><th scope="col" className="px-3 py-3 text-right">{copy("มูลค่ายาง")}</th>
      </tr></thead><tbody>{details.items.map(item => <tr key={item.id} className="border-t border-black/5">
        <td className="px-3 py-3 font-mono">{item.billNo}</td><td className="px-3 py-3">{item.customerName}</td>
        <td className="px-3 py-3 text-right tabular-nums">{NUMBER.format(item.netWeight)}</td>
        <td className="px-3 py-3 text-right tabular-nums">{MONEY.format(item.rubberValueAmount)}</td>
      </tr>)}</tbody></table>
    </div>
  </div>;
}
