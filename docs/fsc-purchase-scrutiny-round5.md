# รีวิว Business Logic และ Route ของ FSC รอบห้า

ตรวจเมื่อ 17 ธันวาคม 2569 ด้วย scrutinize และ debug-mantra

## ขอบเขตและแนวทาง

ติดตามข้อมูลประกาศ FSC จากหน้าตั้งค่า ผ่าน parseFscSettings และ parseFscNotice ไป save_fsc_coupon_settings รวมถึง snapshot ใน Route บิลปกติและคิวซิงก์ ตรวจการตรวจสิทธิ์ ขนาด HTTP ความขัดแย้ง revision และการจัดประเภทข้อผิดพลาด ใช้ตัวตรวจ isPostgresText ที่มีอยู่แล้วแทนเพิ่มการดักรหัส SQL แยกทุก Route

## ปัญหาที่แก้แล้ว

parseFscNotice ใน src/lib/rubber-bills/fsc-purchase.ts:27 เคยตรวจชนิด ความยาวและช่องว่าง แต่ยอมรับ NUL และ UTF-16 surrogate ที่ไม่ครบคู่ JSON.parse รับข้อความที่ escape เหล่านี้ได้ และตัวอ่าน HTTP ยืนยัน UTF-8 ของ body ก่อน JSON.parse จึงไม่กันกรณีนี้ PostgreSQL ปฏิเสธข้อความดังกล่าวขณะแปลง JSONB ด้วย 22P05/22P02 ก่อนเข้าฟังก์ชัน SQL ทำให้ Route ตั้งค่าและบิลตอบ 503 แทนปฏิเสธข้อมูลผิด

แก้ตัวตรวจร่วมที่บรรทัด 33 ให้ใช้ isPostgresText ก่อนยอมรับประกาศ ส่งผลให้หน้าตั้งค่าปฏิเสธก่อนส่ง Route ตั้งค่าและ Route บิลตอบ 400 ก่อน RPC คิวส่ง FSC_REJECTED พร้อม command identity ตามกลไกเดิม ไม่เพิ่ม migration และไม่เหมารวมข้อผิดพลาดฐานข้อมูลอื่นเป็นข้อมูลผิด

ภาษาไทย อิโมจิที่มี surrogate ครบคู่ การขึ้นบรรทัด การตัดช่องว่าง และขอบเขตความยาวเดิมยังใช้งานได้

## ลำดับทดลองและสมมติฐาน

1. ก่อนแก้ ทดสอบตัวตรวจและ Route ตั้งค่าล้มเหลว 2 ข้อ ส่วน Route คิวล้มเหลว 1 ข้อ: round5-repro.log และ round5-bill-repro.log
2. ทดสอบ PostgreSQL ในเครื่องแบบอ่านอย่างเดียว: ข้อความปกติและคู่ surrogate ของอิโมจิผ่าน NUL ได้ 22P05 ส่วน high/low surrogate เดี่ยวได้ 22P02: round5-postgres-repro.log
3. สมมติฐานหลักคือขาดการตรวจข้อความที่ PostgreSQL รองรับ ยืนยันด้วยกรณีสั้นเพียงไม่กี่อักขระ ตัดสาเหตุขนาด body/ความยาวออก ข้อมูลทั้งหมดเดินทางเป็น ASCII escape ที่ถูกต้อง จึงตัดสาเหตุ UTF-8 ของ body เสียออก ไม่พบเหตุให้เปลี่ยนตัวอ่าน HTTP หรือข้อจำกัด SQL
4. ใช้ source trace ผ่านตัวอ่าน body → JSON.parse → ตัวตรวจ → RPC เนื่องจากการล้มเหลวอยู่ที่การแปลงพารามิเตอร์ JSONB ข้ามขอบเขตฐานข้อมูล ทดสอบชนิดอักขระทีละกรณีโดยไม่ใส่ instrumentation ใน production
5. หลังแก้ ชุดตั้งค่า FSC ฟอร์มจริง การพิมพ์ และ Route คิวผ่าน 80 ข้อ: round5-targeted.log ทดสอบครบ 5 ช่องประกาศ × 3 รูปแบบอักขระต้องห้าม และตรวจว่าจำนวน RPC เป็นศูนย์ พร้อมกรณีรับภาษาไทย/อิโมจิ/ขึ้นบรรทัด

## Dead Code และผลตรวจ

ตรวจการเรียกใช้ export ของ FSC เพิ่มเติม ไม่พบฟังก์ชัน ตัวแปร หรือ import ที่ไม่ได้ใช้งาน จึงไม่มีรายการลบ ไม่เปลี่ยนกฎราคา การอนุมัติ และ snapshot บิลที่ถูกต้อง

npm run verify ผ่าน 2,468 ข้อ ข้าม 2 รายการเดิม ผ่าน lint, typecheck, source size, build, service worker และ bundle budget (first load 317.7/320.0 kB) ตรวจ noUnusedLocals/noUnusedParameters ผ่าน หลักฐานอยู่ที่ output/fsc-verification/round5-verify.log และ round5-unused.log

ยังไม่ได้เผยแพร่ Production ไม่ได้เปลี่ยนฐานข้อมูลจริง และยังค้างตรวจ Android 8.7 นิ้วกับเครื่องพิมพ์จริงตาม Daily
