# กลุ่มตั้งค่าสาขา — Business Logic/Route scrutiny รอบ 2

## ขอบเขต

ตรวจต่อจากผลรอบแรกใน `branch-settings-groups-scrutiny-20261225.md` โดยไล่ editor → command parser/hook → admin Route → RPC → membership/projections/history/receipt → recovery/cache และตรวจ legacy writers, inactive members, revision conflicts, permission revoke, no-op และ transaction rollback

ใช้โครงสร้างและ UI เดิม แก้ที่ขอบเขตการรับ/ตรวจ requestId ซึ่งเป็นจุดเล็กที่สุดที่แก้ปัญหาได้ ไม่เพิ่ม queue, cache หรือระบบบันทึกใหม่

## Dead Code ที่ลบออก

ไม่พบเพิ่มจากรอบแรก ตรวจ TypeScript ด้วย `--noUnusedLocals --noUnusedParameters` ผ่าน ทั้งนี้การลบ SQL declaration และถอด export ภายในจากรอบแรกยังอยู่ใน working tree ตามเดิม

## บั๊กที่ได้รับการแก้ไข

### requestId แบบ UUID ตัวใหญ่ทำให้ Route รายงาน 503 หลัง commit สำเร็จ

`parseGroupCommand` ยอมรับ UUID ตัวใหญ่และคงข้อความเดิม แต่ PostgreSQL คืน `receipt.requestId` เป็นตัวเล็ก Route เทียบ string ตรง ๆ จึงปฏิเสธ receipt ของคำสั่งเดียวกัน ทั้ง POST และ GET ตรวจผลได้ 503 แม้บันทึกสำเร็จแล้ว การลองคำสั่งเดิมก็ยังได้ 503

หลักฐานก่อนแก้:

- Regression Route ล้มด้วย expected 200 / actual 503
- Node Inspector breakpoint ก่อนตรวจ receipt แสดง `commandId` ตัวใหญ่, `receiptId` ตัวเล็ก และ equality=false
- Integration ใช้ Route/SQL จริงในฐานทดสอบแยก ยืนยันว่ากลุ่มถูกสร้างหนึ่งกลุ่มแล้ว แต่ POST, GET รหัสตัวใหญ่ และ retry ได้ 503
- GET รหัสเดียวกันแบบตัวเล็กได้ 200 ส่วนคำสั่งคนละ UUID ถูกปฏิเสธตามเดิม จึงแยกจากปัญหา validation, permission หรือ transaction ไม่สำเร็จได้

แก้ให้ `parseGroupCommand` คืน requestId ตัวเล็ก และ canonicalize requestId ของ GET ก่อนเรียก RPC/ตรวจ receipt ยังคงตรวจ identity และ idempotency เดิมทั้งหมด ไม่เปลี่ยน SQL

ตำแหน่ง: `src/lib/lanflow/branch-settings-groups.ts`, `src/app/api/lanflow/admin/branch-settings-groups/route.ts`

ผลหลังแก้:

- Route/parser 14 tests ผ่าน รวมคำสั่งตัวใหญ่และ rejection เมื่อ UUID เป็นคนละรหัส
- UI/Route/SQL integration 10 tests ผ่าน รวม save/lookup/retry ตัวใหญ่ที่ต้องได้ 200 และสร้างกลุ่มเพียงครั้งเดียว
- Database/concurrency 6 tests ผ่าน
- Strict noUnused ผ่าน ไม่พบ Dead Code เพิ่ม
- `npm run verify` ผ่าน: 2,953 tests/ข้ามเดิม 2, lint/typecheck/source-size/import-direction/auth-outage/build/PWA/SW/bundle; first load 318.1/323.0 kB หลักฐาน `scrutiny-round2-verify.log`

หลักฐาน: ignored `output/branch-settings-plan/scrutiny-round2-{route,browser,db}-green.log`, `scrutiny-round2-debug.log`, `scrutiny-round2-unused.log` และ `scrutiny-round2-ledger.md`

## สถานะ

สถานะขณะจบรอบตรวจเป็นการแก้และทดสอบในเครื่องครบแล้ว ยังไม่ได้ commit/push/deploy ผลเผยแพร่ภายหลังตามคำสั่งผู้ใช้อยู่ใน `branch-settings-groups-verification.md` ผลรอบตรวจบันทึกใน vault codingDO ที่ atomic note กลุ่มตั้งค่าสาขา, Core Brain และ Daily เดิมโดยแยกจากประวัติ release ก่อนหน้า
