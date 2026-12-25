# กลุ่มตั้งค่าสาขา — ผลตรวจ 2026-12-25

## ขอบเขตที่ตรวจ

การ์ดกลุ่มแทนการ์ดรายสาขาโดยใช้ UI/ช่องกรอกเดิม สมาชิกชุดใหม่แยกจากกลุ่มน้ำหนัก ค่าจริงยังอ่านจาก `locations` กลุ่ม/สมาชิก/ค่าตั้ง/ประวัติอัตรากีบเขียนพร้อมกัน สร้างจากร่างก่อนยืนยัน ถอด/ลบคงค่าล่าสุด และรองรับการอ่านผลคำสั่งค้างโดยไม่ replay อัตโนมัติ

## ผลในเครื่อง

| การตรวจ | ผล |
| --- | --- |
| Full migration reset บน Supabase โครงการแยก | ผ่านครบถึง `20261225010000` |
| SQL regression ทั้งโครงการ | 145 ไฟล์ 4,324 assertions ผ่าน |
| Group database/concurrency | 6 tests ผ่าน รวม `sync_income_expense` จริงหลังเปลี่ยนอัตรา |
| Group route/parser | 11 tests ผ่าน |
| Group browser integration | 8 tests ผ่าน ใช้ production component/route/SQL แทนเฉพาะ identity boundary กับ browser auth transport |
| Regression หน้าต่างกีบ/FSC เดิม | 24 tests ผ่าน |
| Anonymous/invalid-session route audit | 122 tests ผ่านบน production build ที่ชี้ Local |
| `npm run verify` | ผ่าน; isolated 2,950 tests/ข้ามเดิม 2, lint/typecheck/source-size/build/PWA/SW/bundle |
| Strict `noUnusedLocals`/`noUnusedParameters` และ final lint | ผ่าน |

Bundle แรก 318.1 kB ภายในงบ 323.0 kB; กลุ่มใหม่โหลดแยกจาก initial route ภาพ UI จริงอยู่ใน ignored `output/branch-settings-plan/desktop-real.png` และ `mobile-real.png`

## สิ่งที่พบและแก้ระหว่างตรวจ

- SQL สร้างกลุ่มพบชื่อ alias ชนตัวแปร PL/pgSQL ทำซ้ำด้วย test และแก้ชื่อที่อ้างอิงให้ชัด
- ตัวตรวจสมาชิกกลุ่มบัง forbidden message เดิมของ RPC สินค้า/FSC ปรับให้ตรวจสิทธิ์เดิมก่อนเข้าสู่ grouping guard แล้ว focused SQL 5 ไฟล์/109 assertions และชุดเต็มผ่าน โดยไม่เปลี่ยน expected errors ของชุดเดิม
- การแยก pure fields ทำให้ตัวเดิน JSX ใน interaction tests เดิมไม่เห็นช่องกรอก ปรับให้ตามไปตรวจ pure fields จริง คง assertions เดิมทั้งหมด แล้ว regression ผ่าน
- ฐาน no-seed มี profile เริ่มต้นจาก migrations แต่ไม่มี auth user ทำให้ session fixture บางชุดล้ม เพิ่ม auth user คู่กันเฉพาะฐานทดสอบ ไม่เปลี่ยน app เพื่อรองรับ fixture ที่ไม่ครบ
- Snapshot ที่ dump จากฐานใหม่มีรูปแบบ/รายละเอียดส่วนอื่นต่างจาก snapshot เดิม จึงคงวัตถุที่ไม่เกี่ยวข้องไว้ และเพิ่มเฉพาะวัตถุกลุ่มกับ guard ใน writer เดิมสี่ overload; ไม่รับการเปลี่ยน schema อื่นเข้าฟีเจอร์นี้
- เพิ่มกรณีซ่อนสินค้าทั้งหมด พบ accessible name ของปุ่มยังบอกเปิดใช้งาน ทำซ้ำด้วย browser test และ attach Chromium debugger ที่จุด render ยืนยันว่า SQL/ค่าหน้าจอเป็น false ทั้งหมด แต่ prop enabled ถูกกำหนดคงที่ แก้ให้คำนวณ enabled/statusText แบบ UI รายสาขาเดิม แล้ว browser integration ทั้ง 7 tests ผ่าน ลบ debugger probe ออกจากโค้ดทดสอบแล้ว
- ตรวจต่อกรณีสาขาต้นแบบถูกปิดขณะฟอร์มเปิด พบ reload ซ่อนสาขาที่ยังเลือกอยู่ทำให้แก้ร่างต่อไม่ได้ แก้ให้แสดงรายการที่เพิ่งปิดไว้จนผู้ใช้ถอดออก ล้าง source ที่ไม่ active และไม่ให้เพิ่มกลับ ขณะเดียวกันสมาชิก inactive เดิมยังคงค่า/สถานะตามสัญญา Browser regression กรณีใหม่และทั้งชุด 8 tests ผ่าน ไม่เปลี่ยน API/SQL หรือค่าตั้งจริงเพื่อแก้ UI

