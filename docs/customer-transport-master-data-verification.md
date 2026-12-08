# ลูกค้าและขนส่ง/พนักงาน — verification 2026-12-08

ขอบเขต: สถานะบันทึก/ป้องกัน submit ซ้ำ สิทธิ์จัดการสองโมดูล การย้ายที่สูญเสียข้อมูลตามเงื่อนไข การยืนยันผลลบ การเรียงวันที่ และชื่อในตัวกรองสาขา

## Environment และขอบเขตข้อมูล

- SQL/reset/concurrency ใช้ `supabase_db_lanflow-rex-retention-test` (DB 55732/API 55731) มีการตรวจ project_id/port ก่อน reset ไม่ใช่ `supabase_db_webapp`
- Browser ใช้ actual components/hooks/styles ใน temporary Next fixture ที่พอร์ต 3023; stub เฉพาะ Supabase network boundary การทดสอบ HTTP anonymous/invalid session ใช้ handler จริง
- Local หลัก: ลูกค้า 723 ขนส่ง/พนักงาน 33 migration ล่าสุด `20261204080000` คงเดิม ไม่ได้ apply ฟีเจอร์ลงฐานนี้หรือ Cloud
- Production 7 สาขา: ตรวจอ่านอย่างเดียว ผู้ใช้ยืนยันให้คงสาขา/ประวัติและแก้เฉพาะชื่อในตัวกรอง อ่านกลับ active/remaining=7/7
- ไม่มี commit/push/deploy จากงานนี้ การปล่อยโค้ดต้อง apply migration ก่อนใช้ auth/profile query ที่อ่าน flag ใหม่

## Experiment ledger

| Run | ผลและสิ่งที่แยกออกได้ |
| --- | --- |
| R1 สิทธิ์เดิม | Repro ordinary Admin เรียก save RPC ได้ทั้งที่ยังไม่มี delegated capability: expected denial ล้มเหลว 1/1 |
| R2 Differential | ข้ามสาขาและ inactive actor ยังถูกปฏิเสธ 2/2 จึงตัดสมมติฐาน guard สาขา/สถานะเสียสำหรับเคสนี้ |
| R3 Guard ใหม่ | Repro R1 ผ่านหลังบังคับ capability ที่ write boundary และ revoke direct browser parent/child writes |
| R4 SQL CRUD | พบ dynamic EXECUTE ไม่อัปเดต FOUND; เปลี่ยนตรวจ JSON row โดยตรง แล้ว edit/move ผ่านชุดเดิม |
| R5 Receipt | เปลี่ยน receipt เป็น payload SHA-256 และผลขั้นต่ำ ไม่เก็บรายละเอียดสวน/บัญชีสำรองไว้ในคำสั่ง |
| R6 Concurrent driver | JSON bind แบบ infer เป็น jsonb ทำให้ string ถูก serialize ซ้ำ; probe ให้ string/object ต่างกันชัด แก้ test bind เป็น text::jsonb |
| R7 Browser | แก้ selector ให้ตรงปุ่มจริงและกำหนด accessible name ของ FSC; เพิ่มทดสอบปิด/Enter/error/retry |
| R8 Regression เดิม | เพิ่ม expected capability ใหม่=false ใน test สิทธิ์อนุมัติยาง เพื่อยืนยันว่าไม่ได้สิทธิ์จัดการข้อมูลหลักตามมาด้วย |
| R9 Precision | Repro sort ภายใน millisecond เดียวล้มเหลว; เก็บ PostgreSQL microseconds ใน comparator และเพิ่ม regression |
| R10 Negative UI | ทดสอบลบ/ย้ายถูก business FK ปฏิเสธทั้งสองโมดูล ต้องแสดงเหตุผลไทย คง dialog และไม่แจ้งสำเร็จ |
| R11 Fresh schema | ซ้อม reset ทุก migration ถึง `20261208010000` รวม 498 versions; SQL/concurrency ซ้ำผ่าน และ DB lint ไม่พบ error |

