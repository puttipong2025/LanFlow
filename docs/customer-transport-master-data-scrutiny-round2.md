# Master data — Business Logic/Route scrutiny round 2, 2026-12-08

เป้าหมาย: การแก้ไขรายชื่อทั้งสองประเภทต้องไม่ทับการเปลี่ยนแปลงที่เกิดหลังเปิดฟอร์ม และการกู้ผลคำสั่งเดิมต้องไม่สร้างผลซ้ำ

ขอบเขต: form → customer/transport hooks → public save RPC → private save wrapper → parent/child write → acknowledgement/replay และ Route มอบสิทธิ์ที่เรียกใช้ capability เดียวกัน

## แนวทางที่เล็กที่สุด

ใช้ revision_no และ private.master_data_commands เดิมต่อ เพิ่ม requestId ของฟอร์มแก้ไขและ guard ที่ save wrapper ไม่เพิ่ม table/service/ระบบ queue ใหม่

## Findings ที่แก้แล้ว

1. **Stale edit ทับข้อมูลใหม่ได้** — save wrapper เดิมล็อกแถวแต่ไม่ตรวจ revision ที่ฟอร์มอ่านมา สอง editor จึงเขียนทับกันตามลำดับที่เข้าถึง lock เพิ่ม expectedRevisionNo ที่บังคับส่งสำหรับ update และปฏิเสธ version เก่าด้วย 40001 ก่อนเปลี่ยน parent/child
2. **Retry update เขียนซ้ำได้** — receipts เดิมครอบคลุม create/move เท่านั้น การ retry edit เพิ่ม revision และแทน child rows อีกรอบ ใช้ requestId คงที่ต่อการเปิดฟอร์ม เก็บ edit receipt ในตารางเดิม และคืนผลคำสั่งเดิมก่อนตรวจ revision ล่าสุดโดยตรวจสิทธิ์ซ้ำเสมอ
3. **Hook ยอมรับ acknowledgement ผิดรายชื่อ** — update hook เรียก masterResult โดยไม่ส่ง expected ID ทำให้ UUID ของรายชื่ออื่นผ่านการตรวจ เพิ่ม expected ID สำหรับ update ทั้งสองโมดูล

อ้างอิง: `supabase/migrations/20261208030000_master_data_edit_revision_and_replay.sql`, `src/hooks/useCustomers.ts`, `src/hooks/useTransportStaffs.ts`, `src/components/master-data/CustomerModal.tsx`, `src/components/master-data/TransportModal.tsx`, `src/lib/master-data.ts`

## Dead code

- Strict TypeScript noUnusedLocals/noUnusedParameters ผ่าน ไม่พบ unused function/variable/import เพิ่มเติมในขอบเขตนี้
- ยกเลิกการบวก revision ฝั่งฟอร์มที่ไม่ใช่ version จริงของฐานข้อมูล เปลี่ยนเป็นส่ง revision ที่อ่านมาให้ DB ตรวจ โดย DB เป็นผู้เพิ่ม revision หลังบันทึกจริง
- ไม่มีการลบ exported helper ที่มีผู้เรียก และไม่ล้างโค้ดนอกขอบเขตงาน

## Repro และ ledger

