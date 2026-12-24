# ส่งงานระยะท้ายบิลและประกาศ FSC

ผู้ใช้สั่ง push main และ Supabase db push เมื่อ 24 ธันวาคม 2569 ขอบเขตคือค่าระยะเดียวทุกสาขา บิลหกประเภท Modal ตั้งค่า และข้อความประกาศห้าส่วนที่เว้นว่างได้ รวมการแก้จาก scrutinize รอบหนึ่งถึงรอบสี่

## ฐานข้อมูลจริง

ติดตั้งเฉพาะ 20261224020000_receipt_spacing_and_optional_notice.sql ไปยังโปรเจกต์ LanFlow psxwhhwjmolqperxrlzj ด้วย Supabase CLI 2.118.0 สำเร็จ ก่อนติดตั้ง dry run แสดงไฟล์นี้เพียงไฟล์เดียว และฟังก์ชัน valid_fsc_notice เดิมตรงกับ migration 20261217015000 หลังปรับเฉพาะ whitespace

ตรวจหลังติดตั้งผ่าน 10 เงื่อนไข ได้แก่ ตารางและค่าตั้งต้น 40 มม. revision 0, RLS, การปฏิเสธการเขียนตารางโดยตรง, การห้าม anonymous เรียก RPC, สิทธิ์ authenticated ของ RPC, ประกาศว่างที่ยอมรับแล้ว และข้อความในกรอบโหมดข้อความเองที่ยังบังคับกรอก ตรวจ dry run ซ้ำแล้วไม่มี migration ค้าง

## สำรองและการกู้คืน

สำรองก่อนติดตั้งอยู่ใน output/receipt-spacing/release-20261224 ซึ่งถูกละเว้นจาก Git มี schema-before.sql ขนาด 2,235,534 ไบต์ SHA-256 3008e07fa0bd976ec6b780d12477418f74cf45ebbd9a1b2da5edf218209fd3b2 และ restore-notice-function.sql ขนาด 1,207 ไบต์ SHA-256 ce1d499007247e5f8310f6590459cd5e249bdbb9c4b9517f35ca53845c3cbb08 พร้อม backup-manifest.json

สำรองนี้เป็นสคีมาและนิยามฟังก์ชัน ไม่มีสำรองแถวข้อมูลธุรกิจ หากมีการบันทึกข้อความว่างแล้ว ให้ใช้ forward fix และคงตัวอ่านที่รองรับค่าว่าง การคืนตัวตรวจเดิมจะปฏิเสธข้อมูลว่าง ไม่ควรย้อนฟังก์ชันหรือเว็บโดยละเลยข้อมูลที่ถูกยอมรับไปแล้ว

## หลักฐานก่อนส่ง

- npm run deploy:check ผ่านครบ รวม Isolated 2,915 ข้อ ข้ามเดิม 2 ข้อ และ auth-outage, lint, typecheck, source/import checks, production build, service worker และ bundle budget
- JavaScript แรกเข้า 322.8/323.0 kB
- ตรวจเฉพาะงานซ้ำ 112 ข้อ และตรวจ React จริง 320/736 พิกเซลผ่าน
- PDF 24 ฉบับจากหกประเภทผ่าน โดยแก้รหัส fixture มันแห้งเป็น dried_cassava และยืนยันหัวบิลถูกต้องครบสี่ค่าระยะ
- SQL ของงานในฐานแยกผ่าน 97 ข้อก่อนปล่อย การทดสอบฐานข้อมูลทั้งชุดและ concurrency บน CI ใช้ workflow quality-gates.yml ตามเดิม
- ผล Cloud preflight/postflight และ backup manifest อยู่ใน output/receipt-spacing/release-20261224 ส่วน log คำสั่งอยู่ในโฟลเดอร์ชั่วคราวของเครื่อง

ผล GitHub Actions และ Vercel ต้องอ่านจาก commit ที่ส่ง แยกจากการยืนยันว่า db push สำเร็จ

## แก้ปัญหาการเผยแพร่

commit แรก a31c1707 ผ่าน database-gate แต่ Vercel ไม่ผ่านงบ JavaScript และ web-gate พบตัวโหลดทดสอบเบราว์เซอร์ไม่รองรับ dependency และ dynamic chunk ที่เพิ่มมา แก้ helper PDF และกำหนด publicPath พร้อมเสิร์ฟ chunk ใน fixture โทรศัพท์แล้ว 13 กรณีในไฟล์ที่มีปัญหาผ่านทั้งหมด

ย้ายตัวสร้าง receipt model ไป src/lib/rubber-bills/receipt-model.ts และให้ cache/hook เรียกโดยตรง โดยรักษา API ส่งออกเดิมและเนื้อหาฟังก์ชันเดิม JavaScript แรกเข้าลดจาก 322.8 เป็น 318.0/323.0 kB บนเครื่อง Windows รอบใหม่ npm run deploy:check ผ่านครบ Isolated 2,915 ข้อ ข้ามเดิม 2 ข้อ และ UI จริงกับ PDF 24 ฉบับผ่านหลังแยกโมดูล ชุดเบราว์เซอร์รวมและ Cloud ต้องตรวจจาก commit แก้ไขอีกครั้ง

SQL ทั้งชุดในฐานแยกที่โหลด supabase/seed.sql ผ่าน 143 ไฟล์ 4,276 ข้อ และ database-gate ของ commit แรกผ่านทั้ง SQL, concurrency และ Route ไม่ต้องเพิ่ม migration สำหรับการแก้ frontend/test ครั้งนี้

## การเปิดใช้

หลังเว็บรุ่นใหม่พร้อม ให้เครื่องที่ใช้งานโหลดแอปรุ่นที่อ่านค่าว่างได้ก่อนเริ่มล้างข้อความประกาศ รวมเครื่องที่เปิดค้างและกลับจากออฟไลน์ โดยคงงานบิลค้างไว้ การวัดด้วยเครื่องพิมพ์จริงยังต้องตรวจที่ขนาด 100%

ดู [แผน](receipt-signature-spacing-plan.md), [ผลตรวจการพัฒนา](receipt-signature-spacing-verification.md) และ [ผล scrutinize](receipt-signature-spacing-scrutiny.md)
