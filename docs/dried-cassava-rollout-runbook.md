# มันแห้ง: การเปิดใช้และกู้คืน

ตรวจ Local 2026-12-04 ตาม ADR 0127; [หลักฐานตรวจรับ](dried-cassava-implementation-verification-20261204.md)

## ลำดับปล่อยระบบ

1. สำรองฐานข้อมูลและตรวจว่าอ่าน backup ได้ เก็บ count/hash ของ public/private/Auth และ migration history ก่อนเปลี่ยนระบบ ห้ามใช้ seed/reset กับข้อมูลใช้งานจริง
2. ใช้ forward migrations เรียง `20261204030000` ถึง `20261204080000` บนฐานที่มี migrations ก่อนหน้านั้นครบ รวม Telegram cash-only `010000/020000` ไม่แก้ประวัติหรือรันเฉพาะ SQL snapshot
3. ตรวจ capability v1 มี products ครบสามและ `driedCassavaReady` แยกจาก `cassavaReady` ราคาเริ่มต้น 0/unready และ flag `show_dried_cassava_ui=false`; ไม่คัดลอกราคาจากหัวมัน
4. ปล่อย server/API แล้ว client/PWA ที่เข้าใจสินค้าครบสาม Client ใหม่ที่พบ server เก่าจะปฏิเสธมันแห้งด้วย 503; client เก่าบน server ใหม่ยังใช้สินค้ารุ่นเดิมได้ RPC visibility 4 arguments ไม่ทับ flag มันแห้ง
5. Migration `080000` ทำให้ dashboard snapshots ต้องคำนวณใหม่ผ่าน worker เดิม รอ active branches มี `status=ready`, source/snapshot version ตรงกัน และ summary มี `dried_cassava`; ระหว่างไม่พร้อมต้องแสดงสถานะโหลด/ผิดพลาด
6. ให้ผู้มีสิทธิ์ตั้งราคากลางมันแห้ง กลุ่มสาขาและกติกาอนุมัติ/อัตราโบนัสตามข้อมูลธุรกิจจริง จากนั้นเปิดมันแห้งทีละสาขาผ่านจัดการสินค้า ตรวจบิล ส่งออก ภาพรวมและรายงานของสาขานั้น ไม่เปิดทุกสาขาอัตโนมัติ

## Client และงานค้าง

- IndexedDB 12 ใช้ stores เดิม รักษาคิว version 11; connection รุ่นเดิมปิดเมื่อ version เปลี่ยน ถ้าแท็บเก่าขวางให้ออกจากแท็บเก่าแล้วโหลดใหม่ ห้ามล้าง site data เพื่อแก้ปัญหา เพราะอาจลบคิวที่ยังไม่ส่ง
- uploader รุ่นเก่าเปิด DB version 11 หลังอัปเกรดไม่ได้ จึงไม่เปลี่ยนสินค้ามันแห้งเป็นยาง ใช้ client ใหม่ส่งคิวต่อและ probe receipt ก่อน retry เมื่อยังไม่ทราบผล
- client รุ่นแก้ scrutiny เก็บค่ามันแห้งที่ทราบแล้วใน revision key แยกจาก key ที่แท็บเก่าเขียน เพื่อรักษาค่าผ่าน offline restart แม้แท็บเก่าเขียน revision เดียวกันทับ ถ้าเครื่องสูญค่าจากการเขียนทับก่อนอัปเดต ให้เปิดออนไลน์โหลดค่าปัจจุบันก่อนใช้ออฟไลน์ ห้ามล้างคิวเพื่อแก้การแสดงสินค้า
- การใช้ offline ครั้งแรกต้องออนไลน์โหลดกติการาคาและลงทะเบียนเครื่องของแต่ละสินค้าก่อน การที่ API ตอบ 200 ไม่ใช่หลักฐานว่า hook เก็บ cache แล้ว
- legacy sync ตรวจสินค้าระหว่าง header/payload และข้อความรหัสอ้างอิงก่อน lookup/อนุญาต `discard_local` รหัส clientTempId ใช้ขอบเขตเดิมของคำสั่ง 512 Unicode codepoints; ก่อนปล่อยอีก environment ให้ตรวจข้อมูลเดิมตามขอบเขตนี้ หากมีรหัสจากระบบภายนอกเกินขอบเขต ให้ตรวจ compatibility โดยรักษารหัสและ receipt เดิม ไม่แก้รหัสหรือล้างคิวเพื่อผ่าน validation
- การซ่อน UI ไม่ยกเลิกคิว/ธุรกรรม/สิทธิ์ API ไม่ตัดเงินและรายงาน ผู้จัดการยังตรวจข้อมูลตามสิทธิ์ได้

## ยืนยันหลังเปิดสาขา

- สร้างบิลสามสินค้าแล้วตรวจ product identity/เลขร่วมภายในประเภทเอกสาร; ลอง offline และ reconnect โดยไม่สร้างบิลซ้ำ
- เที่ยวเดียวต้องมีสินค้าเดียว รับเข้าสาขาคงสินค้าต้นทางและไม่ซื้อจากลูกค้าซ้ำ ชุดโอนเงินรวมสามสินค้าได้ภายใต้ลูกค้า/บัญชี/สาขาเดิม
- ภาพรวม น้ำหนัก/ต้นทุน/อายุ และเกณฑ์น้ำหนักแยกสามสินค้า เงิน/เกณฑ์เงินและรายงานการเงินร่วม โบนัสใช้ผลเดียวและเงินนับเงินครั้งเดียว
- ตรวจ Preview/PDF/Print มีหัวมันและมันแห้งตรงข้อมูลเดิมและใหม่ Telegram ใช้ cash-only ไม่มี catalog สินค้าใหม่

## Forward-fix และ recovery

หากพบปัญหาให้ซ่อนมันแห้งในสาขาที่เกี่ยวข้องตามความเหมาะสมและหยุดการเปิดสาขาเพิ่ม รักษาคิวและ receipt ไว้ การซ่อนไม่หยุดงานเดิม จึงต้องตรวจคิว/การเงินก่อนแก้ด้วย forward migration หรือ client ใหม่ ห้าม downgrade IndexedDB หรือเปลี่ยน `product_type` ของเอกสารเดิม ห้ามลบผลโบนัส/receipt เพื่อให้ส่งซ้ำ

ใช้ backup กู้คืนเฉพาะเมื่อวิเคราะห์ผลเงิน/งานหลัง backup และมีแผน reconciliation แล้ว การ restore ทับฐานที่มีธุรกรรมใหม่อาจทำข้อมูลหาย งานนี้ตรวจ backup TOC และความคงเดิมของข้อมูล แต่ไม่ได้ทดลอง disaster restore ทั้งระบบและยังไม่ได้ deploy Cloud

## เป้าหมายทดสอบที่ปลอดภัย

Local ข้อมูลจริงคือ `supabase_db_webapp` ห้าม seed/reset ที่นี่ ชุด integration/concurrency ใช้ `supabase_db_lanflow-purchase-product-test` (API 55631, DB 55632) และ app 3007 เท่านั้น

```powershell
node scripts/prepare-individual-bonus-tests.mjs --purchase-products
npx.cmd playwright test --config=playwright.purchase-product.config.ts
node scripts/run-purchase-product-concurrency.mjs --seed
```

ต้องเตรียม build/server สำหรับ app 3007 ด้วย environment ของฐานทดสอบแยกก่อน browser suite ห้ามเปลี่ยนฐานข้อมูลใน `.env.local` เพียงเพื่อรันทดสอบ และห้ามเผยแพร่ status.json หรือ backup ซึ่งมีข้อมูลที่ต้องรักษา
