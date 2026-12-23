# ตรวจคิวแก้บิลยางติดล็อกหลังปล่อย
วันที่ตรวจ 23 ธันวาคม 2026 ฐานโค้ด af94fd4a

## เจตนาและทางเลือกที่เล็กกว่า
คิวกลางรับคำขอแก้บิลยางติดล็อกเป็นงานรออนุมัติเดิม และปล่อยบิลถัดไปซิงค์ต่อ ใช้โครงสร้างรออนุมัติเดิมต่อไป การสร้างคิวใหม่จะเพิ่มเส้นทางการตัดสินใจและการติดตามผลโดยไม่ช่วยแก้ปัญหาเพิ่มเติมที่พบในการตรวจนี้

## เส้นทางที่ตรวจ
- GET, POST และ PATCH ใน `src/app/api/lanflow/rubber-bills/queue/route.ts` ตรวจชนิดสินค้า ตัวตน ขอบเขตสาขา ขนาดข้อมูล และใบรับงาน การคืน error หลังเซิร์ฟเวอร์รับงานไม่ทำให้ลืมงานที่รับไปแล้ว
- POST ส่งผ่าน RPC รับคิว แล้ว worker ตรวจรุ่นบิลและสิทธิ์ผู้ส่งก่อนสร้างคำขอ `locked_correction` สิทธิ์ส่งคำขอไม่ได้เพิ่มสิทธิ์อนุมัติหรือปฏิเสธ
- `central-sync.ts` รับผล `pending_approval` เก็บสถานะคำขอและยืนยันงานในเครื่อง จากนั้นส่งงานถัดไป คำขอซ้ำใช้รหัสเดิมและอ่านใบรับงานก่อนส่งซ้ำ
- `RubberBillApprovalModal.tsx` และ RPC อนุมัติหรือปฏิเสธยังตรวจสิทธิ์ System Manager หรือ Super Admin รวมถึงกติกาผลกระทบต่อบิลและเอกสารเดิม

## ข้อค้นพบและการแก้ไข
1. ชุดตรวจฐานข้อมูลบน GitHub ล้มเหลวที่ `purchase_queue_overdue_exception_test.sql:58` เพราะเรียก `clock_timestamp()` สองครั้ง ทั้งที่ constraint กำหนดเวลา expires_at ต้องเท่ากับ cutoff_at บวก 30 นาทีพอดี เปลี่ยนเป็น `statement_timestamp()` ให้เวลาตรงกันในคำสั่งเดียว
2. ในกิ่ง `v_operation='create'` ของ `private.sync_rubber_bill_approval_20260823010000(jsonb)` มีเงื่อนไข `v_operation='update'` ที่เข้าไม่ถึง ลบเฉพาะกิ่งนี้และคงเงื่อนไขแก้ไขบิลจริงไว้ เตรียม forward migration 20261223011000 และแก้ schema snapshot ให้ตรงกัน

ไม่พบ import ตัวแปร หรือฟังก์ชันที่ยืนยันว่าไม่มีผู้เรียกใช้ในโมดูลที่ตรวจ Route exports เป็น entry point ของ Next.js และฟังก์ชันฐานข้อมูลมีผู้เรียกผ่าน worker หรือ trigger จึงคงไว้

## บันทึกการทดลอง
- ทำซ้ำ SQL เดิมบนฐานข้อมูล Docker แยก พร้อม migration ที่ปล่อยแล้ว รัน 12 รอบ ล้มเหลว 2 รอบที่ constraint เดียวกับ GitHub
- ฐานข้อมูลทดสอบไม่มีส่วนขยาย debugger ของ PL/pgSQL จึงไล่ source จาก INSERT ไปยัง constraint ที่กำหนด expires_at=cutoff_at+30 นาที
- พิจารณาสาเหตุจากเวลาที่อ่านสองครั้ง ความต่างของ constraint และ timezone โดยตรวจ constraint ใน schema และเปลี่ยนเฉพาะส่วนต่างเวลาของ INSERT
- ตรึงเวลาฐานแล้วตั้งส่วนต่าง 0 ไมโครวินาที ผ่าน ตั้งส่วนต่าง 1 ไมโครวินาที ล้มเหลวที่ constraint เดิม ผลนี้ชี้ไปที่การอ่านเวลาสองครั้ง
- หลังแก้ รันซ้ำ 20 รอบ ไม่มีครั้งล้มเหลว
- ทดสอบฐานข้อมูล 541 ข้อผ่าน โดยรวม locked correction, cancellation, central queue และ overdue exception ทุกครั้ง rollback หลังจบ
- ESLint ของ Route, sender, contract, worker acceleration และ UI ที่เกี่ยวข้องผ่าน
- ทดสอบ Route, sender, approval guards, cache และ immediate worker ผ่าน 193 ข้อ