Diagnostics/receipts อยู่ใน ignored `output/master-data/` ไม่ใส่ credential หรือข้อมูล Production จริงลงเอกสารนี้

## คำสั่งและผลที่ยืนยันแล้ว

- `npx.cmd --yes supabase@2.118.0 db reset --local --no-seed --workdir <disposable-workdir>` ผ่าน; workdir ต้องเป็น `lanflow-rex-retention-integration` และยืนยัน project_id/port ก่อนเสมอ
- `npx.cmd --yes supabase@2.118.0 db lint --local --schema public,private --level error --workdir <disposable-workdir>` ผ่าน ไม่มี schema error
- `supabase/tests/master_data_commands_test.sql` ผ่าน 42 assertions ในฐานแยก ทุก fixture rollback
- ตั้ง `MASTER_DATA_TEST_DB_URL` เป็น stack ทดสอบที่พอร์ต 55632 หรือ 55732 แล้วรัน `npx.cmd playwright test --config=playwright.database.config.ts tests/master-data-concurrency.spec.ts` ผ่าน 1 suite รวม create/move/retry และ FK contention
- `npx.cmd playwright test --config=playwright.master-data.config.ts` ผ่าน 16 tests รวม actual HTTP authorization, permission controls, sorting, branch labels, save locking/retry, deletion/move denial และ mobile/focus
- `npm.cmd run verify` exit 0: lint, TypeScript, source-size/import guards, auth-outage, isolated 2,244 passed / 2 existing skips, production build, Service Worker และ bundle budget ผ่าน
- อัปเดต `supabase-schema.sql` จาก schema dump หลัง reset; ไม่มีข้อมูลตารางอยู่ใน snapshot

## Scrutinize รอบส่งมอบ

Trace: modal/table → mutation → guarded RPC → capability/branch check → row/request/number locks → atomic parent/child write → acknowledgement → table invalidation/UI result

ใช้ save RPC เดิมเป็นฐานและคำสั่งย้ายร่วมทั้งสองทิศทาง การถอน direct write ไม่เปลี่ยน read policies ตรวจ FK catalogue ก่อนย้ายและใช้ parent FOR UPDATE เพื่อแข่งกับ FK KEY SHARE ของรายการใหม่ กรณี source หายหรือ stale ไม่ถือเป็น success การลบยังรักษา hard-delete ลูกค้า/soft-delete ขนส่งตามพฤติกรรมเดิม

Verdict: ship (isolated verification) — ผล UI สอดคล้องกับ acknowledgement และ write boundary ฝั่งฐานข้อมูล รวม negative paths ของลบ/ย้าย ไม่พบ blocker เพิ่มในขอบเขตที่ตรวจ; ยังไม่ได้ deploy


## Follow-up scrutiny — 2026-12-08

ผลตรวจและแก้ Business Logic/Route เพิ่มเติมอยู่ใน [รายงาน scrutiny](customer-transport-master-data-scrutiny.md) ใช้ forward migration20261208020000 อัปเดต schema snapshot แล้ว SQL48/browser19/concurrency1/verify2251pass+2existing skips ผ่านใน stackทดสอบแยก ไม่มีdeployment


## Follow-up scrutiny round2 — 2026-12-08

[รายงานรอบสอง](customer-transport-master-data-scrutiny-round2.md): migration20261208030000 เพิ่ม optimistic revision guard/edit replay ด้วย receipt เดิมและตรวจ acknowledgement ตรงID SQL62/browser21/concurrency3/verify2255pass+2existing skips/strictunused ผ่านใน stackทดสอบแยก อัปเดต schema snapshot ไม่พบ unusedเพิ่ม ไม่มีdeployment

## รวมฟอร์มแนวตั้งและปล่อย Cloud — 2026-12-08

ผู้ใช้สั่งรวมงาน “เพิ่มสถานะกำลังบันทึกในฟอร์ม” กับฟอร์มแนวตั้ง แล้ว push `main` และ `supabase db push` ในรอบเดียวกัน

