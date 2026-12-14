# แก้บิลที่ผูกเอกสาร — Business Logic / Route scrutiny รอบสอง

13 ธันวาคม 2026 ตรวจต่อจาก `docs/locked-purchase-correction-scrutiny.md` เน้นวงจรสร้าง/ลบรายงาน การจับคู่หลักฐานจริง และการสลับผู้ใช้/สาขาระหว่างจ่ายส่วนต่าง เป้าหมายคือรายงานรับรู้การจ่ายจริงครั้งเดียวและคำสั่งเก่าไม่กระทบหน้าต่างของบริบทใหม่

## ทางแก้ที่เล็กกว่า

ใช้ report cutoff และสมาชิกเดิมเพื่อตัดสินว่าสลิปแยกเข้ารอบได้หรือถูกนับในเลขโอนทั้งรายการแล้ว ใช้ state ของหน้าต่างเดิมเก็บเจ้าของ และตรวจ identity ใน callback แทนการเพิ่มระบบคำสั่ง/คิว/abort manager อีกชุด ให้ parser ของ Route จับคู่กับ report_items ที่โหลดมาอยู่แล้ว

## หลักฐานก่อนและหลังแก้

| ลำดับ/สมมติฐาน | ทดลองและผลก่อนแก้ | ข้อแก้และ control |
| --- | --- | --- |
| 1 — นับสลิปซ้ำเมื่อโอนยังไม่เข้ารายงาน | สร้าง correction และเพิ่มสลิปสามสินค้า พบ reportable_items มีทั้ง bank_transfer_source และ purchase_transfer_supplement ของการจ่ายชุดเดียวกัน รายงานแรกได้สลิปซ้ำสามรายการ | `20261213014000_purchase_correction_transfers.sql`: supplementary source ต้องมี active whole-transfer report และ created_at หลัง cutoff ของรอบนั้น; สลิปก่อนรอบแรกอยู่ใน whole transfer เท่านั้น |
| 2 — ลบแล้วสร้างรายงานใหม่ทำให้สลิปที่นับแล้วกลับมาซ้ำ | เพิ่มการสร้างสองรอบ ลบรอบสลิปแล้วลบรอบโอนเต็ม และสร้างใหม่ | ยึด active report/cutoff จึงคืนเฉพาะสลิปของรอบที่ลบ ถ้าลบรอบโอนต้นทางจะรวมสลิปทั้งหมดในโอนเต็ม และไม่สร้าง supplementary แยกซ้ำ ผ่านทั้งสามสินค้า |
| 3 — ข้อมูล RPC ดูถูกชนิดแต่ไม่ครบ/ไม่ตรง report | Route ตอบ 200 เมื่อ supplements ว่างทั้งที่ report_items มีสมาชิก, ส่ง UUID สลิปอื่น หรือคืนสลิปเดิมสองแถว | `parsePurchaseTransferEvidence` รับ expected transfer/slip IDs จาก Route ตรวจจำนวน ความครบถ้วน ความเป็นสมาชิก ไม่ซ้ำ และยอดเงินเท่ากับสลิปนั้นก่อนเผยแพร่ รายการปกติ/empty envelope ที่ไม่มี supplements ยังผ่าน |
| 4 — หน้าต่างจ่ายส่วนต่างค้างหลังสลับบริบท | ทดสอบ MoneyTransferModule จริงใน browser โดยจำลอง hooks อ่านข้อมูล พบ dialog ยังแสดงเมื่อเปลี่ยน branch หรือ account | เก็บ ownerUserId พร้อม transfer, กรองขอบเขตก่อน render และล้าง state ใน effect ของ owner/location เดิม ไม่ reset โมดูลอื่นทั้งหน้า |
| 5 — คำตอบเก่าปิด dialog ใหม่ | ส่ง RPC ค้างไว้ สลับสาขา เปิด dialog ใหม่ แล้วตอบ RPC เดิม พบหน้าต่างใหม่หาย | callback ปิดเฉพาะ state object ที่เป็นคำขอเดิม; browser regression ยืนยันหน้าต่างใหม่ยังอยู่หลัง response เก่าและ React render |
| 6 — รับ null acknowledgement เป็นผลสำเร็จ | mock RPC คืน data:null/error:null แล้วพบ dialog ปิดและผู้ใช้ลอง UUID เดิมไม่ได้ | ตรวจ slipId/transferId ของ acknowledgement ให้ตรงที่ส่งก่อนถือว่าสำเร็จ ถ้ายังยืนยันไม่ได้ให้แสดง error และ retry UUID/body เดิม; mock control ใช้ acknowledgement จริงที่ echo IDs |

