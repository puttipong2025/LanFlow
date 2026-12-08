# Master data — Business Logic/Route scrutiny 2026-12-08

ขอบเขต: ลูกค้าและขนส่ง/พนักงานที่พัฒนาใน chat นี้ ตั้งแต่ form/hook/permission Route ไปถึง save/move/delete SQL และเส้นทางเรียกเดิมที่เกี่ยวข้อง ไม่ใช่การตรวจ repository ทุกโมดูล

เป้าหมาย: ไม่ให้คำสั่งจัดการรายชื่อทำข้อมูลหาย คืนรายการที่ลบแล้ว หรือรั่วรายละเอียดระบบเมื่อ Route ล้มเหลว

## แนวทางที่เล็กที่สุด

ใช้ bounded UTF-8 body helper เดิมและ RPC เดิมต่อ เพิ่ม forward migration เฉพาะ guard/การสร้าง target identity ไม่เพิ่ม service หรือ receipt table ใหม่

## Findings ที่แก้แล้ว

1. Route มอบสิทธิ์ตอบข้อความ database error ดิบและปล่อย thrown transport errors หลุดออกไป: เพิ่ม JSON error boundary, ข้อความไทยที่ไม่เปิดเผย diagnostics, no-store และ bounded UTF-8 body 1 KiB โดยตรวจสิทธิ์ก่อนอ่าน body แยก parse คำขอที่ผิดเป็น 400 ออกจาก JSON decode failure ของ upstream ที่ต้องเป็น 503
2. ฟอร์มแก้ไขเก่าทำให้ transport ที่ soft-delete แล้วกลับเป็น active: save wrapper ตรวจสถานะต้นทางหลังล็อก/ตรวจสิทธิ์แล้ว ปฏิเสธรายการที่ไม่ active ด้วย P0002
3. Target identity ของ move ใช้ request key เพียงอย่างเดียว ทำให้ชนข้ามผู้ใช้ และเมื่อ key ยาว 200 ตัวอักษร prefix ภายในทำให้ยาวเกินเพดาน: ใช้ hash ของ actor + key เป็น internal target key ขนาดคงที่ พร้อมปฏิเสธ key ว่าง
4. ฟอร์มลูกค้ากรองแถวสวนที่มีเฉพาะเลขบัตรทิ้ง: รวม cardNumber ในเงื่อนไขแถวที่มีข้อมูลก่อน validate/ส่ง payload
5. ที่อยู่สวน legacy เป็น null แต่ฟอร์มเรียก trim: normalize เป็นสตริงว่างใน mapper ก่อนเข้า form state

อ้างอิงหลังแก้: `src/app/api/lanflow/admin/users/[id]/master-data-access/route.ts`, `supabase/migrations/20261208020000_master_data_deleted_and_move_identity_guards.sql`, `src/components/master-data/CustomerModal.tsx:113`, `src/hooks/useCustomers.ts:60`

## Dead code และ query ซ้ำ

- TypeScript `--noUnusedLocals --noUnusedParameters` ผ่านทั้งก่อน/หลัง ไม่พบ unused function/variable/import เพิ่มในขอบเขตนี้ Exported helpers ตรวจ call sites แล้วมีผู้ใช้จริง
- ตัด query อ่าน legacy_member_id ซ้ำออกจาก save wrapper โดยใช้ข้อมูล v_row ที่อ่านและล็อกไว้แล้ว ไม่ลบ migration เก่าหรือเปลี่ยนประวัติที่ apply แล้ว

## Debug ledger

| Run | ผล/สิ่งที่หักล้าง |
| --- | --- |
| S1 Route ก่อนแก้ | 4 fail / 2 controls pass: diagnostics leak, throw หลุด, body ใหญ่และ UTF-8 เสียถึง RPC; malformed ID/authorization และ valid request controls ผ่าน |
| S2 Debugger | Node Inspector breakpoint ที่แขนง error ของ Route ยืนยัน HTTP500 ตอบ fake private diagnostic ตรง ไม่ใช่การรั่วจาก auth/middleware |
| S3 SQL ก่อนแก้ | 5 fail / 1 control pass: stale edit คืนแถว deleted, long key fail, actor-two same-key fail; actor-one normal move ผ่าน ตัดสมมติฐาน move เสียทั้งหมด |
| S4 หลัง guard/identity | SQL6 ผ่าน และ Route+Business isolated14 ผ่าน โดยใช้เคสเดิมก่อนแก้ซ้ำ |
| S5 Farm ก่อนแก้ | Browser2 fail: card-only payload กลายเป็น farms=[] และ null address ทำให้ dialog ไม่จบ Source trace ตรง filter/trim; ไม่ใช่ DB ไม่บันทึกเพราะ payload หายก่อน RPC |
| S6 Farm หลังแก้ | Browser19 ผ่าน รวม card-only valid, card length invalid และ nullable address พร้อม regression เดิม |
| S7 Fresh schema | reset แยกถึง migration20261208020000, SQL42+6 และ DB concurrency1 ผ่าน; DB lint ไม่มี schema error |
| S8 Error classification | Repro upstream SyntaxError ต้อง503แต่ได้400 เมื่อทดสอบด้วย JSON/SyntaxError realm เดียวกับ handler; แยก parse request ออกจาก outer catch แล้ว upstream503/client400 ผ่าน รวม Route+Business15 |

สมมติฐานที่ตรวจ: Route ส่ง error ดิบเทียบกับ auth ทำ error; save wrapper ไม่ตรวจ deleted เทียบกับ actor ไม่มีสิทธิ์; request key ไม่แยก actor เทียบกับ move ล้มเหลวทุกคำสั่ง; farm filter ตัดแถวเทียบกับ backend ทิ้งข้อมูล ใช้ controls ที่ยังผ่านและ source/debugger trace ตัดเหตุอื่นก่อนแก้

SQL ไม่มี PL/pgSQL debugger ที่เชื่อมกับ test harness นี้ จึง trace statement/stack และทดสอบ transaction rollback บน disposable DB แทน ไม่มีการ instrument หรือเปลี่ยนฐาน Production

## Verification และขอบเขตข้อมูล

- `npx.cmd tsc --noEmit --noUnusedLocals --noUnusedParameters` exit0
- `npx.cmd playwright test --config=playwright.isolated.config.ts tests/master-data-scrutiny.spec.ts tests/master-data.spec.ts` 15 passed
- `npx.cmd playwright test --config=playwright.master-data.config.ts` 19 passed
- SQL `master_data_commands_test.sql` 42 assertions และ `master_data_scrutiny_test.sql` 6 assertions ผ่านหลัง reset
- actual DB concurrency 1 suite ผ่าน
- DB reset/lint/dump ใช้ `lanflow-rex-retention-test` พอร์ต55732/55731 เท่านั้น อัปเดต supabase-schema.sql แล้ว ไม่ apply Local หลักหรือ Cloud
- `npm run verify` exit0: isolated2,251passed/2existing skips, lint/types/source-size/import/auth-outage/production build/SW/bundle ผ่าน
- Diagnostics ที่ไม่มีข้อมูลจริงอยู่ใน ignored `output/master-data/scrutiny/`

Verdict: ship (isolated verification) — ปิดเคสที่ทำซ้ำได้ทั้งหมดและ regression ผ่าน ไม่พบ blocker เพิ่มในขอบเขตที่ตรวจ ไม่มี commit/push/deploy จากงานตรวจนี้
