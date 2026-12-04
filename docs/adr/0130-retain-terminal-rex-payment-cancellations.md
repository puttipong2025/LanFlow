---
status: accepted
date: 2026-12-04
extends:
  - ADR-0058
  - ADR-0059
  - ADR-0112
---

# จำกัดอายุรายละเอียดคำขอยกเลิกจ่ายค่าทำงานส่งออกที่สิ้นสุดแล้ว

ผู้ใช้ยืนยันให้คำขอยกเลิกจ่ายค่าทำงานส่งออก (REX) ที่อนุมัติหรือปฏิเสธแล้วใช้ระยะเก็บประวัติชั่วคราวเดิม พร้อมเก็บผลตัดสินขั้นต่ำถาวรเพื่อรองรับคำสั่งซ้ำ ยืนยันให้นับอายุจากวันตัดสินและครอบคลุมคำขอเก่าที่ตัดสินแล้วด้วย สถานะ accepted หมายถึงข้อตกลงออกแบบที่ยืนยันแล้ว ผล implementation และขอบเขตการเปิดใช้อยู่ด้านล่าง

## ขอบเขตที่ตกลง

- เพิ่มกลุ่ม `rubber_export_payment_cancel_requests` ใน preview และ worker ล้างประวัติเดิม ใช้ค่า 1–365 วันและวันปฏิทิน Asia/Bangkok เช่นเดียวกับกลุ่มอื่น ไม่เพิ่ม setting, endpoint หรือ cron แยก
- ใช้ `decided_at` เป็นเวลาสิ้นสุด ไม่ใช้ `created_at` คำขอค้างมานานแต่เพิ่งตัดสินวันนี้ต้องยังมีรายละเอียดครบช่วงเก็บ
- คำขอ `pending` เป็นงานปัจจุบันและไม่เข้าเกณฑ์ล้าง ไม่ปิดคำขอเพราะอายุเกินระยะเก็บ
- คำขอเก่าที่ตัดสินแล้วใช้กติกาเดียวกับคำขอใหม่ รายละเอียดที่เก่ากว่า cutoff เข้าเกณฑ์เมื่อเปิดใช้ โดยต้องสำรองข้อมูลและรักษาผลตัดสินขั้นต่ำก่อนล้าง
- ประวัติที่หมดอายุหยุดแสดงตาม cutoff เดียวกับที่ worker ใช้ ล้างรายละเอียดเป็นรอบย่อยตามขอบเขต transaction และ locks เดิม
- คงรายการ REX สถานะการจ่าย ยอดเงิน รายงาน ใบนับเงิน ผลโบนัส หลักฐานการลบเอกสาร และข้อมูลกันคำสั่งซ้ำที่ยังจำเป็น การล้างประวัติไม่ย้อนการยกเลิกจ่ายและไม่ยกเลิกการจ่ายครั้งใหม่

## เหตุผลและทางเลือก

ก่อนการเปลี่ยนแปลงนี้ ตารางคำขอยังไม่อยู่ใน preview หรือ worker กลาง ขณะที่ `decide_rubber_export_payment_cancel` อ่านแถวคำขอที่ตัดสินแล้วเพื่อตอบคำสั่งซ้ำ การลบแถวโดยตรงจะเปลี่ยนคำสั่งที่เคยสำเร็จเป็น `REX_NOT_FOUND` จึงต้องแยกผลตัดสินที่จำเป็นต่อความถูกต้องออกจากรายละเอียดประวัติที่ลบได้ก่อน

ไม่เลือกเก็บรายละเอียดทั้งหมดถาวร เพราะเป็นประวัติ workflow ที่ใช้ระยะเก็บร่วมกันได้ และไม่เลือกลบทั้งผลตัดสิน เพราะต้องรักษาพฤติกรรมคำสั่งซ้ำ เก็บเฉพาะข้อมูลที่จำเป็นต่อผลตอบกลับเดิม การตรวจสิทธิ์ และการประสานงานพร้อมกัน รูปแบบจัดเก็บและชุดฟิลด์ต้องตรวจจาก call graph ปัจจุบันก่อนลงมือ ไม่สร้าง archive ของรายละเอียดทั้งรายการ

## ส่วนที่ตรวจแล้วและงานประกอบ

- Route กลาง `src/app/api/lanflow/admin/history-retention/route.ts` และ response validator รองรับกลุ่มเพิ่มเติมผ่านผล RPC อยู่แล้ว ให้เปลี่ยน Route/types เฉพาะเมื่อพบช่องว่างของ contract จริง
- คำขออนุมัติบิลหัวมัน มันแห้ง และการชำระกีบใช้ตารางคำขอเดิมที่อยู่ใน retention แล้ว ปรับคำอธิบายกลุ่มบิลยางในหน้าตั้งค่าให้สื่อถึงบิลรับซื้อครบสามสินค้า
- `private.kip_rate_history` ยังใช้ตรวจอัตราประจำรายการ ส่วน `private.currency_submission_identities` ใช้ผูกตัวตนคำสั่ง ทั้งสองอยู่นอกขอบเขตการล้างครั้งนี้
- ประวัติรับ–จ่ายในเครื่องและ snapshot ใบรับซื้อมีเพดานจำนวนเดิม ไม่เพิ่มนโยบายลบจากส่วนกลางในงานนี้