## การตรวจรอบสอง

ตรวจเส้นทางรับคิว การอนุมัติและปฏิเสธซ้ำ รวมถึงสิทธิ์ที่เปลี่ยนหลังรับงาน โดยใช้ระบบอนุมัติเดิมต่อไป การตรวจรอบนี้ไม่พบเหตุให้เพิ่มเส้นทางจัดการอีกชุด

- ตรวจ TypeScript แบบเปิด `noUnusedLocals` และ `noUnusedParameters` ใน 9 โมดูลของ Route คิว sender, receipt, cache, hook และหน้าจอ ไม่พบ unused diagnostics และไล่จุดเรียกของ exported helpers ใน source แล้ว
- สร้าง runnable probe ที่ Git ละเว้นใน `output/locked-rubber-review-round2.sql` ทดสอบฐานข้อมูล 38 ข้อผ่าน พร้อม rollback รวมการปิดบัญชีผู้ส่ง ถอนสิทธิ์สาขา ปิดสาขา และตรวจว่าผู้เรียก RPC ทั่วไปสร้าง worker context เองไม่ได้
- ส่งคำสั่งอนุมัติและปฏิเสธสำหรับคำขอเดียวกันก่อน worker ทำงาน แล้วสลับลำดับคำสั่ง พบว่าตัดสินใจสำเร็จครั้งเดียวทั้งสองลำดับ กรณีปฏิเสธก่อนยังคงรุ่นบิลเดิมไว้
- จุดอ้างอิงที่ตรวจรวม `queue/route.ts:103`, `central-sync.ts:220`, `RubberBillApprovalModal.tsx:156` และ RPC `private.rubber_actor_approves_request`, `private.process_rubber_queue_batch` กับ `private.queued_rubber_edit` ใน schema
- ทดสอบ Route การอนุมัติ การตรวจสิทธิ์ และ immediate worker ผ่าน 110 ข้อ รวมกับ probe ฐานข้อมูลเป็น 148 ข้อในรอบสอง

ไม่พบ Dead Code หรือบั๊กเพิ่มในขอบเขตที่ตรวจรอบสอง การแก้เวลาทดสอบและลบกิ่งที่เข้าไม่ถึงจากรอบแรกยังคงอยู่

## ขอบเขตการส่งมอบ
ผู้ใช้สั่ง push main และ Supabase DB push หลังตรวจสองรอบ ติดตั้งเฉพาะ `20261223011000_remove_unreachable_purchase_edit_guard.sql` บน LanFlow `psxwhhwjmolqperxrlzj` ผ่าน CLI 2.118.0 หลัง dry run ยืนยันว่าค้างเพียงไฟล์นี้

สำรอง DDL ของฟังก์ชันเดิมในไดเรกทอรีที่ Git ละเว้น `output/production-backups/locked-rubber-edits-cleanup-20261223/` พร้อม manifest โดย SHA-256 ของ `restore-functions.sql` คือ `c40ee97b7ae243791c2459b8b49d39c60c04c9f6973f36c142d55660a9f6629e`

หลังติดตั้ง ฟังก์ชันที่เกี่ยวข้อง 7 รายการตรงกับ schema ในเครื่อง เจ้าของและ ACL เดิมยังครบ helper ใหม่ยังจำกัดสิทธิ์ที่ postgres คิวอัตโนมัติทำงานทุก 30 วินาที 10 ครั้งล่าสุดในช่วง 5 นาทีสำเร็จ และไม่พบงานค้างบนเซิร์ฟเวอร์ขณะตรวจ การตรวจนี้ไม่จำลองข้อมูลบนเครื่องน้องไข่โดยตรง

ข้อสรุปพร้อมส่งหลังผ่านการตรวจรอบนี้ โดยสาเหตุที่พบเป็นเวลาทดสอบที่ไม่คงที่และเงื่อนไขที่เข้าไม่ถึง ไม่มีการเปลี่ยนกติกาอนุมัติบิล
