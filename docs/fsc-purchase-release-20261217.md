# ส่งงานบิลยาง FSC — 17 ธันวาคม 2569

## ฐานข้อมูล

ติดตั้ง migration ต่อไปนี้ด้วย `npx.cmd supabase db push --yes` ไปยัง Supabase project ที่เชื่อมไว้ `psxwhhwjmolqperxrlzj` สำเร็จ:

- `20261217010000_rubber_fsc_purchase.sql`
- `20261217011000_fsc_notice_required_fields.sql`
- `20261217012000_fsc_snapshot_validation.sql`

ตรวจซ้ำด้วย `supabase db push --dry-run` ได้ `Remote database is up to date` และตรวจ migration list ว่ารุ่น local/remote ตรงกัน ก่อนส่งโค้ดไป main

CLI รุ่น 2.107.0 แจ้งเตือนสร้างแคช pg-delta ไม่สำเร็จเพราะไฟล์ certificate ใน runtime ไม่พบ คำสั่งติดตั้งจบด้วย exit code 0 และตรวจสถานะ remote ซ้ำผ่าน ไม่ได้แก้ migration history หรือข้าม migration

## หลักฐานตรวจ

- ชุดตรวจเต็มล่าสุดผ่าน 2,471 ข้อ ข้าม 2 รายการเดิม ผ่าน lint, typecheck, build, source size, service worker และ bundle budget: `output/fsc-verification/round6-verify.log`
- ตรวจซ้ำ Business Logic/Route 228 ข้อและ unused ผ่าน: `round7-regression.log` และ `round7-unused.log`
- ก่อนติดตั้ง ทดสอบฐานข้อมูลแยก `lanflow_fsc_test_release_20261217` ผ่านการตั้งค่า 18 ข้อและบิล FSC 28 ข้อ
- หลักฐาน remote: `release-db-verify.log` และ `release-migrations.log`

## ขอบเขตการส่งงาน

ส่งโค้ด FSC บน main โดยรวมการแก้จากรีวิวถึงรอบหกและเอกสารที่เกี่ยวข้อง เว้นแผนย้าย Supabase region ที่เป็นงานอื่นไว้

การติดตั้ง schema และการ push Git ไม่ใช่หลักฐานว่าเว็บ Production รุ่นใหม่เปิดใช้งานแล้ว ยังต้องตรวจสถานะระบบ deploy แยกต่างหาก และยังค้างตรวจแท็บเล็ต Android 8.7 นิ้วกับเครื่องพิมพ์จริงตาม Daily

## การตรวจ CI หลังส่งงาน

commit `d79bdd7f` ได้ผล Vercel deploy สำเร็จและ web-gate ผ่าน แต่ database-gate ล้มเหลวใน `fsc_coupon_settings.sql` เพราะ fixture สร้าง Super Admin เพิ่มทั้งที่ seed ของ CI มีอยู่แล้ว ชน unique constraint `profiles_only_one_super_admin` หลังทดสอบไป 5 ข้อ ชุดฐานข้อมูลอื่นรวม FSC purchase ผ่าน

แก้เฉพาะ fixture ให้ใช้ Super Admin ที่มีอยู่ และสร้างใหม่เมื่อฐานทดสอบยังไม่มี ทดสอบในฐานแยกทั้งมีและไม่มี Super Admin ผ่านครบ 18 ข้อโดย rollback หลังจบ ไม่เปลี่ยน migration หรือข้อมูล Production หลักฐาน `output/fsc-verification/release-seeded-repro.log`, `release-seeded-fixed.log` และ `release-empty-fixed.log`
