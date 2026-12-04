# Telegram cash alerts

## ขอบเขตปัจจุบัน — 2026-12-04

Telegram ส่งเฉพาะรับ–จ่ายสุทธิสะสมของสาขาที่ต่ำกว่าเกณฑ์กลุ่มเงินเดียวกับการเตือนในแอป ไม่ส่งสรุปงานค้าง ยอดซื้อเฉลี่ย หรือสต็อกสินค้า แบบที่ผู้ใช้ยืนยันและเกณฑ์ตรวจรับอยู่ใน [telegram-simplification-design.md](telegram-simplification-design.md)

- อ่าน `cash_alert_groups` และ `cash_alert_group_locations` ผ่าน `get_telegram_cash_alerts()` ฝั่งเซิร์ฟเวอร์ เปรียบเทียบแต่ละสาขาแยกกัน
- ต้องเป็นสาขาเปิดใช้งาน อยู่ในกลุ่มเงิน และมีผลคำนวณ `dashboard_branch_snapshots` สถานะ `ready` พร้อมเวลาและยอดชนิดตัวเลข โดย `snapshot_version = source_version`
- ยอดต่ำกว่าเกณฑ์จึงเตือน ยอดเท่ากับหรือสูงกว่าไม่เตือน ไม่มีกลุ่มแล้วไม่มีเกณฑ์สำรองจากค่ารายสาขาเดิม
- ข้ามสาขาที่ข้อมูลไม่พร้อมหรือล้มเหลว และตรวจใหม่รอบถัดไป สาขาที่พร้อมยังส่งได้ตามปกติ
- รวมสาขาเข้าเงื่อนไขในห้องเดิม ข้อความมีชื่อสาขา ยอดปัจจุบัน เกณฑ์ขั้นต่ำ และเวลาผลคำนวณตาม Asia/Bangkok แบ่งเมื่อเกินขนาดข้อความ
- ส่งซ้ำได้ทุกรอบขณะยังต่ำ ไม่ส่งข้อความกลับสู่ปกติ และไม่เรียกส่งข้อความธุรกิจเมื่อไม่มีสาขาเข้าเงื่อนไข

## การตั้งค่าและสิทธิ์

- เหลือสวิตช์เปิดใช้ Bot Token แบบเขียนอย่างเดียว Chat ID เวลาเริ่ม/สิ้นสุด ระยะห่าง 10–240 นาที ปุ่มทดสอบ และผลล่าสุด
- เกณฑ์เงินและสมาชิกกลุ่มตั้งครั้งเดียวจากจัดการระบบ → การตั้งค่าแจ้งเตือน → เงินต่ำกว่าเกณฑ์
- Config/UI/API ใช้สิทธิ์ Super Admin หรือ System Manager เดิม ตัวอ่านผลรวมและ credentials ให้ service role เท่านั้น
- บันทึก Telegram ไม่อ่านหรือบันทึก Dashboard config พ่วงอีกแล้ว ไม่มี catalog หรือ enabledBadgeKeys ในสัญญา config ใหม่
- Token อยู่ใน Supabase Vault และไม่คืนผ่าน API ใช้ค่าเดิมเมื่อเว้นช่อง Token ว่าง

## รอบส่งและระบบเดิมที่ใช้ต่อ

Supabase Cron → `dispatch_telegram_badge_tick()` → Edge `telegram-badge-dispatch` → ตรวจ dispatch secret → `claim_telegram_badge_dispatch()` → `get_telegram_cash_alerts()` → จัดข้อความ/ส่ง → `complete_telegram_badge_dispatch(sent | no_items | failed)`

ใช้ singleton setting, cron, claim/retry/idempotency เดิม เปิดครั้งแรกหน่วง 10 นาที รอบปกติอิงเวลาเริ่มในวันเดียวกัน Retry ทุก 10 นาทีภายในช่วงเวลา และกู้ claim ที่ค้างตามสัญญาเดิม การปิดยังรักษา Token/Chat ID/ตารางเวลา ผลทดสอบเชื่อมต่อยังเป็นข้อความทั่วไปและไม่อ่านยอดเงิน

ชื่อ endpoint, singleton table, cron และ RPC จัดตารางที่มี `badge` ใช้ต่อเพื่อรักษาการติดตั้งเดิม ชื่อเหล่านี้ไม่ได้หมายความว่ายังส่ง Badge

## Migration และการนำขึ้นใช้งาน

Migration ใหม่: `20261204010000_telegram_cash_alerts_only.sql`

- เปลี่ยน config RPC ให้ไม่มีประเภทงานค้าง เพิ่ม service-role RPC เงินต่ำ และลบ aggregate งานค้าง/aggregate Dashboard ผสม/catalog/คอลัมน์เลือก Badge
- ไม่เปลี่ยน Token, destination, enabled, schedule หรือสถานะ claim/retry ของข้อมูลเดิม และไม่ลบตารางเกณฑ์ Dashboard ที่หน้าจอ Dashboard ยังใช้งาน
- ไม่แก้ประวัติ migration เก่า และไม่ใช้ DROP CASCADE
- ผลใน repository และ local ไม่ได้ยืนยันสถานะ Cloud

ก่อน rollout Cloud ให้จดสถานะเปิดใช้เดิมและปิดส่งชั่วคราว จากนั้นใช้ migration ใหม่และ deploy Edge/Web รุ่นนี้ร่วมกัน เพราะ Edge รุ่นเก่ายังเรียก RPC ที่ถูกลบ ทดสอบ generic message และตรวจสิทธิ์/ยอดกับกลุ่มเงิน แล้วเปิดกลับเฉพาะเมื่อเดิมเปิดอยู่ การเปิดกลับเริ่มรอบแรกหลัง 10 นาทีตามสัญญาเดิม เก็บ URL และ secrets เดิม ใช้ `configure_telegram_badge_dispatcher()` เมื่อเป็นการติดตั้งใหม่หรือ URL เปลี่ยนเท่านั้น

## หลักฐานและไฟล์

- แผน/ผลตรวจ: `docs/telegram-simplification-design.md`
- Schema: `supabase-schema.sql`; SQL: `supabase/tests/telegram_cash_alerts_test.sql`
- ตัวจัดข้อความ/ตัวส่ง: `supabase/functions/_shared/telegram-badge.ts`, `supabase/functions/telegram-badge-dispatch/index.ts`
- UI/API: `src/components/lanflow/TelegramBadgeConfigModal.tsx`, `src/app/api/lanflow/telegram-badge/{config,test}/route.ts`
- ทดสอบ: `tests/telegram-cash-alerts.spec.ts`, `tests/telegram-badge-route-response.spec.ts`, `tests/telegram-config-ui.spec.ts`
- สถาปัตยกรรมรอบส่งเดิม: `docs/adr/0012-supabase-scheduled-telegram-badge-digest.md`