## Scrutinize ก่อนเผยแพร่

เลือกการเปลี่ยนที่เล็กกว่าการย้ายตัวอ่านทั้งหมดไป join กลุ่ม ตรวจเส้นทาง UI → hook → route → RPC → projection/kip history → cache และ replay receipt แล้ว ตรวจ race ใน source/target group, stale source, independent revision, no-op, inactive membership, permission revocation, failed transaction, cancelled draft และ lost acknowledgement

การย้ายตรวจสถานะ active หลังได้ row lock; API/RPC เก่าปฏิเสธการแก้สมาชิกเดี่ยว; trigger ป้องกันค่าที่หลุด policy และ revision-only write ของสมาชิก การปัดเงิน/การคำนวณบิล/accepted FSC snapshot ไม่เปลี่ยน ภาษาและคูปอง PDF ย้อนหลังคงพฤติกรรมเดิม ไม่ตรึงตามค่ากลุ่มเก่า

ผลรีวิวในขอบเขต: พร้อมเผยแพร่เมื่อ backup และ preflight ผ่าน ไม่พบประเด็นค้างที่ต้องเปลี่ยนข้อกำหนดของผู้ใช้

## การเผยแพร่และกู้คืน

ติดตั้ง Cloud migration `20261225010000_branch_settings_groups.sql` สำเร็จตามคำสั่งให้ดำเนินทุก Phase ตรวจ checksum ค่าตั้งเดิม 36 สาขาและจำนวนประวัติอัตรากีบก่อน/หลังตรงกัน กลุ่ม/สมาชิก/receipt เริ่มต้นศูนย์ RLS และการปิด direct authenticated writes ถูกต้อง definition ของฟังก์ชันใหม่ทั้งเจ็ดตรงกับ Local ที่ตรวจแล้ว owner postgres และ anonymous ไม่มี execute

RPC ทั้งสามผ่าน anonymous REST smoke ด้วย 401 การอ่านรายการด้วยบทบาท authenticated manager ใน transaction `READ ONLY` ที่ rollback คืน 36 สาขาที่ยังไม่จัดกลุ่ม โดยไม่สร้างกลุ่มหรือรายการการเงินจริงบน Production นี่เป็นการตรวจ RPC/สิทธิ์ฐานข้อมูล ไม่ใช่การ sign-in ผ่าน browser Production

ผลเผยแพร่เว็บ, commit, CI และ deployment ที่ยืนยันจริงติดตามใน Daily `10_Daily/2026-12-25.md` และโน้ต `50_Wiki/LanFlow/LanFlow_Branch_Settings_Groups.md` ใน codingDO ตามสัญญาให้ Daily เป็นแหล่งสถานะ Phase ไม่ถือผล Local หรือการติดตั้ง DB เพียงอย่างเดียวเป็นหลักฐานว่าเว็บพร้อมแล้ว

