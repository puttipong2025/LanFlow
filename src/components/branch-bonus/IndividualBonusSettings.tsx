import type { IndividualBonusBranchInput, IndividualBonusContext, IndividualBonusInput } from "@/types/individual-bonus";
import { BonusDecimalField } from "./BonusDecimalField";

export function IndividualBonusSettings({ input, context, change }: {
  input: IndividualBonusInput; context: IndividualBonusContext;
  change: (id: string, field: keyof Omit<IndividualBonusBranchInput, "locationId">, value: number) => void;
}) {
  return <div className="space-y-5">{input.branches.map(branch => {
    const weightsInvalid = !Number.isFinite(branch.lossWeight + branch.ageWeight) || branch.lossWeight < 0 || branch.ageWeight < 0 || branch.lossWeight + branch.ageWeight !== 100;
    const lossInvalid = !Number.isFinite(branch.lossTarget) || branch.lossTarget < 0 || branch.lossTarget > 99999999.99 || (branch.lossWeight > 0 && branch.lossTarget === 0);
    const ageInvalid = !Number.isFinite(branch.ageTarget) || branch.ageTarget < 0 || branch.ageTarget > 99999999.99 || (branch.ageWeight > 0 && branch.ageTarget === 0);
    const rateInvalid = !Number.isFinite(branch.rate) || branch.rate < 0 || branch.rate > 1000;
    const countInvalid = !Number.isFinite(branch.countRate) || branch.countRate < 0 || branch.countRate > 99999999.99;
    const hint = 'individual-settings-' + branch.locationId;
    return <section key={branch.locationId} className="space-y-4 rounded-xl border border-black/10 bg-white p-4">
    <h3 className="text-balance text-lg font-semibold">{context.locations.find(l => l.id === branch.locationId)?.name}</h3>
    <div className="grid gap-3 sm:grid-cols-2">
      <BonusDecimalField label="อัตราโบนัสต่อกิโลกรัม (บาท)" value={branch.rate} ariaInvalid={rateInvalid} ariaDescribedBy={rateInvalid ? `${hint}-rate` : undefined} change={v => change(branch.locationId, "rate", v)} />
      <BonusDecimalField label="เงินนับครบต่อวัน (บาท)" value={branch.countRate} ariaInvalid={countInvalid} ariaDescribedBy={countInvalid ? `${hint}-count` : undefined} change={v => change(branch.locationId, "countRate", v)} />
    </div>
    <p className="text-pretty text-sm text-ink/65">นับครบอย่างน้อยหนึ่งครั้งในวันที่เลือก ได้เงินเพิ่มตามอัตราต่อวันของสาขานี้</p>
    <div className="grid gap-3 sm:grid-cols-2">
      <BonusDecimalField label="เป้าน้ำหนักลดลง (%)" value={branch.lossTarget} ariaInvalid={lossInvalid} ariaDescribedBy={lossInvalid ? `${hint}-loss` : undefined} change={v => change(branch.locationId, "lossTarget", v)} />
      <BonusDecimalField label="สัดส่วนน้ำหนักลดลง (%)" value={branch.lossWeight} ariaInvalid={weightsInvalid} ariaDescribedBy={weightsInvalid ? `${hint}-weights` : undefined} change={v => change(branch.locationId, "lossWeight", v)} />
      <BonusDecimalField label="เป้าอายุยาง (วัน)" value={branch.ageTarget} ariaInvalid={ageInvalid} ariaDescribedBy={ageInvalid ? `${hint}-age` : undefined} change={v => change(branch.locationId, "ageTarget", v)} />
      <BonusDecimalField label="สัดส่วนอายุยาง (%)" value={branch.ageWeight} ariaInvalid={weightsInvalid} ariaDescribedBy={weightsInvalid ? `${hint}-weights` : undefined} change={v => change(branch.locationId, "ageWeight", v)} />
    </div>
    <p className="text-pretty text-sm text-ink/65">น้ำหนักลดลงยิ่งต่ำกว่าเป้ายิ่งดี · อายุยางยิ่งมากกว่าเป้ายิ่งดี · ด้านที่ไม่ใช้ตั้งสัดส่วน 0%</p>
    {rateInvalid && <p id={hint + '-rate'} role="alert" className="text-pretty text-sm text-clay">อัตราโบนัสต้องอยู่ระหว่าง 0–1,000 บาทต่อกิโลกรัม</p>}
    {countInvalid && <p id={hint + '-count'} role="alert" className="text-pretty text-sm text-clay">เงินนับครบต่อวันต้องอยู่ระหว่าง 0–99,999,999.99 บาท</p>}
    {lossInvalid && <p id={hint + '-loss'} role="alert" className="text-pretty text-sm text-clay">กำหนดเป้าน้ำหนักลดลงมากกว่า 0 เมื่อใช้สัดส่วนด้านนี้ สูงสุด 99,999,999.99</p>}
    {ageInvalid && <p id={hint + '-age'} role="alert" className="text-pretty text-sm text-clay">กำหนดเป้าอายุยางมากกว่า 0 เมื่อใช้สัดส่วนด้านนี้ สูงสุด 99,999,999.99 วัน</p>}
    <p id={hint + '-weights'} role={weightsInvalid ? 'alert' : undefined} className="text-pretty text-sm tabular-nums">สัดส่วนแต่ละด้านต้องไม่ติดลบ · สัดส่วนรวม {branch.lossWeight + branch.ageWeight}% / 100%</p>
  </section>; })}</div>;
}
