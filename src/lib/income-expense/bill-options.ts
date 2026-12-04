import { ReceiptText, WalletCards } from "lucide-react";
export function incomeExpenseBillOptions(type: "income" | "expense") {
  return type === "income"
    ? [
        {
          value: "รายรับ",
          title: "รายรับทั่วไป",
          description: "บันทึกรายรับที่ไม่ตัดสต็อก",
          icon: WalletCards
        },
        {
          value: "บิลขาย",
          title: "บิลขาย",
          description: "เลือกสินค้าจากสต็อกและตัดยอดสินค้า",
          icon: ReceiptText,
          onlineOnly: true
        }
      ]
    : [
        {
          value: "ค่าใช้จ่าย",
          title: "ค่าใช้จ่าย",
          description: "บันทึกรายจ่ายทั่วไป",
          icon: WalletCards
        }
      ];
}
