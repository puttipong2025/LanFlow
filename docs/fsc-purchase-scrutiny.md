# รีวิว Business Logic และ Route ของ FSC

ตรวจเมื่อ 17 ธันวาคม 2569 ใช้ scrutinize และ debug-mantra

## เป้าหมายและขอบเขต

ตรวจตั้งแต่การตั้งค่า การสร้างและแก้บิล Route คิว การรับงาน SQL และการกู้ร่าง แนวทางที่ใช้คือแก้การตรวจข้อมูลและการแยกข้อผิดพลาดในระบบเดิม ใช้คิวเดิมและ migration แบบเพิ่มไฟล์

## ปัญหาที่ทำซ้ำและแก้แล้ว

1. ตัวตรวจประกาศ SQL ใช้ bool_and ที่ข้าม NULL ทำให้ข้อมูลที่มีเพียง headline ผ่านได้ ยืนยันโดยเรียก helper ในฐานทดสอบแล้วได้ true แก้ใน 20261217011000_fsc_notice_required_fields.sql ให้ทุกช่องที่จำเป็นผ่านเงื่อนไขเอง ทดสอบ RPC โดยลบแต่ละช่องจากประกาศที่ถูกต้อง
2. Route คิวคืน 503 สำหรับ FSC_SETTINGS_CHANGED, FSC_PRICE_INVALID และข้อผิดพลาดธุรกิจ FSC อื่น ทำให้เครื่องลูกข่ายลองส่งร่างเดิมซ้ำ แก้ fscPurchaseIssue, Route คิวและ Route ซิงก์ ให้ตอบ 400/403/409 พร้อมรหัสและตัวระบุคำสั่ง ตรวจ metadata ก่อน RPC คิวรับเฉพาะข้อผิดพลาดที่ผูกตรงคำสั่งปัจจุบัน ส่วนความล้มเหลวที่ไม่ทราบสาเหตุยังลองใหม่ได้
3. ร่าง FSC ที่ไม่เคยได้รับการรับงานยังล็อก snapshot เดิม และข้อผิดพลาด 409 ไม่เปิดปุ่มแก้ร่าง แก้ local-feed และ RubberBillModal ให้แก้ร่างที่พิสูจน์แล้วว่าไม่ได้รับงานได้ ดึงค่าตั้งรายสาขามาอัปเดต cache หลังข้อขัดแย้ง แล้วเลือกเอกสารและสูตรใหม่ บิลที่บันทึกสำเร็จแล้วคงราคาเดิม
4. สถานะปุ่มรูปแบบบิลยางยังอ้างสวิตช์คูปองหัวมัน แก้ BranchFscCouponSettings ให้ใช้โหมด normal/choice เป็นตัวแสดงสถานะ

## การไล่เส้นทางและผลทดลอง

- ไม่พบ debugger ที่แนบกับ Route และ worker ของฐานทดสอบได้ใน harness นี้ จึงใช้ source trace ผ่าน Route → RPC → response classification → IndexedDB → local-feed → form และผลทดลองที่ทำซ้ำได้
- ทดลองแยกความผิดพลาดเครือข่ายออกจากข้อมูล FSC โดยคง request เดิมแล้วเปลี่ยนเฉพาะผล RPC ข้อผิดพลาดที่ไม่รู้จักยังเป็น 503 ข้อผิดพลาด FSC ที่กำหนดไว้เป็น 400/403/409
- ทดสอบว่ารหัสปฏิเสธที่อ้าง commandId อื่นทำให้คำสั่งปัจจุบันล้มเหลวไม่ได้ และการตรวจ actor เกิดก่อนส่งผลปฏิเสธ FSC
- ก่อนแก้ กรณี Route/คิวใหม่ล้มเหลว 7 ข้อ หลังแก้ผ่าน 7 ข้อ การกู้ร่างล้มเหลวอีก 2 ข้อก่อนแก้และผ่านหลังแก้ สถานะปุ่มผิดทำให้ทดสอบล้มเหลว 1 ข้อก่อนแก้
- หลักฐานแต่ละรอบอยู่ที่ output/fsc-verification/scrutiny-repro.log, scrutiny-fixed.log, scrutiny-draft-repro.log, scrutiny-draft-fixed.log และ scrutiny-mode-repro.log
- ชุดที่เกี่ยวข้องผ่าน 182 ข้อ ทดสอบการกู้ร่างและคิวหลังแก้เพิ่มเติมผ่าน 69 ข้อ ฐานข้อมูลใหม่ที่ติดตั้ง migration ตามลำดับผ่าน 40 ข้อ
- ตรวจด้วย TypeScript noUnusedLocals/noUnusedParameters ไม่พบตัวแปร ฟังก์ชันภายใน หรือ import ที่ไม่ได้ใช้ จึงไม่มีรายการลบ การอ้างถึง exported helpers และ trigger functions ตรวจเทียบกับจุดเรียกแล้ว

## แหล่งโค้ด

- src/lib/rubber-bills/fsc-purchase.ts
- src/app/api/lanflow/rubber-bills/queue/route.ts
- src/app/api/lanflow/rubber-bills/route.ts
- src/lib/rubber-bills/central-sync.ts
- src/lib/rubber-bills/local-feed.ts
- src/components/rubber-bills/RubberBillModal.tsx
- src/components/admin/BranchFscCouponSettings.tsx
- supabase/migrations/20261217011000_fsc_notice_required_fields.sql

ผลรีวิวรอบนี้แก้ปัญหาที่ทำซ้ำได้ในเครื่องแล้ว ยังไม่ได้ใช้ migration กับฐานจริง และการตรวจอุปกรณ์จริงยังคงค้างตาม Daily
