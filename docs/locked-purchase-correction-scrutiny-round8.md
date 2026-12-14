# แก้บิลที่ผูกเอกสาร — Business Logic / Route scrutiny รอบแปด

วันที่14ธันวาคม2026 ตรวจยอดจ่ายจริง สลิปจ่ายเพิ่มและการคงสถานะหลังแก้บิล พร้อมunused scan

## ทางแก้ที่เล็กกว่า

แก้เฉพาะ `getMoneyTransferPaymentSummary` ที่นำข้อมูลtransferจากserverมาแสดง โดยคงสถานะpartial/overpaidที่serverยืนยันหากมีส่วนต่างจริงเมื่อคำนวณเป็นสตางค์ ไม่เปลี่ยนlegacy `deriveMoneyTransferStatus` ซึ่งใช้toleranceกับdraftทั่วไป และไม่เพิ่มRPC/workflow/permission

## ปัญหาและเส้นทาง

อนุมัติแก้บิล → SQLคำนวณสถานะจากnumericจริง → money transfer read model → `getMoneyTransferPaymentSummary` → MoneyTransferModuleสถานะ/ยอดคัดลอก/ปุ่มเพิ่มสลิป

SQLถือdue1,000และจ่าย999.99เป็นpartial และจ่าย1,000.01เป็นoverpaid แต่summaryเรียกderiveที่ยอมต่าง0.01บาท ประกอบกับfloating pointทำให้ตัวอย่างนี้differenceประมาณ0.00999999999999 จึงกลายเป็นpaid ปุ่มเพิ่มสลิปมีเงื่อนไขsummary.status=partial ทำให้แนบสลิป0.01เพื่อปิดยอดไม่ได้ในรายงานที่ล็อกแล้ว

แก้ให้summaryคำนวณdifferenceด้วยจำนวนเต็มสตางค์ของยอดธนาคาร/เงินสาขา/ยอดต้องจ่าย และเมื่อderiveได้paidแต่serverระบุpartial/overpaidตรงกับทิศทางส่วนต่างจริง ให้คงสถานะserverนั้น สถานะcancelled, legacy advance/draft toleranceและzero-due rulesเดิมยังผ่านcontrols

## Ledger

| สมมติฐาน / การทดลอง | หลักฐาน / ข้อสรุป |
| --- | --- |
| SQLอาจถือจ่ายครบ, readmodelไม่ส่งstatus, UIhidebuttonผิด หรือsummarytoleranceกลบส่วนต่าง | Source traceSQLใช้numericเปรียบเทียบตรง, mapperคงtransfer_status; unitที่ส่งpartial/overpaidยืนยันแล้วกลับpaidทั้งสองกรณี ปัญหาอยู่summaryก่อนrender |
| Unit red run |2fail/6pass: due1,000 paid999.99/1,000.01แสดงpaid; derive tolerance controlsเดิมผ่าน จึงไม่เปลี่ยนกติกาderiveทั่วระบบ |
| Browser red run |Moduleจริงพร้อมpartial fixture999.99/1,000ไม่มีปุ่มเพิ่มสลิปทั้งที่reportLockมีและonline ใช้เส้นทางcomponentจริงเพื่อยืนยันผลกระทบต่อaction |
| SQL control |สร้างtransfer/billจริงสามสินค้าในsavepoint อนุมัติแก้dueเป็น1,000และpaid999.99ต้องpartial เพิ่มslip0.01ต้องpaid และpaid1,000.01ต้องoverpaid; rollbacksavepointsเพื่อไม่เปลี่ยนfixtureปลายทางของชุดเดิม |
| ทางแก้ที่ไม่เลือก |ไม่ลดtoleranceของdraftทุกชนิดหรือเชื่อstatusserverโดยไม่เทียบยอด เพราะอาจเปลี่ยนกติกาเดิม/แสดงสถานะstale เลือกคงเฉพาะpartial/overpaidที่สอดคล้องส่วนต่างจริง |
| หลังแก้ / differential controls | Browser12กรณีผ่าน รวมปุ่มเพิ่มสลิปของยอด0.01ที่ล้มก่อนแก้; SQL193assertionsผ่านรวม9กรณีsatangจริงสามสินค้า และเพิ่มunitตรวจpartial/overpaidที่รวมbranch cash100บาททั้งสองทิศทาง คงlegacy derive tolerance controlsเดิม |

## Dead Code

ไม่พบunusedเพิ่มเติม ไม่ลบderive/status helpersที่ยังใช้กับdraftและฟอร์มทั่วไป ไม่แก้guardsหรือwrappersที่ยังเป็นเจ้าของcall graph

## ผลตรวจรับ

- SQLฟีเจอร์193assertionsผ่าน รวมสามสินค้า: correctionเหลือ0.01, append0.01ปิดยอด และoverpaid0.01 ไม่มีproductionSQL/schemaเปลี่ยนรอบนี้
- Isolated/API2,296 passed / 2existing skips รวมunitเพิ่ม4กรณีที่มี/ไม่มีbranchcash สถานะzero-due/advance/cancelledและlegacy toleranceเดิมยังผ่าน
- BrowserUI12passed รวมปุ่มเพิ่มสลิปของยอด0.01, malformed review recovery, retryและ390/1280px
- Strictunused/types, lint, source-sizeและimport-directionผ่าน ไม่พบunusedเพิ่ม
- Productionbuild/offline assets/service-worker/bundle budgetผ่าน First-load313.4KiB/320KiB
- SQLregression360/concurrencyรอบเจ็ดเป็นหลักฐานเดิม ไม่อ้างว่ารันใหม่รอบนี้ ไม่มีการเปลี่ยนSQL/worker/Route

คำสั่งหลัก: `node scripts/verify-locked-purchase-corrections.mjs`, `npm run test:isolated`, Playwrightไฟล์`tests/locked-purchase-ui.spec.ts`, strictTypeScript unused scan, lintและscriptsตรวจsource/import

SQLเป็นschema-onlyแยก/synthetic fixtures UIเป็นcomponentจริงกับcontrolledRPC/hooks ไม่มีการติดตั้งLocalหลัก/Cloudหรือdeploy

Verdict: ship ในขอบเขตที่ตรวจ สถานะและปุ่มจ่ายเพิ่มไม่กลบส่วนต่างจริง0.01บาท และregressionผ่าน ขั้นตอนreleaseยังไม่ได้ทำ
