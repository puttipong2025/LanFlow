# แก้บิลที่ผูกเอกสาร — Business Logic / Route scrutiny รอบสาม

วันที่ 13 ธันวาคม 2026 ตรวจต่อจากรอบสอง เน้นการส่งซ้ำ ขอบเขตอนุมัติ และบิลยอดสุทธิศูนย์ที่อยู่ในรายการโอน ครอบคลุมยาง หัวมัน และมันแห้ง

## ทางแก้ที่เล็กกว่า

ปรับเฉพาะ summary ของสถานะโอนและ shared relation trigger ที่เจ้าของ approval เรียก ไม่แก้ `rubber_bill_is_payable` ทั่วระบบ และไม่เปิดสิทธิ์นำบิลยอดศูนย์มาเลือกโอนใหม่ทั่วไป ใช้ protected correction context ของ bill/transfer เดิม

## Ledger การทดสอบ

| สมมติฐาน/รอบ | หลักฐานและข้อสรุป |
| --- | --- |
| Currency mode เปลี่ยนเป็นบาทแล้ว settlement อาจไม่มี rate | ไล่ currency validator พบว่าการเปลี่ยน mode ต้องมี rate/rateRevision และคง rate เดิม การส่ง null ถูกปฏิเสธ สมมติฐานเรื่อง rate หายไม่รองรับจากเส้นทางจริง จึงไม่แก้ |
| Approval wrapper อาจบันทึกผลสำเร็จแม้ core ไม่สำเร็จ | ไล่ public approve → currency wrapper → command owner → legacy approve พบ error ย้อนธุรกรรมตามเดิม และมี revision/actor checks ไม่พบเส้นทางใหม่ที่ข้ามการอนุมัติ |
| UI ของยอดศูนย์ที่ยังไม่เคยจ่าย | เพิ่ม regression ก่อนแก้ ได้ pending แทน paid เพราะ derive status ตรวจ paidAmount<=0 ก่อน due=0 แก้เฉพาะ getMoneyTransferPaymentSummary ให้คง server-paid เมื่อ due=paid=0; control เงินล่วงหน้า/ค้างจ่าย/ชำระเกินยังผ่าน |
| SQL ของยอดศูนย์ในรายการโอน | สร้างบิลและโอนจริงสามสินค้า แล้วอนุมัติหักหนี้จน payable=0 ล้มที่ UPDATE money_transfer_items ใน restate_purchase_transfer เพราะ guard_pending_rubber_bill_relation บังคับ payable>0 แม้เป็นการแก้ relation เดิมที่อนุมัติแล้ว |
| ข้อแก้ relation guard | อนุญาตเฉพาะ UPDATE ของ money_transfer_items ที่ id/transfer/source/type เดิม และมีทั้ง bill + transfer protected context ของธุรกรรมอนุมัติ ตรวจ normal UPDATE นอก context ว่ายังถูกปฏิเสธครบสามสินค้า |
| การทดลอง guard ครั้งแรก | Shared trigger ใช้กับ report_items ด้วย การรวมเงื่อนไขตารางกับ old.transfer_id ใน IF เดียวทำให้ PostgreSQL bind field ที่ไม่มีใน report_items แก้เป็น nested IF แยกตาราง/operation ก่อนอ่าน fields แล้วรายงานและโอนเดิมผ่าน |
| มีการจ่ายจริงก่อนแก้ยอดศูนย์ | เพิ่มกรณีโอน4,000และสาขาจ่าย200ต่อสินค้า อนุมัติ payable=0 แล้วสถานะต้อง overpaid และเงินสาขาคงเดิม ตรวจครบสามสินค้า ไม่สร้างเงินรับคืนสดแทนหลักฐานโอน |
| Approve รหัสคำขอที่ไม่มีอยู่ | SQLทำซ้ำได้ 23502 เพราะ request ว่างถูกจัดเข้าเส้นทาง locked correction แล้ว insert entity_id=null ทำให้ Route ตอบ500 แก้ให้ request ที่ไม่มีอยู่กลับไปใช้เจ้าของ approve เดิมและได้ business rejection P0001 ตามสัญญาเดิม Durable replay ของคำขอที่เก็บผลไว้ยังถูกตรวจและตอบก่อน lookup นี้ |

## ขอบเขตที่ไล่ตรวจ

- `src/lib/money-transfers/state.ts` → MoneyTransferModule/status filters/amount display
- public approve Route → actor/revision checks → private approval/settlement → restate_purchase_transfer → shared relation guard
- report evidence RPC/parser และ supplement replay/branch lock ตามสัญญาของรอบก่อน
- ไม่พบ unused imports/locals/parameters เพิ่มจาก strict TypeScript scan และไม่พบฟังก์ชันใหม่ในขอบเขตนี้ที่ไม่มีผู้เรียก ไม่ลบ source ที่ยังใช้กับ SQL wrappers/Route/UI

ทดสอบในฐาน schema-only แยกและข้อมูลสมมติ ใช้ API/UI boundary fixtures ตามรอบก่อน ไม่มีการติดตั้ง Local หลัก/Cloud หรือ deploy ผลรวมรอบสุดท้ายบันทึกต่อด้านล่างเมื่อเสร็จ

## ผลตรวจรับ

- SQL ฟีเจอร์155 assertions และ SQL regression11ชุด/360 assertions ผ่าน รวม zero-due pending/paid ทั้งสามสินค้า, normal relation update ที่ต้องปฏิเสธ และ missing-request business error
- Isolated/API2,277 passed / 2existing skips และ UI6 passed
- Strict TypeScript unused scan, lint, source-size, production build, service-worker และ bundle budget ผ่าน First-load313.3KiBต่ำกว่าเพดาน320KiB
- Concurrencyไม่มีdeadlock: export conflict306msรวมDocker; report/approval/supplement branch serialization414–423msรวมDocker โดยใช้ statement_timeout2s/lock_timeout250ms

Verdict: ship ในขอบเขตที่ตรวจ ปัญหาที่ทำซ้ำได้ในรอบนี้แก้และมี regression แล้ว ยังไม่ได้ติดตั้งบนฐานใช้งานจริงหรือ deploy