รอบเผยแพร่แรก commit `aeea7cafad7f48b258d168c30885adae3a09672e` CI [51727103472](https://github.com/puttipong2025/LanFlow/actions/runs/51727103472) ผ่านทั้ง web/database gates รวม UI smoke 428, isolated 2,950/ข้ามเดิม 2, SQL 4,324 assertions, DB concurrency 74/ข้าม 12 และ routes 122; [Vercel](https://vercel.com/dodo2026-s-projects/lan-flow/6wNq7n8bQmPSwLc7B3KpmsXWBipv) สำเร็จ ตรวจผ่าน browser session ที่มีอยู่บนเว็บจริงพบหน้ากลุ่ม สถานะยังไม่มีกลุ่ม เปิดสร้างกลุ่มได้โดยปุ่มยืนยัน disabled ก่อนกรอก และยกเลิกกลับโดยไม่เขียนข้อมูล การแก้ร่าง inactive เป็น follow-up หลังรอบนี้; ผลเผยแพร่ล่าสุดอยู่ใน Daily

Preflight: linked Cloud ค้างเฉพาะ `20261225010000` และ legacy writer ทั้งสี่เป็น owner postgres สำรอง schema/data/migration history สำเร็จครบ 3 ไฟล์ รวม 210,716,454 bytes พร้อม SHA-256 manifest ใน ignored backup directory การเรียก CLI dump พร้อมกันทำให้ temporary login role ชนกัน จึงสำรอง history ซ้ำแบบเรียงลำดับและใช้ผลที่สำเร็จเท่านั้น Data dump แจ้ง circular FK เดิม ต้องจัดการ trigger/constraints เมื่อซ้อม restore ในฐานแยก

แผนกู้คืน: ถอย UI ได้โดยคง migration, projection และประวัติอัตราไว้ API เก่าของสมาชิกยังต้องปฏิเสธการเขียนรายสาขา หากยกเลิกกลุ่มให้ลบผ่าน RPC ที่คงค่าล่าสุด ห้ามลด revision หรือลบอัตราที่บิลเดิมอ้างอิง การถอย schema ใช้ forward recovery ที่ทดสอบจาก backup แทนลบ migration history

หลักฐาน ignored: `output/branch-settings-plan/{verify,sql-regression-final,group-database-final,browser-final,route-audit-final,strict-types,final-lint}.log` และ ledger; backup Cloud อยู่ `supabase/cloud-backups/20261225-branch-settings-groups/` ไม่ใส่ข้อมูลหรือ credentials ใน Git/vault

## เผยแพร่ผล scrutiny ตามคำสั่ง push main / supabase db push

หลังตรวจรอบ 1–3 ผู้ใช้สั่งเผยแพร่ แก้ action ผิดชนิดผ่าน parser, optional storage cleanup บังผล commit สำเร็จ และ UUID requestId ตัวใหญ่ทำให้ receipt ถูกปฏิเสธ รวมลบ declaration/export ที่ไม่ใช้ รายละเอียด reproduction อยู่ในรายงาน scrutiny ทั้งสองฉบับ

ผลตรวจล่าสุดก่อนเผยแพร่: `npm run verify` ผ่าน isolated 2,953/ข้ามเดิม 2 พร้อม lint/types/build/PWA/SW/bundle; รอบตรวจซ้ำโดยไม่แก้ source ผ่าน Route/parser 14, browser integration 10, database/concurrency 6, strict noUnused และ ESLint

Cloud preflight ค้างเฉพาะ `20261225020000_branch_settings_unused_declaration.sql` definition ก่อนติดตั้งตรงกับฟังก์ชันที่ทดสอบใน Local ต่างเพียง declaration ที่ลบ ติดตั้งด้วย `supabase db push --linked` สำเร็จแล้ว ตรวจหลังติดตั้งยืนยัน definition เปลี่ยนเฉพาะ declaration, owner/grants/security/search_path คงเดิม และ checksum ค่าตั้ง 36 สาขา/ประวัติอัตรา/กลุ่ม/สมาชิกกับจำนวน receipt ก่อนหลังตรงกัน

สำรอง definition ฟังก์ชันที่ได้รับผลกระทบ, owner/grants และ migration history ผ่าน Management API พร้อม SHA-256 manifest ใน ignored `supabase/cloud-backups/20261225-branch-settings-scrutiny/` การ dump schema ทั้งหมดจาก Docker ค้างและถูกหยุด; ไฟล์ schema ขนาดศูนย์ไม่ถือเป็น backup และไม่รวมใน manifest งานนี้ไม่แก้ application data ส่วน full schema/data backup รอบเผยแพร่เดิมยังเก็บไว้

หลักฐาน ignored อยู่ `output/branch-settings-plan/release-scrutiny-*` ผล commit/CI/deployment ที่ยืนยันภายหลังติดตามใน Daily และ atomic note กลุ่มตั้งค่าสาขาใน vault codingDO
