# PDF บิลรับซื้อและเอกสารคิวภาษาลาว — ตรวจรับ Local

วันที่: 2026-12-16

สถานะ: ตรวจรับ Local ครบ 4 Phase แล้ว — full verify, UI smoke และ production PWA ผ่าน ไม่มีการ commit/push/deploy

## พฤติกรรมที่ทำแล้ว

- PDF บิลปกติของยาง หัวมัน และมันแห้ง รวมคิวทั่วไป คิวกำหนดเลขเอง และบัตรนัดชั่ง ใช้ลาวอัตโนมัติเมื่อค่าเปิดกีบล่าสุดที่เครื่องได้รับของสาขาเป็นเปิด ปิดกีบใช้ไทยเหมือนเดิม
- อ่าน bootstrap/cache revision เดิมแยกผู้ใช้และสาขา ไม่เพิ่ม API ตั้งค่าหรือ polling เลือกภาษาหนึ่งครั้งตอนเริ่มสร้างไฟล์ การแชร์ไฟล์ที่เตรียมไว้ซ้ำยังใช้ไฟล์เดิม
- แปลข้อความระบบและ label `ชั่งN` ที่รู้รูปแบบแน่นอนเฉพาะ PDF ข้อมูลกรอกเองยัง escape และคงต้นฉบับ สูตร ยอดเงินจริง สกุลเงิน เลขบิล และสำเนาบิลคงเดิม
- วันที่ลาวใช้ `DD/MM/YYYY` ปี ค.ศ. จากวันเวลาต้นทาง ตัวสร้างข้อมูลหน้าจอยังใช้ไทย/พ.ศ. ตามเดิม และนัดข้ามวันยังตรงเดิม
- จำนวนเงินลาวเป็นตัวอักษรมีเฉพาะทางเลือกเก่าที่ไม่มี `currencyPayment`; บิลบาท/กีบ/ผสมที่มีข้อมูลชำระยังแสดงยอดเงินจริงตามโครงสร้างเดิม
- ใบรับโอนจากสาขาบังคับไทย และไม่แปล HTML ของคูปอง FSC ที่ต่อท้ายบิลลาว
- ฟอนต์ลาว/ไทยถูกฝังเป็น data URL ถึงขั้น SVG/canvas ตรวจ TTF ก่อนใช้ รอฟอนต์ก่อนวัดเอกสาร และโหลดตัวช่วยฟอนต์แบบ dynamic เฉพาะเอกสารลาว เพื่อคงขอบเขต bundle ของผู้เรียก PDF อื่น
- Modals คิวผูก key กับผู้ใช้/สาขาเพื่อยกเลิกงานค้างเมื่อเปลี่ยนบริบท คงการจอง/คืนเลขบัตรนัดและวิธีแชร์/fallback ของแต่ละเส้นทาง

## หลักฐานทดสอบ

- Focused isolated 35/35: `output/lao-isolated-focused.log` ครอบคลุม 3 สินค้า × 3 วิธีจ่าย สำเนาเก่า ข้อความต้นฉบับ คิวเดิม และการเลือก revision
- Focused browser/render/FSC 6/6: `output/lao-browser-focused.log`; ข้อมูลยาว/ยอดใหญ่: `output/lao-long-large.log`
- Integration UI 4/4: `output/lao-ui-focused.log` ใช้ modals และ hooks จริง ไม่เขียนฐานข้อมูล ตรวจภาษาไทยบนหน้าจอ/ค.ศ. ใน PDF, ยกเลิกแล้วใช้เลขเดิม, แชร์ไฟล์เดิมซ้ำ และสลับสาขาระหว่างโหลดฟอนต์
- หลังแยก font loader: focused browser/แชร์เงินสด regression 27/27 (`output/lao-browser-after-split.log`)
- Whole UI smoke ก่อนแยก loader 84/84 (`output/lao-ui-smoke.log`); รอบสุดท้ายหลังแยก loader ผ่าน 84/84 (`output/lao-ui-smoke-final.log`)
- Production PWA รอบสุดท้าย 1/1: `output/lao-pwa-final.log` ตรวจ anonymous font endpoints และ protected near-miss, revisioned Workbox cache ตามกลไก readiness เดิม แล้วตัดเครือข่าย reload และสร้าง PDF ด้วย source renderer จริงครบทั้งบิล/คิว/คูปอง 7 ตัวอย่าง โดยไม่ mock font fetch
- Full verify รอบก่อนแยก loader พบ dependency grouping regression; หลังแก้แล้ว `npm run verify` รอบสุดท้ายผ่านครบ lint/types/source-size/import/auth-outage, isolated 2,438 ผ่าน/2 ข้ามเดิม, build/SW/bundle (`output/lao-verify-final.log`)
- Build หลังแยก font loader และ bundle gate ผ่าน: `output/lao-build-final.log`, `output/lao-budget-final.log` — initial route 315.8/320 KiB, Time/Payroll 122.9 KiB raw/28.8 KiB gzip ภายใต้เพดานเดิม ไม่มีการเพิ่มเพดาน
- `git diff --check` ผ่าน และ source-size ratchet คง `RubberBillsModule.tsx` ที่ 819 บรรทัดตามเพดานเดิม

