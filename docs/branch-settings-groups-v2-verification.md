# การ์ดกลุ่มและค่าร่วมของยังไม่จัดกลุ่ม — ผลตรวจในเครื่อง

ผู้ใช้ยืนยันข้อกำหนดและให้เริ่มพัฒนาแล้วตาม `branch-settings-groups-v2-design.md` และ ADR-0151 ผลตรวจนี้เป็น Local ต่อเนื่องจากงานวันที่ 2026-12-25 โดยตรวจเสร็จวันที่ 2026-12-26 เวลา Asia/Bangkok ยังไม่ใช่ผล Cloud/CI ของรอบเผยแพร่ใหม่

## พฤติกรรมที่ทำเสร็จ

- หน้า settings แสดงการ์ดกลุ่มและ “ยังไม่จัดกลุ่ม” ใบเดียว ไม่มีตัวตั้งค่ารายสาขาในส่วนนี้ การ์ดค่าร่วมแก้ได้แม้ไม่มีสมาชิก
- ร่างกลุ่มใหม่เริ่มจากค่าร่วมปัจจุบัน ไม่มีสาขาต้นแบบ และปรับก่อนยืนยันได้ ตัวเลือกสมาชิกแสดงทุกสาขา สาขาของกลุ่มอื่น disabled พร้อมเลขกลุ่ม ต้องถอดก่อนเข้าอีกกลุ่ม
- สาขาใหม่รับค่าร่วมในธุรกรรมเพิ่มสาขา การถอด/ลบเปลี่ยนสมาชิกพร้อมรับค่าร่วมปัจจุบันในธุรกรรมเดียว ไม่เปลี่ยนบิลหรือประวัติอัตราเก่า
- Forward migration `20261225030000_shared_ungrouped_branch_settings.sql` เริ่มค่าร่วมและรีเซ็ตเฉพาะสาขาเดิมที่ยังไม่จัดกลุ่ม เปิดเฉพาะยางพารา ปิดหัวมัน/มันแห้ง/เงินกีบ ไม่ตั้งอัตรากีบ ใช้บิลเดิมและปิดคูปอง กลุ่มเดิมคงเดิม
- คง Route/RPC บันทึกและ receipt recovery เดิม เพิ่ม metadata `ungrouped` และ revision ของค่าร่วม ไม่เพิ่มระบบ queue หรือ cache อีกชุด API เขียนรายสาขาเก่าปฏิเสธด้วย conflict เพื่อไม่ให้หลุดค่าร่วม

## หลักฐานตรวจ

| ชุดตรวจ | ผล |
| --- | --- |
| Full migration reset ในโครงการแยก | ผ่านถึง `20261225030000` |
| SQL regression | 145 ไฟล์ / 4,324 assertions ผ่าน |
| Group database/concurrency/upgrade | 10 tests ผ่าน |
| UI → Route → SQL integration | 12 tests ผ่าน |
| Command parser/Route | 15 tests ผ่าน |
| Hook/storage/receipt/cache | 8 tests ผ่าน รวม bootstrap cache ออฟไลน์ |
| `npm run verify` | 2,946 tests ผ่าน / ข้ามเดิม 2 พร้อม lint/types/source-size/import-direction/auth-outage/build/PWA/SW/bundle |
| ตรวจหลังแก้ร่าง stale ครั้งสุดท้าย | UI integration ผ่าน, strict noUnused/types/lint และ production build/PWA/SW/bundle ล่าสุดผ่าน |
| FSC preview/PDF script | ผ่านที่ความกว้าง 600/601/640/800 ไม่มี overflow |

ฐานทดสอบแยกตรวจ migration จากรุ่นเดิมที่มีทั้งกลุ่มและสาขาที่ยังไม่จัดกลุ่ม ยืนยันค่าของกลุ่ม/สมาชิกเดิมและประวัติอัตราตรงกันก่อนหลัง แต่สาขาที่ยังไม่จัดกลุ่มรับค่าเริ่มต้นใหม่ Receipt ก่อนมีค่าร่วมอ่านยืนยันได้โดยไม่ replay การแข่งกันเพิ่มสาขากับแก้ค่าร่วมไม่สร้างสาขาค่าเก่า และการบังคับเขียนประวัติล้มเหลวย้อนค่าตั้ง/สมาชิก/receipt ทั้งธุรกรรม

ภาพจริงจาก test harness อยู่ ignored `output/branch-settings-plan/{desktop-real,mobile-real,v2-ungrouped-real,v2-member-picker-real}.png` ใช้ข้อมูลทดสอบและแทนเฉพาะ auth identity/transport boundary ส่วน component, hook, Route และ SQL เป็นของจริง

## สิ่งที่แก้ระหว่างตรวจ

