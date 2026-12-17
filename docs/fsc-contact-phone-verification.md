# เบอร์ติดต่อ FSC — 17 ธันวาคม 2569

## ผลงาน

สร้าง FSC ใหม่, OCR ที่เลือก FSC และเปลี่ยนบิลปกติเป็น FSC: เลือกเอกสารต่างข้ออย่างน้อย 2 ข้อ แล้วกรอกเบอร์ 0–9 ครบ 10 หลักก่อนเปิดฟอร์ม นโยบายราคาและสูตรต้องพร้อมทั้งตอนยืนยันหน้ากรอกและตอนเข้าฟอร์ม ย้อนกลับได้โดยคงเอกสารและเบอร์ไว้ ใช้ `FscBillChoice` และ `ModalShell` เดิม ไม่มี Route หรือตารางใหม่

ชื่อยังกรอก/เลือกได้ตามเดิม เก็บเบอร์เป็น optional string `purchase_fsc.contactPhone` เพื่อรักษาศูนย์ด้านหน้า แสดงเบอร์ใต้ชื่อในตาราง ช่องอ่านอย่างเดียวในฟอร์ม และรายละเอียดร่างซิงก์ไม่สำเร็จ PDF ใช้ชื่อตามที่บันทึกและไม่ใส่เบอร์

บิล FSC เดิมเปิดแก้โดยตรง ใช้ snapshot เดิมรวมเบอร์ แก้น้ำหนัก/รายการหักแล้วคำนวณตามราคาเดิม บิลเก่าที่ไม่มี key ยังคงไม่มี key ร่าง FSC ที่ถูกปฏิเสธและยืนยันว่าไม่เคยรับงานจึงกลับตรวจเอกสาร/เบอร์ได้

## Scrutinize

ทางเลือกที่เล็กที่สุดคือเพิ่มข้อมูลใน JSONB และใช้หน้าต่าง/เส้นทางส่งข้อมูลเดิม จึงไม่แยกบริการหรือเพิ่มคอลัมน์

- `src/components/rubber-bills/FscBillChoice.tsx`: ตรวจเอกสาร ราคา และเบอร์ก่อนเรียก callback รวมการกด Enter; ปุ่มย้อนกลับไม่ตัดคำ
- `src/components/rubber-bills/RubberBillModal.tsx`: ตรวจเงื่อนไขซ้ำก่อนสร้าง snapshot; `correctUnsubmittedFsc` จำกัดการเลือกใหม่เฉพาะร่างที่ยังไม่รับงาน
- `src/lib/rubber-bills/fsc-purchase.ts`: parser คืนเบอร์เมื่อถูกต้อง แต่ปฏิเสธ null, ตัวเลข, ความยาวผิด, ช่องว่าง, อักษร และ LF; ไม่เติม key ให้บิลเก่า
- `submission.ts` → Route ปกติ/คิว → RPC → `map-feed-row.ts`/`local-feed.ts`: ส่ง JSONB ทั้งก้อนตามเส้นทางเดิม ทั้งสอง Route ใช้ parser ร่วม จึงตรวจเบอร์ก่อน RPC โดยไม่เพิ่ม endpoint
- `supabase/migrations/20261217016000_fsc_contact_phone.sql`: ตรวจชนิด/ความยาว/รูปแบบเมื่อมี key; คงการตรวจสิทธิ์สาขา ราคา และ `FSC_SNAPSHOT_IMMUTABLE` เดิม ไม่มี backfill หรือแก้ข้อมูลธุรกิจ
- `src/components/rubber-bills/bill-display.ts`: model/HTML ใช้ชื่อเท่านั้น ทดสอบด้วย snapshot ที่มีเบอร์แล้วว่าไม่รั่วไปใบพิมพ์

ไม่พบ blocker เพิ่มในเส้นทางที่ตรวจ ไม่พบ unused จากงานนี้ คำตัดสิน: เผยแพร่ได้ โดยคงรายการตรวจรับอุปกรณ์จริงไว้

