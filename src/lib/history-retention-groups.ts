// These groups must appear in every overview, including rows with zero or unknown counts.
export const GROUP_LABELS: Record<string, { label: string; detail: string }> = {
  purchase_creation_rejections: { label: "ประวัติปฏิเสธสร้างบิลรับซื้อ", detail: "ยาง หัวมัน และมันแห้ง นับจากวันปฏิเสธ ไม่เปลี่ยนบิลจริงหรือข้อมูลกันคำสั่งซ้ำ" },
  purchase_change_history: { label: "รายละเอียดผลแก้และยกเลิกบิลรับซื้อ", detail: "ยาง หัวมัน และมันแห้ง นับหนึ่งผลต่อครั้ง แยกจากคำขอ ล้างสำเนาประวัติเมื่อครบอายุ คงยอดเงิน รายงาน และข้อมูลกันคำสั่งซ้ำ" },
  rubber_export_payment_cancel_requests: { label: "คำขอยกเลิกจ่ายค่าทำงานส่งออก", detail: "เฉพาะคำขอที่อนุมัติหรือปฏิเสธแล้ว นับจากวันตัดสิน เก็บผลยืนยันเพื่อรองรับคำสั่งซ้ำ ไม่เปลี่ยนยอดเงินจริง" },
  abandoned_cash_count_rounds: { label: "รอบนับเงินที่ล้มเลิก", detail: "เฉพาะรอบยกเลิกหรือหมดเวลาที่ไม่เคยสร้างใบนับจริง ข้ามรอบที่ยังมีหลักฐานค้าง" },
  sync_queue_history: { label: "ประวัติคิวซิงก์", detail: "ล้างรายละเอียดเฉพาะงานที่จบแล้ว เก็บผลยืนยันเพื่อป้องกันคำสั่งซ้ำ ไม่ลบงานค้างหรือคำขอรออนุมัติ" },
  dashboard_money_events: { label: "ประวัติรายการเงินล่าสุด", detail: "เหตุการณ์เพิ่ม แก้ไข และลบบน Dashboard" },
  time_tracking_audit_logs: { label: "ประวัติเวลาและเงินเดือน", detail: "Audit การจัดการเวลา การลา ค่าแรง และช่วงทำงาน" },
  admin_account_audit_logs: { label: "ประวัติจัดการบัญชี", detail: "รายการที่สำเร็จ ล้มเหลว หรือไม่ทราบผล; pending ยังไม่ถูกลบ" },
  income_expense_approval_requests: { label: "คำขออนุมัติรับ–จ่าย", detail: "เฉพาะคำขอที่อนุมัติ ปฏิเสธ หรือยกเลิกแล้ว" },
  cash_transfer_delete_requests: { label: "คำขอลบรายการโยกเงิน", detail: "เฉพาะคำขอที่ตัดสินแล้ว" },
  branch_transfer_delete_requests: { label: "คำขอลบรายการโยกเงินระหว่างสาขา", detail: "เฉพาะคำขอที่สิ้นสุดแล้ว ไม่ลบรายการเงินต้นทาง" },
  rubber_bill_approval_requests: { label: "คำขออนุมัติบิลรับซื้อ", detail: "ยาง หัวมัน และมันแห้ง รวมแก้และยกเลิกบิล นับจากวันอนุมัติ ไม่ลบบิลจริงหรือคำขอรออนุมัติ" },
  stock_entry_approval_requests: { label: "คำขออนุมัติรายการสต็อก", detail: "เฉพาะคำขอที่ตัดสินแล้ว" },
  stock_product_approval_requests: { label: "คำขออนุมัติสินค้า", detail: "เฉพาะคำขอที่ตัดสินแล้ว" },
  scheduler_run_history: { label: "ประวัติการทำงานอัตโนมัติ", detail: "เฉพาะรอบ Scheduler ที่สิ้นสุดแล้ว ไม่ลบตัวงานหรือกำหนดเวลา" },
  cleanup_run_history: { label: "ประวัติการล้างข้อมูล", detail: "ผลการล้างแต่ละรอบ ไม่รวมหลักฐานการเปลี่ยนค่า" },
};