| Run | ผลและข้อสรุป |
| --- | --- |
| E1 SQL ก่อนแก้ | 6 fail/4 controls ผ่าน: edit ครั้งแรกสำเร็จ แต่ retry เพิ่ม revision ซ้ำ และ stale edit ทับชื่อใหม่ ทั้ง customer/transport |
| E2 Hook ก่อนแก้ | 4 fail: update รับ ID อื่นและไม่ส่ง expected revision/edit identity |
| E3 Debugger | Node Inspector ที่ update hook ยืนยัน requested ID ต่างจาก returned ID แต่ยังคืนผลสำเร็จก่อนแก้ หลังเพิ่ม expected ID เคสเดียวกันถูกปฏิเสธ |
| E4 SQL หลังแก้ | SQL เดิม42+6 และ edit replay14 ผ่าน รวมปฏิเสธ omitted revision กับ request ID ที่เปลี่ยน payload |
| E5 Concurrent | actual DB3 suites ผ่าน: create/move เดิม และ editor race แต่ละประเภท ผู้ชนะ1/ผู้แพ้40001, retry5ครั้งไม่เพิ่ม revision, replay หลังมี edit ใหม่ไม่ทับค่าล่าสุด และถอนสิทธิ์แล้ว replay ไม่ได้ |
| E6 Browser | 21 tests ผ่าน รวม edit timeout/retry ทั้งสองโมดูล ส่ง requestId/expectedRevisionNo เดิม และ regression ลบ/ย้าย/สิทธิ์/Route/ข้อมูลสวน |
| E7 Fresh schema | Reset stack ทดสอบแยกครบ500 migrations ถึง20261208030000, SQL62/concurrency3 และ DB lint ผ่าน อัปเดต supabase-schema.sql แล้ว |

สมมติฐานที่หักล้าง: DB write เสียทั้งหมด (first-write controls ผ่าน), row lock ป้องกัน stale edit อยู่แล้ว (สองคำสั่งเรียงกันยังทับข้อมูล), receipt ครอบคลุม update อยู่แล้ว (retry เพิ่ม revision), UUID validator เทียบกับ requested ID อยู่แล้ว (debugger/negative tests ยืนยันว่าก่อนแก้ไม่เทียบ)

PL/pgSQL debugger ไม่เชื่อมกับ harness นี้ จึงใช้ statement trace/transaction tests สำหรับ SQL; Node Inspector ใช้ตรวจจุด acknowledgement ฝั่ง hook Diagnostics และ source probe อยู่ใน ignored `output/master-data/scrutiny-round2/`

## Contract เพิ่มเติม

- Create ยังใช้ idempotencyKey เดิม Update ต้องส่ง requestId ใหม่ต่อฟอร์มและ expectedRevisionNo ที่อ่านจาก DB ไม่ใช้ create key ซ้ำเป็น edit identity
- ล็อก request identity ก่อนแถวต้นทางให้ตรงลำดับกับ move คำสั่งซ้ำ payload เดิมคืน receipt เดิมโดยไม่เขียนใหม่ ส่วน payload เปลี่ยนใช้ key เดิมไม่ได้
- Receipt ใหม่เก็บ locationId/revisionNo ของผลคำสั่งด้วย ตรวจ active actor และ capability ของสาขาเดิมก่อนคืนผล ไม่ใช้ receipt ข้ามผู้ใช้
- การ replay ที่บันทึกแล้วคืนผลเดิมได้แม้มีคำสั่งใหม่ตามหลัง โดยไม่เขียนทับข้อมูลปัจจุบัน
- Browser เก็บ snapshot เดิมเมื่อผลคลุมเครือ และ hook ตรวจ ID ของผลแก้ไขให้ตรงกับต้นทางก่อนปิดหน้าต่าง

## Verification

- Focused isolated: `master-data-round2.spec.ts`, `master-data.spec.ts`, `master-data-scrutiny.spec.ts` รวม19ผ่าน
- SQL3 suites รวม62 assertions และ actual DB concurrency3ผ่านหลัง reset
- Browser/HTTP21ผ่าน; strict unused ผ่าน; DB lint ไม่มี schema error
- npm run verify exit0: isolated2,255passed/2existing skips, lint/types/size/import/auth-outage/production build/SW/bundle ผ่าน
- ใช้เฉพาะ lanflow-rex-retention-test (DB55732/API55731) ไม่ apply Local หลัก/Cloud ไม่ commit/push/deploy

Verdict: ship (isolated verification) — revision guard และ edit receipts ป้องกันข้อมูลถูกทับหรือเขียนซ้ำ และผลบันทึกต้องตรงกับ requested ID; ทุกชุดตรวจที่เกี่ยวข้องผ่าน