## หลักฐาน

- `npm run verify`: ผ่าน lint/types/source-size/import-direction/auth-outage, isolated **2,494 ผ่าน / ข้ามเดิม 2**, build, SW และ bundle budget (318.0/320.0 kB)
- Targeted `tests/fsc-purchase.spec.ts` + `tests/fsc-purchase-interaction.spec.ts`: 21 ผ่าน
- `py scripts/test-fsc-purchase-db.py --database lanflow_fsc_test_phone_20261217`: SQL **75 ข้อ** (18 ตั้งค่า + 39 FSC + 18 promotion) ผ่านในฐานแยก รวมไม่มี key, ข้อมูลผิดชนิด, ส่งซ้ำ, อ่านกลับ และ snapshot แก้ไม่ได้
- `node scripts/verify-fsc-browser.mjs`: React/DOM จริงที่ความกว้าง 600/601/640/800 ไม่พบข้อความล้น; ตรวจเอกสาร 0/1/2/4, เบอร์ผิด/ถูก, ย้อนกลับ, price loading/error/retry, Enter, focus และ Escape; สร้าง PDF 4 แบบด้วย pipeline เดิม
- หลักฐานอยู่ใน ignored `output/fsc-verification/phone-*.log`, `phone-*.png` และ `receipt-*.pdf`

## บันทึกทดลองตาม debug-mantra

1. เบราว์เซอร์แรกเติม LF ใน input tel แล้วค่าใน DOM ไม่มี LF เพราะ native control ตัดอักขระขึ้นบรรทัดใหม่ ไม่ใช่ parser รับ LF: ใช้ค่าที่ DOM รองรับใน UI test และยังทดสอบ raw LF ที่ parser/SQL
2. รันหลายขนาดแล้วพบผล callback รอบก่อนค้างใน harness: แยกตรวจ `window.choice` และ reset ก่อนแต่ละรอบ แก้เฉพาะตัวทดสอบ ไม่เปลี่ยน production flow
3. ภาพหน้ากรอก 600px พบคำย้อนกลับแตกบรรทัด: เส้นทาง flex ยอมให้ปุ่มหด จึงเพิ่ม shrink-0/whitespace-nowrap ตรวจภาพและเบราว์เซอร์ซ้ำผ่าน
4. CI บน Linux พบ test ใหม่ dynamic import แล้ว resolver หา alias ใน local-feed/map-feed-row ไม่ได้ แม้ Windows ผ่าน: ทำให้เกิดซ้ำบน node:22-bookworm-slim แบบ mount read-only ก่อนแก้; static import ในชุด feed เดิมผ่าน จึงเปลี่ยนเฉพาะสอง import ของ test เป็น static (ไม่เปลี่ยน production) ชุด FSC 21 ข้อผ่านบน Linux หลังแก้ หลักฐาน `phone-ci-repro-linux.log`, `phone-ci-disproof-linux.log`, `phone-ci-fixed-linux.log`

## การส่งงาน

ติดตั้ง migration `20261217016000` บน linked Supabase ก่อนส่งโค้ดแล้ว; dry-run หลังติดตั้งรายงาน `Remote database is up to date` CLI มี warning แคช pg-delta หา certificate ไม่พบ แต่คำสั่งติดตั้ง exit 0 และ postflight ยืนยันไม่มี migration ค้าง ดู `phone-db-push.log` และ `phone-release-postflight.log`

ติดตาม commit/CI/Vercel และสถานะล่าสุดใน vault `10_Daily/2026-12-17 1` ไม่อ้างการตรวจรับ Android 8.7 นิ้ว/แป้นพิมพ์มือถือหรือเครื่องพิมพ์จริง: เครื่องนี้ไม่พบ Android ผ่าน adb และไม่ได้ทดสอบเครื่องพิมพ์ใบเสร็จจริง
