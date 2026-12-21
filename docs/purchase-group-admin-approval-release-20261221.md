# ตรวจฐานก่อนเผยแพร่เพดานอนุมัติ Admin ตามกลุ่ม

ดำเนินการวันที่ 21 ธันวาคม 2026 ตามคำสั่งให้ push main และ supabase db push บันทึกนี้ครอบคลุมผลตรวจฐานก่อนส่งเว็บ

## ผลติดตั้งฐานข้อมูล

- Linked project คือ `psxwhhwjmolqperxrlzj` ตรวจตรงกับปลายทางในค่าตั้ง Production
- Dry-run ก่อนติดตั้งค้างเพียง `20261221070000_purchase_group_admin_approval.sql`
- ตรวจค่าตั้งครบสามสินค้า ไม่พบผลรวมราคากลาง ส่วนต่างซื้อ และส่วนต่าง Admin เกินขอบเขตตัวเลข
- สำรอง schema ของ public/private ค่าตั้งและสมาชิกกลุ่ม และประวัติ migration ไว้ใน `supabase/cloud-backups/admin-group-cap-20261221/` ซึ่ง Git ไม่ติดตาม มีใบรับรองขนาดไฟล์และ SHA-256 ใน `receipts.json`
- ใช้ `supabase db push --linked --yes` ติดตั้ง migration สำเร็จ ตรวจ dry-run หลังติดตั้งแล้วไม่มีค้าง
- เปรียบเทียบเนื้อฟังก์ชัน 9 ตัวกับ schema ของฐานแยกที่ทดสอบแล้ว ตรงกันทุกตัว Owner และ ACL ของฟังก์ชันเดิมทั้ง 7 ตัวคงเดิม
- RPC ใหม่เรียกได้โดย authenticated และ anonymous เรียกไม่ได้ ผู้ใช้ authenticated เรียก private helper โดยตรงไม่ได้
- ทดสอบอ่าน controls และกลุ่มผ่านสิทธิ์ Super Admin จริงในธุรกรรม read-only ครบยางพารา หัวมัน และมันแห้ง เลขรุ่นกฎราคาตรงกัน ฟิลด์เพดานรวมเดิมยังเข้ากันได้ และ REST schema มี RPC ใหม่แล้ว

ก่อนและหลังติดตั้ง ไม่มีคำขอรออนุมัติ งาน create ที่พักอยู่เดิม 10 คำสั่งมีจำนวนและสถานะเท่าเดิม ไม่พบการปฏิเสธราคาช่วงตรวจติดตั้ง

## หลักฐานทดสอบโค้ด

`npm.cmd run verify` ผ่าน isolated 2,828 ข้อกับข้ามเดิม 2 ข้อ รวม lint, typecheck, source size, build, service worker และ bundle budget ชุด Route/คิว/ตั้งค่าผ่าน 369 ข้อ UI smoke ผ่าน 194 ข้อในช่วงพัฒนา และ Chromium ของงานอนุมัติฉบับตรวจซ้ำผ่าน 28 ข้อ

ฐานแยกที่สร้างจาก migration ครบผ่าน pgTAP 4,064 ข้อ การตรวจรับตอนสร้าง feature และกรณีบันทึกจริงอยู่ใน [รายงานดำเนินงาน](purchase-group-admin-approval-implementation.md) กับ [รีวิวรอบที่ 3](purchase-group-admin-approval-scrutiny-round3.md)

หลักฐานติดตั้งและตรวจฐานอยู่ใต้ `output/admin-group-cap-release/` และบันทึก CLI ใน `output/admin-group-cap/db-push-*.log` เก็บสำเนาฐานและ credentials ไว้ในเครื่อง

## ลำดับเผยแพร่

ติดตั้งฐานก่อนส่งโค้ด main เพื่อให้ Route อ่านกลุ่มแบบมีเลขรุ่นเรียก RPC ใหม่ได้ตั้งแต่เว็บเริ่มใช้งาน ตรวจ GitHub Actions และสถานะเว็บหลัง push พร้อมตรวจ root, login และ auth health แบบอ่านอย่างเดียว

หากพบข้อผิดพลาดให้ตรวจใบตอบรับคิวและคำขอค้างก่อนดำเนินการต่อ การแก้ฐานหลังติดตั้งใช้ migration ใหม่ต่อจากเดิม
