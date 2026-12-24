import type { RubberBill } from "@/types";
import { isJsonObject, isPostgresText } from "@/lib/validation/primitives";

export type RubberBillMode = "legacy" | "normal" | "choice";
export function fscPurchaseIssue(value: unknown): { status: number; message: string } | null {
  switch (value) {
    case "FSC_SETTINGS_CHANGED": return { status: 409, message: "ค่าตั้ง FSC เปลี่ยนแล้ว กรุณาเปิดบิลและตรวจราคาใหม่" };
    case "FSC_SNAPSHOT_IMMUTABLE": return { status: 409, message: "บิล FSC ต้องใช้ราคาและข้อมูลสิทธิ์เดิม กรุณาเปิดบิลใหม่" };
    case "FSC_FORBIDDEN": return { status: 403, message: "ไม่มีสิทธิ์ใช้ราคา FSC ของสาขานี้" };
    case "FSC_DOCUMENTS_INVALID": return { status: 400, message: "กรุณาเลือกเอกสารต่างข้ออย่างน้อย 2 ข้อและตรวจเงื่อนไข FSC" };
    case "FSC_PRICE_INVALID": return { status: 400, message: "ราคา FSC ไม่ตรงสูตร กรุณาเปิดบิลและตรวจราคาใหม่" };
    case "FSC_INVALID": return { status: 400, message: "ข้อมูลประเภทบิล FSC ไม่ถูกต้อง" };
    default: return null;
  }
}
type FscPromotion = { mode: "calculate" | "text" | "hidden"; text: string };
export type FscNotice = { headline: string; intro: string; documents: string; note: string; deadline: string; promotion?: FscPromotion };
export const FSC_NOTICE_LIMITS = { headline: 120, intro: 120, documents: 1800, note: 200, deadline: 160 };
export const FSC_PROMOTION_TEXT_LIMIT = 500;
export const DEFAULT_FSC_NOTICE = {
  headline: "สมัครสมาชิกโครงการ\nยางมาตรฐาน FSC",
  intro: "เตรียมเอกสาร สมัครสมาชิก FSC",
  documents: "1. สำเนาบัตรประชาชน\n2. สำเนาสมุดเกษตรกร (1 อย่าง)\nสมุดเขียว / สมุดเหลือง\n3. สำเนาเอกสารสิทธิ์ที่ดิน (1 อย่าง)\nโฉนด / น.ส.3 / ส.ป.ก. / ภ.บ.ท.5\n4. พิกัด X, Y ของแปลงสวนยาง\n5. รูปถ่ายแปลงสวนยาง",
  note: "ลูกค้าใหม่ยื่นข้อ 1–2 เพื่อสมัครได้", deadline: "หมดเขต 20 ธันวาคม 2569",
} satisfies FscNotice;
export type FscPurchase = {
  contactPhone?: string;
  kind: "legacy" | "normal" | "fsc"; documents: number[]; sixCuts: boolean;
  basePrice: number; rate: number; price: number; settingsRevision: number; notice: FscNotice;
};
export function isFscContactPhone(value: unknown): value is string {
  return typeof value === "string" && value.length === 10 && /^[0-9]{10}$/.test(value);
}
export function parseFscNotice(value: unknown): FscNotice | null {
  if (!isJsonObject(value)) return null;
  const notice = {} as FscNotice;
  for (const key of Object.keys(FSC_NOTICE_LIMITS) as (keyof typeof FSC_NOTICE_LIMITS)[]) {
    const text = value[key];
    if (typeof text !== "string" || !isPostgresText(text)) return null;
    const trimmed = text.trim();
    if ([...trimmed].length > FSC_NOTICE_LIMITS[key]) return null;
    notice[key] = trimmed;
  }
  if (value.promotion === undefined) return notice;
  if (!isJsonObject(value.promotion)) return null;
  const { mode, text } = value.promotion;
  if (mode !== "calculate" && mode !== "text" && mode !== "hidden") return null;
  if (typeof text !== "string" || !isPostgresText(text) || [...text].length > FSC_PROMOTION_TEXT_LIMIT) return null;
  const trimmed = text.trim();
  if (mode === "text" && !trimmed) return null;
  notice.promotion = { mode, text: trimmed };
  return notice;
}
export function parseFscPurchase(value: unknown): FscPurchase | null {
  if (!value || typeof value !== "object") return null;
  const v = value as FscPurchase, notice = parseFscNotice(v.notice);
  if (Object.hasOwn(v, "contactPhone") && !isFscContactPhone(v.contactPhone)) return null;
  if (!["legacy", "normal", "fsc"].includes(v.kind) || !notice || typeof v.sixCuts !== "boolean"
    || !Array.isArray(v.documents) || v.documents.some(n => !Number.isInteger(n) || n < 1 || n > 4)
    || new Set(v.documents).size !== v.documents.length || !Number.isInteger(v.settingsRevision) || v.settingsRevision < 0
    || [v.basePrice, v.rate, v.price].some(n => typeof n !== "number" || !Number.isFinite(n) || n < 0 || n > 9999999.99 || Math.round(n * 100) / 100 !== n)
    || Math.round((v.basePrice + v.rate) * 100) !== Math.round(v.price * 100)
    || (v.kind === "fsc" && (v.documents.length < 2 || !v.sixCuts))) return null;
  return { kind: v.kind, documents: [...v.documents], sixCuts: v.sixCuts, basePrice: v.basePrice,
    rate: v.rate, price: v.price, settingsRevision: v.settingsRevision, notice,
    ...(v.contactPhone === undefined ? {} : { contactPhone: v.contactPhone }) };
}
/** Local eligibility only. The server validates the branch and formula independently. */
export function hasExactFscPrice(bill: Pick<RubberBill, "purchaseFsc" | "weighItems" | "productType">): boolean {
  const fsc = parseFscPurchase(bill.purchaseFsc);
  return fsc?.kind === "fsc" && (!bill.productType || bill.productType === "rubber")
    && Boolean(bill.weighItems?.length) && bill.weighItems!.every(item => item.price === fsc.price);
}

export function visibleFscNotice(notice: FscNotice) {
  return (Object.keys(DEFAULT_FSC_NOTICE) as (keyof typeof DEFAULT_FSC_NOTICE)[])
    .filter(key => notice[key].trim().length > 0);
}