## เกณฑ์ตรวจรับและการเปิดใช้

- Preview, การค้นหางาน และการล้างใช้เงื่อนไขเดียวกัน: approved/rejected และเวลาตัดสินก่อน cutoff ทดสอบขอบวัน Bangkok และการเพิ่ม/ลดจำนวนวัน
- หลังล้าง ส่งคำตัดสินเดิมซ้ำยังได้ผลเดิม ส่งคำตัดสินตรงข้ามยังได้ conflict และไม่สร้างผลเงินหรือคำขอซ้ำ ผู้ไม่มีสิทธิ์ยังถูกปฏิเสธ รวมกรณีสิทธิ์เปลี่ยนระหว่างรอ lock
- ทดสอบคำขอ pending เก่า คำขอเก่าแต่เพิ่งตัดสิน การจ่ายใหม่หลังยกเลิกจ่าย และคำสั่งซ้ำที่ชนกับ cleanup ต้องไม่มีข้อมูลธุรกิจหรือผลตัดสินสูญหาย
- เก็บผลตัดสินขั้นต่ำและล้างรายละเอียดภายในขอบเขตที่สำเร็จหรือย้อนกลับพร้อมกัน รักษาลำดับ locks และขนาด batch รวมถึง trigger ที่เกี่ยวข้องกับการนับเงิน
- ก่อน apply migration ที่เปิด cleanup ต้องตรวจ policy และ migration history จริง สำรองข้อมูลที่กู้คืนได้ และตรวจความเข้ากันได้ของ client/RPC เพราะ cron เดิมอาจเริ่มล้างโดยไม่รอปุ่ม manual การเพิ่มจำนวนวันภายหลังไม่คืนรายละเอียดที่ลบแล้ว
- ใช้ focused SQL/Route/concurrency tests และตรวจ fingerprints ของข้อมูลธุรกิจที่ต้องคงเดิม ยังไม่มีผลทดสอบหรือหลักฐาน Cloud สำหรับการเปลี่ยนแปลงนี้

หลักฐานที่ใช้ตัดสินใจ: `CONTEXT.md`, `docs/history-retention-safety-audit.md`, `src/lib/server/history-retention-response.ts`, `src/components/admin/HistoryRetentionSettings.tsx`, `supabase/migrations/20261113040000_separate_scheduler_history_cleanup.sql`, `supabase/migrations/20261122010000_abandoned_cash_count_retention.sql`, `supabase/migrations/20261201110000_rubber_export_payment_expand.sql`, `supabase/migrations/20261201110700_rex_payment_authority_and_revision_guards.sql`, `supabase/migrations/20261201110900_rex_payment_decision_retry_after_fence.sql`, `supabase/migrations/20261204120000_currency_payment_foundation.sql` และ `supabase/migrations/20261204123000_currency_boundary_hardening.sql`

## Implementation — Local, 2026-12-05

Forward migration `20261204150000_rex_payment_cancel_history_retention.sql` ใช้ผลขั้นต่ำสามฟิลด์ `request_id`, `location_id`, `request_status` ใน private table โดยไม่มี FK ไปต้นทางหรือผู้ใช้ที่ทำให้ replay หายตามการลบต้นทาง เส้นทางตัดสินใช้ branch fence เดิม ตรวจสิทธิ์และอ่านสถานะซ้ำหลังรอ lock ทั้งก่อนและหลังรายละเอียดถูกล้าง

เพิ่ม terminal view, partial index และ cursor เวลา/UUID สำหรับ bounded traversal ที่ผ่าน branch/row ที่ติด lock แล้ววนกลับ โดยเขียน cursor ครั้งเดียวต่อ batch สร้างผลขั้นต่ำและลบรายละเอียดใน transaction เดียวกับ worker เดิม RLS ซ่อน terminal ที่พ้นระยะทันที ข้อยกเว้น cash-count movement guard จำกัดเฉพาะ expired terminal DELETE โดย helper และต้องมีผลขั้นต่ำตรงกัน ส่วน pending และการเปลี่ยนข้อมูลเงินจริงยังถูกป้องกันตามเดิม

Route/types ไม่เปลี่ยน เพิ่มเพียงชื่อและคำอธิบายกลุ่มใน UI และปรับชื่อบิลรับซื้อครบสามสินค้า ผลตรวจและข้อจำกัดอยู่ใน [verification receipt](../rex-payment-cancel-retention-verification-20261204.md)

## Production release — 2026-12-05

Commit `217b59c5` ผ่าน CI ทั้งสอง gates และ Vercel Production READY ก่อน apply migration เดียวบน Cloud หลัง backup/restore rehearsal ผ่านแล้ว คง policy 10 วันและ cron เดิม ฟังก์ชันทั้งหกตรงกับชุด rehearsal, manager-role overview/status อ่านได้ 14 กลุ่ม และ hashes ของข้อมูลธุรกิจ/Auth 12 ตารางคงเดิม ไม่มีคำขอที่สิ้นสุดแล้วหรือเข้าเกณฑ์ล้างใน production จึงไม่อ้างว่าได้ทดสอบลบ/replay ข้อมูลจริง ดู release evidence ใน verification receipt เดียวกัน
