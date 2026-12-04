import {
  ArrowDownUp,
  Banknote,
  CircleDollarSign,
  ClipboardList,
  Package,
  PackageCheck,
  Printer,
  Plus,
  ShieldCheck,
  Users,
  Clock
} from "lucide-react";

export type Tab = "dashboard" | "rubber" | "cassava" | "dried_cassava" | "rubber-export" | "cassava-export" | "dried-cassava" | "dried-cassava-export" | "cash" | "cash-count" | "acid-stock" | "customers" | "transport" | "money-transfer" | "reports" | "admin" | "time-tracking" | "branch-bonus";

export const tabs: Array<{ id: Tab; label: string; icon: React.ComponentType<{ size?: number }> }> = [
  { id: "dashboard", label: "ภาพรวม", icon: ClipboardList },
  { id: "rubber", label: "บิลยาง", icon: Plus },
  { id: "cassava", label: "บิลหัวมัน", icon: Plus },
  { id: "dried-cassava", label: "บิลมันแห้ง", icon: Plus },
  { id: "cash", label: "รับ-จ่าย", icon: Banknote },
  { id: "money-transfer", label: "โอนเงิน", icon: ArrowDownUp },
  { id: "rubber-export", label: "ส่งออกยาง", icon: PackageCheck },
  { id: "cassava-export", label: "ส่งออกหัวมัน", icon: PackageCheck },
  { id: "dried-cassava-export", label: "ส่งออกมันแห้ง", icon: PackageCheck },
  { id: "time-tracking", label: "เวลาและเงินเดือน", icon: Clock },
  { id: "acid-stock", label: "สต็อกสินค้า", icon: Package },
  { id: "customers", label: "ลูกค้า", icon: Users },
  { id: "transport", label: "ขนส่งและพนักงาน", icon: ArrowDownUp },
  { id: "reports", label: "รายงาน", icon: Printer },
  { id: "cash-count", label: "นับเงิน", icon: CircleDollarSign },
  { id: "branch-bonus", label: "โบนัสรายบุคคล", icon: Banknote },
  { id: "admin", label: "Admin", icon: ShieldCheck }
];