- ฟอร์มเพิ่ม/แก้ไขลูกค้าและขนส่ง/พนักงานเรียงทุกช่องแถวละหนึ่งช่อง รวมเบอร์โทร ทะเบียนรถ ธนาคาร และข้อมูลฟาร์ม เปลี่ยนตารางกรอกเป็น fieldset/label และใช้การเลื่อนหลักของ dialog คง handlers/payload และ busy/retry lock เดิม
- ตรวจ actual components ใน disposable harness ที่ความกว้าง 320, 390 และ 1440 พิกเซล ทั้งสองประเภทและทั้งเพิ่ม/แก้ไข รวม 12 กรณี: ช่องไม่ซ้อน ไม่ล้นแนวนอน บันทึกเบอร์โทร/หลายบัญชีและบัญชีหลักถูกต้อง ไม่มี page error
- `npm run verify` exit 0: lint, TypeScript, source-size/import guards, auth-outage, isolated 2,255 passed / 2 existing skips, production build, Service Worker และ bundle budget ผ่าน; deployment environment check ผ่าน
- SQL บน `supabase_db_lanflow-rex-retention-test` 62 assertions และ concurrency 3 เคสผ่าน ไม่ reset/apply Local หลัก; browser/HTTP ชุดล่าสุดผ่าน 31 เคส
- ตรวจ migration inventory 500 versions ผ่าน; scanner มี warning 15 จุดใน migration เก่า ไม่มี warning ในสามไฟล์ที่จะปล่อย
- Cloud target LanFlow (`psxwhhwjmolqperxrlzj`): dry-run พบเฉพาะ `20261208010000`, `20261208020000`, `20261208030000` และติดตั้งครบด้วย `supabase db push --linked --yes`; dry-run หลังติดตั้งยืนยัน up to date
- ก่อนติดตั้งเก็บ definition/ACL ของ save RPC เดิมทั้งสองตัวผ่าน read-only Management API และเก็บ counts/hashes ใน ignored output; full schema dump ไม่เสร็จระหว่างเชื่อมต่อ จึงหยุดคำสั่งและใช้ backup เฉพาะฟังก์ชันที่แทนที่ ไม่อ้างว่ามี full database backup
- หลังติดตั้ง counts/hashes ของ 12 objects ที่ตรวจคงเดิม (profiles ไม่นับคอลัมน์ flag ที่เพิ่มใหม่; Auth ตรวจจำนวน users) ตรวจ function hashes ครบ 10 signatures ตรงฐานทดสอบ, capability default/constraint, RLS ตารางภายใน, grants และ search_path ผ่าน ไม่มี direct authenticated INSERT/UPDATE/DELETE ในแปดตารางข้อมูลหลัก
- Cloud read-only capability probe ผ่านสำหรับ manager และ ordinary Admin; PostgREST เห็นคอลัมน์ใหม่และ RPC ทั้งห้าตัว โดย anonymous ถูกปฏิเสธ `42501`/HTTP401 ไม่สร้าง/แก้ไข/ลบข้อมูลธุรกิจบน Cloud เพื่อทดสอบ
- Trace ก่อนปล่อย: form → submission lock → guarded save/delete/move RPC → capability/branch/revision/request receipt → acknowledgement → invalidate list; Route มอบสิทธิ์ตรวจ manager และ payload ก่อน RPC ไม่พบ blocker เพิ่ม

หลักฐานรอบนี้อยู่ใน ignored `output/master-data/`: `push-main-verify.log`, `push-final-browser.log`, `push-*.sql.log`, `post-push-cloud-catalog.log`, `post-push-cloud-parity.log`, `push-cloud-rest-smoke.log` และภาพ `*-vertical-*.png` ไม่ใส่ credential หรือข้อมูลแถวจริงในรายงานนี้

Verdict: ship — การติดตั้ง Cloud และ regression ผ่าน พร้อมรวมโค้ดที่ตรวจแล้วขึ้น `main` ตามคำสั่งผู้ใช้
