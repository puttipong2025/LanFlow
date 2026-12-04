# Telegram scrutiny รอบสอง — 2026-12-04

## Intent / ทางเลือกที่เล็กที่สุด

ตรวจให้การเตือนเงินต่ำกู้ตัวส่งที่หยุดทำงานกลางทางได้ โดยใช้ claim/retry และ row lock เดิม แก้เงื่อนไขเลือก pending slot ที่เดิมตกหล่น แทนการเพิ่ม scheduler หรือ worker ชุดใหม่

## Trace

Cron → Edge secret guard → claim RPC → lock settings → ตัดสิทธิ์ที่ยังอายุไม่ถึง 5 นาที → เลือก slot → fetch cash data → Telegram → complete(sent/failed) → ตั้ง retry หาก failed

ถ้า process หยุดก่อน complete จะเหลือ pending_slot_at/claim_token/claimed_at แต่ retry_at=null และ initial_attempt_at=null เมื่อสิทธิ์หมดอายุ RPC เดิมตรวจทุกเงื่อนไขแล้วลง not_due เพราะเลือก pending slot ได้เฉพาะเมื่อมี retry_at ดังนั้นสัญญากู้หลัง 5 นาทีไม่เป็นจริงในวันเดียวกัน

## สมมติฐานและการหักล้าง

1. เงื่อนไขเลือก slot ขาดทางกู้ claim หมดอายุที่ยังไม่มี retry
2. เวลาอยู่ผิดช่วงส่ง ทำให้ RPC ปฏิเสธ (หักล้างด้วย fresh claim control และ due retry ใน transaction เดียวกัน)
3. สิทธิ์ service role หรือการ lock ผิด (หักล้างด้วย due retry กู้สำเร็จ)
4. เส้นทาง Edge เป็นผู้หยุดส่ง (ทดสอบ SQL โดยไม่เรียก Edge จึงแยกออก)

PostgreSQL local ไม่มี debugger extension จึง trace pg_get_functiondef จากฐานข้อมูลจริงเทียบกับ migration แล้วปรับสถานะใน transaction ทดสอบ ไม่แก้ข้อมูลธุรกิจถาวรหรือเรียกเครือข่าย

## Experiment ledger

| Run | การทดลอง | ผล | ความหมาย |
| --- | --- | --- | --- |
| R1 | `telegram_claim_recovery_test.sql` จำลอง live claim 4 นาที แล้ว stale 6 นาทีที่ยังไม่บันทึก retry | ก่อนแก้ผ่าน 1/5, fail 4 | pending slot กู้ไม่ได้และเจ้าของไม่เปลี่ยน |
| R2 | เพิ่ม control stale claim ที่มี retry ถึงเวลา และ reset เฉพาะ retry_at=null | ก่อนแก้ผ่าน 2/6, fail 4 | ช่วงเวลา/สิทธิ์ถูกต้อง ปัญหาคือทางเลือก stale-without-retry |
| R3 | apply forward migration local แล้วเพิ่ม future-retry/disabled/old-owner controls | SQL ที่เกี่ยวข้อง 3 ไฟล์ 62 assertions ผ่าน (recovery 9 ข้อ) | กู้ claim เก่าได้ รักษา slot และกันเจ้าของเดิม complete; ไม่ข้าม retry ในอนาคตหรือสวิตช์ปิด |
| R4 | เพิ่ม non-JSON/null response, malformed aggregate, second-message failure พร้อม regression Route เดิม | 61/61 ผ่าน | error boundary ปิดรอบ failed และหยุด side effect ถัดไปถูกต้อง ไม่จำเป็นต้องแก้ Route |
| R5 | strict TypeScript unused + call-site trace | Telegram 0 diagnostics | ไม่พบ Dead Code เพิ่มใน Telegram; diagnostics ส่วนอื่นใน workspace ไม่ใช่หลักฐานว่า Telegram มี unused |

## การแก้

เพิ่ม forward migration `20261204020000_telegram_stale_claim_recovery.sql` เลือก pending slot เดิมเมื่อ claim หมดอายุ 5 นาทีและไม่มี retry ที่บันทึกไว้ โดย fresh claim/outside-window/disabled/กำหนด retry เดิมยังใช้กติกาเดิม และเปลี่ยน token ผ่าน row lock เดิมเพื่อกันคำขอพร้อมกัน

## ขอบเขต

ไม่เปลี่ยน config/test Route หรือสัญญาข้อความโดยไม่มีปัญหาที่ทำซ้ำได้ ไม่เปลี่ยน migration ที่ใช้แล้ว ไม่เพิ่มระบบ exactly-once บน Telegram API; หากส่งถึง Telegram แล้ว worker หยุดก่อนบันทึกผล การกู้ยังอาจส่งซ้ำตามสัญญา retry เดิม


## ผลปิดรอบ

- SQL 62/62 และ isolated regression 61/61 ผ่าน; lint และ diff whitespace ผ่าน ไม่มี Dead Code เพิ่มใน Telegram
- Typecheck รวมยังไม่ผ่าน: diagnostics อยู่ใน export-vehicle-weigh-bills/rubber-exports Route, BranchPurchaseSummary และ usePurchasePendingApprovalCounts ที่กำลังเปลี่ยนชนิดสินค้า dried_cassava นอกขอบเขต Telegram จึงไม่ได้แก้ร่วมในรอบนี้
- Apply migration local และอัปเดต `supabase-schema.sql` แล้ว ไม่ deploy/commit/push หรือส่งข้อความจริง
- Vault: อัปเดต `50_Wiki/LanFlow/LanFlow_Telegram_Cash_Alerts.md` กับ `40_Brain/LanFlow_Core_Brain.md` ผ่าน atomic helper ตรวจ SHA-256 และ backlinks แล้ว
- Verdict: fix-then-ship สำหรับทั้ง workspace เพราะ typecheck รวมยังไม่ผ่าน; บั๊กกู้ Telegram ที่ทำซ้ำได้ในรอบนี้แก้และผ่านการตรวจแล้ว
