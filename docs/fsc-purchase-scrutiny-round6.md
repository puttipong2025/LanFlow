# รีวิว Business Logic และ Route ของ FSC รอบหก

ตรวจเมื่อ 17 ธันวาคม 2569 ด้วย scrutinize และ debug-mantra

## ขอบเขตและแนวทาง

ติดตาม Route คิว → การรับ FSC_REJECTED → IndexedDB → ปุ่มแก้และฟอร์ม → mutation บันทึกคำสั่งใหม่ รวมถึง revision, idempotency และการรอยืนยันผล ใช้กลไกแก้ร่างเดิมและแก้เงื่อนไขเพียงบรรทัดเดียว ไม่เพิ่มระบบ retry หรือชั้นสถานะใหม่

## ปัญหาที่แก้แล้ว

src/hooks/useRubberBills.ts:198 เคยยอมแก้ร่าง failed เฉพาะ failureHttpStatus=400 แต่ Route ส่ง FSC_REJECTED ได้ทั้ง 400, 403 และ 409 ตัวรับคิวเก็บร่างที่ถูกปฏิเสธก่อนรับงานเป็น failed โดย serverSubmissionAttempted=false และ local-feed เปิด canCorrectSyncFailure ตาม failureCode แล้ว ดังนั้นปุ่มแก้และหน้าฟอร์มใช้ได้ แต่การกดบันทึกหลังถูกปฏิเสธด้วย 403/409 ยังติดเงื่อนไข !correcting

แก้บรรทัด 199 ให้ยอมรับ failureCode=FSC_REJECTED เช่นเดียวกับเงื่อนไขแสดงปุ่มแก้ โดยยังต้องเป็น failed รายการเดียวและ operation เดียวกัน กลไกเดิมตรวจคำสั่งที่เคยส่งและยังไม่ยืนยันผล ตรวจ snapshot จากอีกหน้าต่าง และบังคับออนไลน์ก่อนแก้ร่างคิวกลาง จากนั้นสร้าง commandId/idempotencyKey ใหม่ โดยใช้ expectedRevisionNo ของร่างเดิมและอ่าน context ล่าสุด

## หลักฐานและลำดับทดลอง

- ก่อนแก้ ขยายทดสอบเดิมที่ตรวจเพียง canCorrectSyncFailure ให้เรียก useRubberBillMutations จริงไปถึง IndexedDB กรณี 400 ผ่าน แต่ 403/409 ล้มเหลวตอนบันทึก: output/fsc-verification/round6-repro.log
- ใช้ข้อมูล FSC เก่า basePrice=20, rate=1.5, price=21.5, revision=1 แล้วแก้เป็น rate=2, price=22, revision=2 พร้อมน้ำหนัก 1,000 กก. ทดสอบว่าคำสั่งใหม่มียอด 22,000 บาท ร่าง failed ถูกแทนด้วย pending และ commandId ใหม่ โดย revision บิลเดิมยังเป็น 0 และ context ใช้ generation=7/queueVersion=9
- ตรวจสมมติฐานเรียงตามหลักฐาน: เงื่อนไข correcting รับ HTTP ไม่ครบ, คำสั่งยังรอยืนยัน, context revision ไม่ตรง, และ snapshot ถูกเปลี่ยนอีกหน้าต่าง ตัวควบคุม 400 ใช้เส้นทางเดียวกันแล้วผ่าน ทุกกรณีมี failed และ serverSubmissionAttempted=false และข้อผิดพลาดเกิดก่อนอ่าน context จึงยืนยันเงื่อนไข HTTP เป็นจุดที่ขาด
- เพิ่มกรณีไม่ใช่ FSC_REJECTED, serverSubmissionAttempted=true, ออฟไลน์ และ status=conflict ต้องยังบันทึกไม่ได้และ payload เดิมไม่เปลี่ยน
- ระหว่างเพิ่มทดสอบ ปรับ assertion ให้จับข้อความข้อผิดพลาดจาก Promise ข้าม VM และเพิ่ม type narrowing ของผล mutation ข้อผิดพลาดสองส่วนนี้อยู่ใน test harness ไม่มีการแก้ production เพิ่มเพื่อให้ทดสอบผ่าน
- หลังแก้ ชุดคิว ฟื้นการซิงก์ งานเบื้องหลัง พิมพ์ทันทีและฟอร์ม FSC ผ่าน 152 ข้อ: round6-targeted-final.log

## Dead Code และผลตรวจ

ไม่พบฟังก์ชัน ตัวแปร หรือ import ที่ไม่ได้ใช้ในส่วนที่ตรวจ จึงไม่มีรายการลบ ตรวจ noUnusedLocals/noUnusedParameters ผ่าน หลักฐานอยู่ที่ output/fsc-verification/round6-unused-final.log

npm run verify ผ่าน 2,471 ข้อ ข้าม 2 รายการเดิม ผ่าน lint, typecheck, source size, build, service worker และ bundle budget (first load 317.7/320.0 kB) หลักฐานอยู่ที่ output/fsc-verification/round6-verify.log

ไม่มีการแก้ Route หรือเพิ่ม migration ในรอบนี้ ยังไม่ได้เผยแพร่ Production การตรวจ Android 8.7 นิ้วกับเครื่องพิมพ์จริงยังคงค้างตาม Daily
