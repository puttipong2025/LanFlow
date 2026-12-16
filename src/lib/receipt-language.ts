import { latestKipSettings } from "@/lib/currency/settings-cache";
import type { KipSettings } from "@/lib/currency/payment";
import { thaiBahtText } from "@/lib/thai-baht-text";

export type ReceiptLanguage = "th" | "lo";

export function purchaseReceiptLanguage(owner: string, location: { id: string; kipSettings?: KipSettings }): ReceiptLanguage {
  return latestKipSettings(owner, location.id, location.kipSettings)?.visible ? "lo" : "th";
}

const LAO: Record<string, string> = {
  "ยาง": "ຢາງພາລາ", "หัวมัน": "ຫົວມັນຕົ້ນ", "มันแห้ง": "ມັນຕົ້ນແຫ້ງ",
  "ใบรับซื้อ": "ໃບຮັບຊື້", "เลขที่บิล": "ເລກທີໃບບິນ", "เลขบิล": "ເລກໃບບິນ",
  "เลขอ้างอิงบนเครื่อง": "ເລກອ້າງອີງໃນເຄື່ອງ", "วันที่": "ວັນທີ", "ลูกค้า": "ລູກຄ້າ",
  "รายการ": "ລາຍການ", "เข้า": "ເຂົ້າ", "ออก": "ອອກ", "ชั่งสุทธิ": "ຊັ່ງສຸດທິ",
  "ราคา": "ລາຄາ", "รวม": "ລວມ", "ไม่มีรายการชั่ง": "ບໍ່ມີລາຍການຊັ່ງ",
  "น้ำหนักรวมก่อนหัก": "ນ້ຳໜັກລວມກ່ອນຫັກ", "น้ำหนักหัก": "ນ້ຳໜັກຫັກ",
  "น้ำหนักสุทธิ": "ນ້ຳໜັກສຸດທິ", "กก.": "ກກ.", "มูลค่า": "ມູນຄ່າ",
  "เพิ่มเงิน (เฉลี่ยเพิ่มในราคาสินค้า)": "ເພີ່ມເງິນ (ສະເລ່ຍເພີ່ມໃນລາຄາສິນຄ້າ)",
  "รายการหักเงิน": "ລາຍການຫັກເງິນ", "ยอดหักเงิน": "ຍອດຫັກເງິນ", "ยอดรับสุทธิ": "ຍອດຮັບສຸດທິ",
  "รับจริง": "ຮັບຕົວຈິງ", "จ่ายจริง": "ຈ່າຍຕົວຈິງ", "บาท": "ບາດ", "กีบ": "ກີບ",
  "บาทและกีบ": "ບາດ ແລະ ກີບ", "ผู้ขาย": "ຜູ້ຂາຍ", "ผู้รับซื้อ": "ຜູ້ຮັບຊື້",
  "ขอบคุณที่ใช้บริการค่ะ": "ຂອບໃຈທີ່ໃຊ້ບໍລິການ",
  "ยังไม่กำหนดราคา — ห้ามจ่าย": "ຍັງບໍ່ກຳນົດລາຄາ — ຫ້າມຈ່າຍ",
  "บัตรคิว": "ບັດຄິວ", "เลขลำดับคิว": "ເລກລຳດັບຄິວ", "เวลาชั่ง": "ເວລາຊັ່ງ",
  "ออกบัตร": "ອອກບັດ", "เวลา": "ເວລາ", "น.": "ໂມງ",
  "บัตรนัดชั่ง": "ບັດນັດຊັ່ງ", "เลขคิวบัตรนัด": "ເລກຄິວບັດນັດ", "ชื่อลูกค้า": "ຊື່ລູກຄ້າ",
  "เวลานัดชั่ง": "ເວລານັດຊັ່ງ", "ชั่งเวลา": "ຊັ່ງເວລາ", "(วันถัดไป)": "(ມື້ຕໍ່ໄປ)",
  "เวลาที่ออกบัตร": "ເວລາອອກບັດ", "ระยะเวลารอ": "ໄລຍະເວລາລໍຖ້າ", "นาที": "ນາທີ",
};

/** Call only for system copy, never user-entered fields or an entire HTML document. */
export function receiptText(language: ReceiptLanguage, text: string) {
  return language === "lo" ? LAO[text] ?? text : text;
}

export function receiptWeighLabel(language: ReceiptLanguage, label: string) {
  return language === "lo" ? label.replace(/^ชั่ง(\s*\d+)$/, "ຊັ່ງ$1") : label;
}

export function receiptDate(date: Date, language: ReceiptLanguage) {
  return new Intl.DateTimeFormat(language === "lo" ? "en-GB-u-ca-gregory-nu-latn" : "th-TH-u-ca-buddhist-nu-latn", {
    timeZone: "Asia/Bangkok", day: "2-digit", month: "2-digit", year: "numeric",
  }).format(date);
}

export function receiptBillDate(value: string, language: ReceiptLanguage) {
  if (language !== "lo") return value;
  const iso = /^(\d{4})-(\d{2})-(\d{2})$/.exec(value);
  return iso ? `${iso[3]}/${iso[2]}/${iso[1]}` : value;
}

const LAO_NUMBER: Record<string, string> = {
  "ศูนย์": "ສູນ", "หนึ่ง": "ໜຶ່ງ", "สอง": "ສອງ", "สาม": "ສາມ", "สี่": "ສີ່", "ห้า": "ຫ້າ",
  "หก": "ຫົກ", "เจ็ด": "ເຈັດ", "แปด": "ແປດ", "เก้า": "ເກົ້າ", "เอ็ด": "ເອັດ", "ยี่สิบ": "ຊາວ",
  "สิบ": "ສິບ", "ร้อย": "ຮ້ອຍ", "พัน": "ພັນ", "หมื่น": "ໝື່ນ", "แสน": "ແສນ", "ล้าน": "ລ້ານ",
  "บาท": "ບາດ", "ถ้วน": "ຖ້ວນ", "สตางค์": "ສະຕາງ", "ลบ": "ລົບ",
};

export function laoBahtText(value: number) {
  // Reuse the established amount/rounding algorithm; translate only generated number tokens.
  return thaiBahtText(value).replace(/ยี่สิบ|ศูนย์|หนึ่ง|สอง|สาม|สี่|ห้า|หก|เจ็ด|แปด|เก้า|เอ็ด|สิบ|ร้อย|พัน|หมื่น|แสน|ล้าน|บาท|ถ้วน|สตางค์|ลบ/g, token => LAO_NUMBER[token]);
}
