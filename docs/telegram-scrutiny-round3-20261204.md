# Telegram scrutiny รอบสาม — 2026-12-04

## Intent และทางเลือกที่เล็กที่สุด

ยืนยันว่า Telegram ใช้เกณฑ์กลุ่มเงิน ส่งเฉพาะข้อมูลพร้อม และควบคุมสิทธิ์ของตัวส่งผ่านการเปลี่ยนตารางเวลา/การปิดใช้งานได้ โดยไม่เพิ่มระบบส่งหรือแก้โค้ดผลิตภัณฑ์เมื่อไม่พบข้อผิดพลาดใหม่

## เส้นทางที่ตรวจ

- `TelegramBadgeConfigModal` → config GET/PUT → `requireSystemManager` → save/get RPC → singleton/Vault
- test POST → service-role credentials → Telegram fetch/ack → ผลส่งทั่วไป ไม่มีการอ่านยอดธุรกิจ
- Cron → dispatch secret → claim row lock → current pending slot → cash aggregate → formatter → send/ack → complete/retry → config status
- schedule change/disable → clear claim/retry/pending → reject old owner's completion
- `private.telegram_badge_latest_slot()` → Bangkok day/window/start-aligned slots; recovery at 5-minute ownership boundary

## Experiment ledger

| Run | สิ่งที่ตรวจ | ผล | ข้อสรุป |
| --- | --- | --- | --- |
| R1 | เพิ่ม `supabase/tests/telegram_dispatch_state_test.sql`: เวลา Bangkok แบบ pin, ก่อนเริ่ม/หลังจบ, เปลี่ยนตารางระหว่างส่ง, ปิดระหว่างส่ง, ตัวส่งเก่าบันทึกผล, กู้ ณ 5 นาทีพอดี | ใหม่ 13/13 ผ่านตั้งแต่ครั้งแรก | ไม่พบบั๊กเพิ่มใน state transitions ที่ตรวจ |
| R2 | SQL ใหม่ + recovery/cash/shared threshold เดิม | 4 ไฟล์ 75 assertions ผ่าน | การป้องกัน claim และการเตือนกลุ่มเงินทำงานร่วมกัน |
| R3 | Route/formatter/Edge/evidence-removal regression | 61/61 ผ่าน | auth/error boundary, malformed input, credentials privacy และ partial-send failure ไม่พบ regression |
| R4 | Edge strict TypeScript + noUnused ด้วย Supabase types จริงและ Deno runtime declaration | 0 diagnostics | Edge ที่ tsconfig หลัก exclude ไม่มี unused/type error ในไฟล์ที่ตรวจ |

## Dead Code และผลตัดสิน

ไม่พบ Dead Code เพิ่มจาก call-site trace ใน Business Logic/Route ของ Telegram ไม่ลบ export/import ที่มีผู้ใช้จริง ชื่อ RPC/endpoint เดิมที่มี badge ยังมีผู้เรียกและใช้รักษาการติดตั้งเดิม ไม่ใช่โค้ดตาย

ไม่พบบั๊กใหม่ที่ทำซ้ำได้ในรอบนี้ จึงเพิ่มเฉพาะ SQL regression และเอกสาร ไม่มีการแก้ source code ผลใน local ไม่ได้ยืนยันว่าสภาพ Cloud เปลี่ยนแล้ว

ข้อจำกัดเดิม: retry ยังอาจส่งซ้ำได้ถ้า Telegram รับแล้ว worker หยุดก่อน complete; ไม่เพิ่ม exactly-once delivery และไม่ใช้ผลทดสอบเฉพาะนี้อ้างว่าปัญหา SQL/typecheck นอก Telegram จากงานอื่นถูกแก้แล้ว


## ผลปิดรอบ

- Strict type/unused สำหรับ Telegram ใน tsconfig หลัก: 0 diagnostics; Edge แยก: 0 diagnostics; workspace ส่วนอื่นมี diagnostic 1 บรรทัด จึงไม่อ้างว่าทั้ง workspace สะอาด
- SQL 75/75, isolated Route/Edge regression 61/61 และ whitespace checks ผ่าน
- อัปเดตโน้ต Telegram และ Core Brain ผ่าน atomic helper พร้อมตรวจ checksum
- Verdict: ship เฉพาะขอบเขต Telegram ที่ตรวจ ไม่พบปัญหาใหม่จากรอบนี้; ผลนี้ไม่ใช่การอนุมัติ rollout ทั้ง workspace และไม่ได้ deploy Cloud
