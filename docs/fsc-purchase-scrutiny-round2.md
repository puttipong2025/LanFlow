# รีวิว Business Logic และ Route ของ FSC รอบสอง

ตรวจเมื่อ 17 ธันวาคม 2569 ด้วย scrutinize และ debug-mantra

## ขอบเขตและแนวทาง

ตรวจเส้นทางข้อมูลเก่าและข้อมูลที่เข้าผ่าน RPC โดยตรง ตั้งแต่ Route คิวและซิงก์ไปถึง assert_fsc_purchase และตัวสร้างใบเสร็จ แนวทางที่เล็กที่สุดคือใช้ตัวอ่าน metadata ที่มีอยู่ก่อนคำนวณเงินเพิ่ม และเพิ่มการตรวจโครงสร้างที่ฐานข้อมูล โดยไม่แก้สูตรคำนวณน้ำหนักและยอดจ่าย

## ปัญหาที่ทำซ้ำและแก้แล้ว

1. metadata ของ normal/legacy เคยออกจาก assert_fsc_purchase ก่อนตรวจโครงสร้าง จึงส่งราคาผิดชนิดหรือผิดขอบเขตผ่าน RPC โดยตรงได้ เมื่อราคาใน metadata เป็น 1e308 ตัวสร้างใบเสร็จนำไปคูณหน่วยย่อยแล้วเกิด RangeError แม้ราคาแถวชั่งจริงเป็น 20 บาท แก้ SQL ให้ทุกประเภทผ่านการตรวจชนิด ขอบเขต และความสัมพันธ์ของราคา และให้ buildRubberBillReceiptModel ใช้เฉพาะ snapshot ที่ parseFscPurchase ตรวจผ่าน
2. current_rubber_bill_payload ของบิลเก่าส่ง purchaseFsc เป็น JSON null แต่ Route และ SQL เคยมองเป็น metadata ผิดรูป แก้ให้ JSON null หมายถึงไม่มี snapshot บิลที่บันทึกสิทธิ์ FSC แล้วจะยังถูกปฏิเสธหากพยายามแทน snapshot ด้วย null

## ลำดับทดลอง

| กรณี | ก่อนแก้ | หลังแก้ |
| --- | --- | --- |
| metadata normal มีราคาผิดชนิดผ่าน helper SQL | ไม่ปฏิเสธ | FSC_INVALID |
| metadata legacy ไม่ครบช่อง | ไม่ปฏิเสธ | FSC_INVALID |
| metadata normal ราคา 1e308 | พิมพ์เกิด RangeError | พิมพ์ยอดจริงและไม่มีคำชวนสมัครจากข้อมูลผิด |
| purchaseFsc เป็น JSON null ของบิลเก่า | Route 400 และ SQL ปฏิเสธ | รับเป็นข้อมูลที่ไม่มี snapshot |
| ใช้ null ลบสิทธิ์ FSC ที่บันทึกแล้ว | ปฏิเสธ | ยังคงปฏิเสธ |

ค่า string ที่แปลงเป็นราคาไม่ได้ถูกสูตรเดิมแปลงเป็นศูนย์ จึงยังไม่พิสูจน์ว่าตัวพิมพ์พัง ใช้ค่าตัวเลขที่ยัง finite แต่คูณหน่วยย่อยแล้วล้นเพื่อแยกผลของ metadata ออกจากราคาจริงในแถวชั่ง และได้กรณีทำซ้ำที่แน่นอน

การทดสอบ Route ซิงก์ตรวจ persisted identity หลัง RPC ด้วย ต้องจำลองขอบเขตการอ่านนี้ครบในการทดสอบ กรณี fixture ขาด from() เคยให้ผล 503 จาก mock และแก้ fixture แล้ว โดยไม่มีการลดการตรวจ identity ในโค้ดจริง

## Dead Code

ลบเงื่อนไขตรวจชนิด documents ที่ไม่มีทางเข้า หลังการตรวจกลางยืนยันว่าเป็น array แล้ว ไม่พบฟังก์ชัน ตัวแปร หรือ import ที่ไม่ได้ใช้จากการตรวจ TypeScript noUnusedLocals/noUnusedParameters

## หลักฐานและสถานะ

ชุด Route/การคำนวณที่เกี่ยวข้องผ่าน 62 ข้อ และกรณี null ที่ครอบคลุมทั้ง Route คิวกับ Route ซิงก์ผ่าน ฐานข้อมูลตั้งค่า 18 ข้อและการซื้อ FSC 28 ข้อผ่าน รวม 46 ข้อ

เพิ่ม forward migration 20261217012000_fsc_snapshot_validation.sql โดยคง migration เก่าไว้ ใช้ scripts/test-fsc-purchase-db.py สร้างฐานทดสอบใหม่และติดตั้ง migration ตามลำดับ

ชุดตรวจรวมรอบสุดท้ายผ่าน 2,461 ข้อ ข้าม 2 รายการเดิม ผ่าน lint, typecheck, build, source size, service worker และ bundle budget ดู output/fsc-verification/round2-verify-final.log และ round2-*.log สำหรับกรณีก่อนและหลังแก้ ยังไม่ได้ใช้ migration กับฐานจริง

แหล่งโค้ดหลักคือ src/components/rubber-bills/bill-display.ts, src/app/api/lanflow/rubber-bills/queue/route.ts, src/app/api/lanflow/rubber-bills/route.ts และ supabase/migrations/20261217012000_fsc_snapshot_validation.sql