ไม่พบ unused imports/locals/parameters เพิ่มในขอบเขต TypeScript จาก strict scan จึงไม่มีการลบ production code เพิ่มในรอบนี้

## Breadcrumbs ของ fixture

- Fixture SQL รันหลาย report RPC ใน transaction เดียว ทำให้ created_at=now() เท่ากันและลำดับ UUID ส่งผลต่อข้อห้ามลบรายงานล่าสุด ตั้ง created_at=clock_timestamp() เฉพาะข้อมูลทดสอบเพื่อจำลองคนละ RPC transaction ไม่แก้กติกาลบรายงานจริง
- UI harness ที่เพิ่มทั้งโมดูลต้องกำหนด webpack publicPath สำหรับ inline bundle และ mock mutation objects ให้มี isPending ก่อนทำ repro จริง ความล้มเหลวจาก harness สองจุดนี้ไม่ใช่บั๊ก Production
- หลังแก้ harness แล้ว การสลับบริบท/late response/null acknowledgement ล้มเหลวจากพฤติกรรมจริงก่อนแก้ และผ่านเมื่อแก้ component/Route ที่ระบุ

## วิธีตรวจซ้ำ

- `node scripts/verify-locked-purchase-corrections.mjs --concurrency`
- SQL regression 11 ชุดเดิมผ่าน harness พร้อม migrations วันที่ 20261213
- `npx playwright test --config=playwright.isolated.config.ts`
- `npx playwright test --config=playwright.ui-smoke.config.ts tests/locked-purchase-ui.spec.ts`
- strict TypeScript unused scan, lint, source-size, build, service-worker และ bundle budget

ฐาน SQL เป็น schema-only แยกและข้อมูลสมมติ ส่วน API/UI จำลองขอบเขตข้อมูลตามที่ระบุ ยังไม่ได้ติดตั้ง Local หลัก/Cloud หรือ deploy ผลตรวจรวมบันทึกต่อด้านล่างเมื่อเสร็จ

## ผลตรวจรวม

- SQL ฟีเจอร์138 assertions และ SQL regression เดิม11ชุด/360 assertions ผ่าน รวมการรายงานครั้งแรก/สลิปเพิ่ม/ลบและสร้างรายงานใหม่
- Isolated/API2,276 passed / 2existing skips; UI6 passed รวม branch/account switch, late response, unconfirmed acknowledgement และหน้าจอ390/1280px
- Strict TypeScript unused scan, lint, source-size, production build, service-worker และ bundle budget ผ่าน First-load313.3KiBต่ำกว่าเพดาน320KiB
- Concurrencyไม่มีdeadlock ยังใช้ statement_timeout2s/lock_timeout250ms รอบที่รันพร้อมbuild/testsวัด export conflict602ms และ branch serialization502–611msรวมDocker ตัวเลขนี้รวม overhead/loadของเครื่อง ไม่ใช่เวลารอlockของSQLอย่างเดียว

Verdict: ship ในขอบเขตโค้ดที่ตรวจ ไม่พบ blocker ค้างจากกรณีรอบนี้ ยังไม่มีการติดตั้งบนฐานใช้งานจริงหรือ deploy