- หลัง reload ร่างสร้างกลุ่ม สาขาที่ถูกอีกคนจัดเข้ากลุ่มอื่นถูกแสดง disabled แต่ยังติดอยู่ในรายการสมาชิกภายใน ทำให้บันทึกต่อไม่ได้ Regression ทำซ้ำได้ และ Chromium CDP breakpoint ยืนยันว่า `members` ยังมีสาขานั้นแม้ baseline ระบุ groupId ใหม่ แก้ reload ให้ตัดสมาชิกที่ไม่อยู่ในยังไม่จัดกลุ่มออกจากร่าง แล้วให้ตรวจสมาชิกที่เหลือก่อนบันทึก ลบ probe หลังตรวจแล้ว
- จัดลำดับ projection trigger หลังด่านตรวจสิทธิ์เดิม เพื่อคงรหัสปฏิเสธ direct authenticated writes ตามสัญญาเดิม
- ลบ modals รายสาขาสามไฟล์ที่หมดผู้ใช้และชุดทดสอบของหน้าต่างกีบเดิม ย้ายความคุ้มครองไป hook แบบ command/receipt, UI integration และ pure FSC fields จำนวน isolated เปลี่ยนตาม view ที่เลิกใช้ ไม่ได้ข้าม failing cases
- SQL business fixtures ที่เคยแก้คอลัมน์/ใช้ RPC รายสาขา เปลี่ยนให้ตั้งผ่าน group RPC ใน test transaction โดยใช้ `supabase/tests/support/branch-settings.inc` ไม่เพิ่มสิทธิ์หรือทางลัดใน production
- ฐาน no-seed ต้องสร้าง auth.users คู่กับ baseline profiles ก่อนชุด session tests เฉพาะฐานทดสอบ พบ Telegram recovery fixture ใช้ slot ย้อนข้ามวันช่วงหลังเที่ยงคืน Bangkok ซึ่ง production ตั้งใจทิ้ง จึงตรึง fixture ให้อยู่ในวันปัจจุบัน ไม่แก้ logic Telegram

หลักฐาน logs และ ledger อยู่ ignored `output/branch-settings-plan/v2-*` Schema snapshot อัปเดตเฉพาะวัตถุที่เปลี่ยน และตรวจ owner/grants/RLS/trigger ในฐานแยกแล้ว

## สถานะก่อนเผยแพร่

พัฒนาและตรวจในเครื่องครบแล้ว รอบนี้ยังไม่ commit/push/deploy หรือ `supabase db push` บน Cloud รุ่นเผยแพร่ก่อนหน้าคือ commit `baeacb57` และ migration `20261225020000` ผล Local รอบนี้ไม่ใช่ CI ของ commit นั้น การติดตั้ง migration ใหม่จะรีเซ็ตค่าของสาขาเดิมที่ยังไม่จัดกลุ่มตามที่ผู้ใช้ยืนยัน แต่คงกลุ่มเดิม บิล และประวัติอัตรา

## ตรวจซ้ำก่อนเผยแพร่ 2026-12-26

- Scrutiny รอบอิสระผ่าน Route/hook 23, database 10 และ browser integration 12 รวม 45 tests พร้อม strict noUnused/types และ targeted ESLint ไม่พบข้อบกพร่องหรือ dead code เพิ่ม
- ผู้ใช้สั่ง `push main supabase db push` หลังผลตรวจข้างต้น การเผยแพร่ต้องตรวจ CI ของ commit ใหม่ สำรองสถานะ Cloud ปัจจุบันก่อน migration และตรวจกลุ่มเดิม/ประวัติอัตราหลังติดตั้ง ผลสำเร็จของการเผยแพร่ตรวจจาก GitHub Actions/Vercel ของ commit และ `supabase_migrations.schema_migrations` ไม่ใช้ผล Local แทน
- `npm audit --omit=dev` ก่อนเผยแพร่รายงาน 12 records (high 4, moderate 8, critical 0) ในสาย CSS/source-map/PWA build tooling ตามขอบเขตข้อยกเว้นใน `docs/dependency-security-review-2026-11-01.md` ไม่ได้หมายความว่า audit ไม่มีรายการค้าง ไม่มีการเปลี่ยน dependency หรือเปิดให้ request ส่ง CSS/template/build configuration ในงานนี้

## แก้ seed จาก CI ก่อนเผยแพร่

CI ของ commit `116667df` พบว่า normal seed ล้าง singleton `branch_settings_defaults` ผ่าน `TRUNCATE profiles CASCADE` เพราะมี FK `updated_by` ทำให้ trigger เพิ่มสาขาเจอ `query returned no rows` การตรวจ Local ก่อนหน้านี้ใช้ no-seed จึงไม่ครอบคลุมขั้นตอนนี้

ทำซ้ำด้วย seed จริงในโครงการแยกแล้วได้ singleton 0 แถว ตัวควบคุมยืนยันว่าล้างตารางประวัติที่ไม่เกี่ยวข้องยังเหลือ 1 แถว แต่ profile cascade ทำให้เหลือ 0 แก้เฉพาะท้าย `supabase/seed.sql` ให้สร้าง singleton กลับและ project สาขาที่ยังไม่จัดกลุ่มหลังคืน trigger behavior ในธุรกรรมเดียว เพิ่ม `supabase/tests/branch_settings_seed_test.sql` ตรวจ singleton และความสอดคล้องของค่าตั้ง หลังแก้ seed จริงและ regression 2 assertions ผ่าน Migration บน Cloud ไม่ถูกแก้จากปัญหา fixture นี้

ชุด SQL ที่ลง seed จริงผ่าน 146 ไฟล์ / 4,326 assertions แล้ว CI รอบถัดมาฝั่งเว็บผ่าน แต่ concurrency fixtures ที่ clone เฉพาะ schema ยังไม่มี singleton เช่นกัน เพิ่ม `tests/support/branch-settings-policy-fixture.ts` อ่านค่า seed จาก migration จริง และเรียกก่อนลงข้อมูลในชุด clone ของโบนัส/การส่งออก/สินค้า โดยคงการตรวจ concurrency และสิทธิ์เดิมไว้ รองรับฐาน Local แยกสำหรับทดสอบ schema ล่าสุด