## ไฟล์ตรวจภาพจริง

`output/pdf/lao-production/` มี PDF และ PNG ที่เรนเดอร์กลับด้วย Poppler: `font-proof`, `rubber`, `cassava`, `dried_cassava`, `queue`, `custom-queue`, `appointment`, `rubber-coupon` และกรณีข้อมูลยาว `rubber-long-large` (ข้อมูลสมมติทั้งหมด) ตรวจอักษรลาว ตัวหนา ไทยปะปน วันนัดข้ามวัน และคูปองไทยแล้ว

## Scrutinize / baseline-ui

- ใช้ตัวสร้างบิล/คิวและ primitives เดิม ไม่มีปุ่มเลือกภาษา หน้าจอใหม่ แอนิเมชัน หรือระบบตั้งค่าใหม่
- Trace: `RubberBillsModule.handlePrint` → ภาษา ณ เริ่มสร้าง → receipt snapshot resolver เดิม → renderer เฉพาะบิลปกติ → `usePurchasePdfShare` → image-PDF engine; auto-print ใช้ callback ผ่าน registration เดิม จึงได้กฎภาษาเดียวกัน
- Trace คิว: callback ภาษาสาขา → build เฉพาะ PDF → renderer → `useSharePdf`; build ของ preview หน้าจอไม่รับภาษาใหม่ เลข/วันที่นัดและ rollback ยังคงเส้นทางเดิม
- สถานะ setting ที่ดึงจาก cache ไม่ใช่การรับประกันข้อมูลสดจากอีกเครื่องทันที คำจำกัดความนี้ตรงกับเอกสารแผน
- การทดสอบ PWA ตรวจ static asset readiness และ PDF pipeline บน production origin ไม่ใช้ข้อมูลธุรกิจจริงหรืออ้างว่าเป็นการทดสอบธุรกรรมฐานข้อมูลทั้งแอป
- การแก้ font guard และ bundle grouping มี repro, differential และหลักฐาน debugger/baseline ใน [debug ledger](lao-pdf-debug-ledger.md)
- Verdict: ship (Local implementation) — ตรวจเส้นทางภาษา/snapshot/คิว/แชร์และฟอนต์ถึงไฟล์จริงแล้ว ไม่มี finding ที่ต้องแก้ก่อนส่งมอบในขอบเขตนี้

## ขอบเขตส่งมอบ

งาน Local เท่านั้น ไม่มี API/schema/migration ใหม่ ไม่แก้ยอดข้อมูล ไม่ commit/push/deploy อัตโนมัติ ยังไม่ได้ตรวจเครื่องพิมพ์หรือ OS share sheet บนมือถือจริง

## Scrutiny follow-up — 2026-12-16

[ผลสแกน Business Logic / Route](lao-pdf-scrutiny.md) พบและแก้ cancellation ที่รอ optional font module กับ damaged-font cache poisoning โดยทำ repro และตรวจ cache ด้วย debugger ก่อนแก้ ตรวจ unused แบบ strict ไม่พบรายการที่ต้องลบ และไม่พบปัญหา Route เพิ่ม หลังแก้ตรวจรวมใหม่ผ่าน isolated 2,439/2 skips เดิม พร้อม lint/types/build/SW/bundle, UI smoke 85/85 และ production PWA 1/1 หลักฐาน `output/lao-scrutiny-*.log` ผลก่อนหน้าในเอกสารนี้เป็นประวัติการตรวจแต่ละรอบ
