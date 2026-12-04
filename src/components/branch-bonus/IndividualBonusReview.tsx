import { purchaseProductLabel } from "@/lib/purchase-product";
import type { PurchaseProduct } from "@/lib/purchase-product";
import type { IndividualBonusPreview } from "@/types/individual-bonus";
import { bonusNumber, secondaryButton } from "./bonus-display";

export function IndividualBonusReview({ result, openSource }: { result: IndividualBonusPreview; openSource?: (id: string, locationId: string, product?: PurchaseProduct) => void }) {
  return <div className="space-y-4">
    <div className="rounded-xl bg-mint/50 p-4"><h3 className="text-balance text-lg font-semibold">{result.profileName}</h3><p className="text-pretty text-2xl font-bold tabular-nums">ยอดโบนัสรวม {bonusNumber(result.amount)} บาท</p><p className="mt-1 text-pretty text-sm text-ink/65">ข้อมูล ณ {new Date(result.asOf).toLocaleString("th-TH", { timeZone: "Asia/Bangkok" })} · บันทึกผลเท่านั้น ยังไม่จ่ายเงินจริง</p><p className="mt-2 text-pretty text-sm text-ink/65">ผลที่ยืนยันแล้วคงยอดเดิม หากมีบิลซิงก์เพิ่มหรือต้องแก้ ให้ลบผลทั้งรายการแล้วคำนวณใหม่</p></div>
    {result.issues.map(issue => <p key={issue} role="alert" className="text-pretty rounded-lg bg-sand p-3 text-sm text-clay">{issue}</p>)}
    {result.branches.map(b => <section key={b.locationId} className="space-y-3 rounded-xl border border-black/10 bg-white p-4">
      <h3 className="text-balance text-lg font-semibold">{b.locationName} · <span className="tabular-nums">{bonusNumber(b.amount)}</span> บาท</h3>
      <p className="text-pretty text-sm tabular-nums">{b.days.map(d => d.date).join(" · ")}</p>
      {(b.products ?? [{ ...b, productType: "rubber" as const }]).map(product => <div key={product.productType} className="space-y-2">
      <h4 className="text-balance font-semibold">{purchaseProductLabel(product.productType)}</h4>
      <dl className="grid gap-3 text-sm sm:grid-cols-2">
        <div><dt className="text-ink/60">น้ำหนักที่คิดโบนัส</dt><dd className="tabular-nums">{bonusNumber(product.weight)} กก. × {bonusNumber(product.settings.rate)} บาท</dd></div>
        <div><dt className="text-ink/60">น้ำหนักรอผลส่งออก</dt><dd className="tabular-nums">{bonusNumber(product.pendingWeight)} กก.</dd></div>
        <div><dt className="text-ink/60">น้ำหนักลดลง · เป้า · ค่าปรับก่อนถ่วง</dt><dd className="tabular-nums">{bonusNumber(product.lossActual)}% · {bonusNumber(product.settings.lossTarget)}% · {bonusNumber(product.lossAdjustment)}%</dd></div>
        <div><dt className="text-ink/60">อายุสินค้า · เป้า · ค่าปรับก่อนถ่วง</dt><dd className="tabular-nums">{bonusNumber(product.ageActual)} วัน · {bonusNumber(product.settings.ageTarget)} วัน · {bonusNumber(product.ageAdjustment)}%</dd></div>
        <div><dt className="text-ink/60">โบนัสสินค้าหลังปรับ {bonusNumber(product.adjustment)}%</dt><dd className="font-semibold tabular-nums">{bonusNumber(product.rubberAmount)} บาท</dd></div>
      </dl></div>)}
      <dl><div><dt className="text-ink/60">นับเงิน {b.countDays} วัน × {bonusNumber(b.settings.countRate)} บาท</dt><dd className="font-semibold tabular-nums">{bonusNumber(b.countAmount)} บาท</dd></div></dl>
      {b.weight === 0 && !b.gaps.length && !b.purchases.some(p => !p.ready) && <p className="text-pretty text-sm text-ink/65">ไม่มีน้ำหนักรับซื้อในวันที่เลือก คิดเฉพาะเงินนับเงินเมื่อข้อมูลครบ</p>}
      <details><summary className="focus-ring min-h-11 py-2 font-semibold">บิลรับซื้อและผลส่งออก ({b.purchases.length})</summary><div className="space-y-2 pt-2">{b.purchases.map(p => <article key={p.id} className="rounded-lg border border-black/10 p-3 text-sm">
        <p className="text-pretty">{purchaseProductLabel(p.productType)} · {p.billNo} · {p.date} · <span className="tabular-nums">{bonusNumber(p.weight)}</span> กก. · {p.ready ? "พร้อม" : "รอผลส่งออก"}</p>
        <p className="text-pretty tabular-nums">น้ำหนักลดลง {bonusNumber(p.loss)}% · อายุรายบิล {bonusNumber(p.ageHours === null ? null : p.ageHours / 24)} วัน{p.ageEstimated && " (อายุประมาณ)"}</p>
        {p.exportId && p.exportLocationId && openSource && <button type="button" className={secondaryButton} onClick={() => openSource(p.exportId!, p.exportLocationId!, p.productType)}>เปิด {p.exportNo}</button>}
      </article>)}</div></details>
      <details><summary className="focus-ring min-h-11 py-2 font-semibold">ใบนับเงินที่เข้าเกณฑ์ ({b.counts.length})</summary>{b.counts.map(c => <p key={c.id} className="text-pretty text-sm tabular-nums">{c.date} · {c.countNo}</p>)}</details>
    </section>)}
  </div>;
}
