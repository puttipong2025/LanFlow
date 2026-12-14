# หลักฐานตรวจการยกเลิกบิลรับซื้อ

พัฒนาและตรวจรับตาม `docs/locked-purchase-cancellation-plan.md` และ Daily วันที่ 14 ธันวาคม 2026 ติดตั้ง forward migration `20261214010000_purchase_bill_cancellations.sql` บน Cloud LanFlow แล้ว ส่วนบันทึกรอบสแกนด้านล่างเป็นประวัติก่อนการปล่อยงาน ดูผลล่าสุดที่หัวข้อ Release วันที่ 14 ธันวาคม 2026

## การทดลองเงินสด

1. ทำซ้ำด้วยฐานทดสอบที่สร้างสามบิลสินค้า ชนิดละ 4,000 บาท ปิดสถานะบิลยางและสร้างรายรับคืน 4,000 บาทผ่านแบบเดิม ผลเงินสาขาเป็น -4,000 บาท จากค่าที่ควรเป็น -8,000 บาท ยืนยันว่าจ่ายเดิมหายและรับคืนถูกนับเพิ่ม
2. เพิ่มการยกเลิกที่เก็บฐานจ่ายเดิม สร้างคืนเงินผ่านบัญชีส่วนต่างเดิม และเก็บผลอนุมัติ การทดสอบเงินสดทั้งสามสินค้าและอนุมัติซ้ำผ่าน 17 ข้อ
3. เพิ่มกรณีโอน 4,000 บาทและโอน 3,000 พร้อมสด 1,000 บาท ยืนยันสลิปเดิมและการคืนเงินสด ผ่าน 22 ข้อ
4. เพิ่มเลือกบิลใหม่ใช้จ่ายล่วงหน้าและคำขอใช้ยอดซ้ำ ผ่านกรณีธนาคาร แต่พบบิลที่เคยอนุมัติแก้ไขละเมิดข้อกำหนด revision ตอนยกเลิก ปรับการเพิ่ม revision ของข้อมูลอนุมัติให้สอดคล้อง
5. เคสบิลเคยลด 4,000 เป็น 3,800 แล้วรับคืน 200 บาท ยังมีผลต่าง 200 บาทต่อบิล การตรวจ legacy cash กับ currency view พบการแทนที่ชื่อชนิด enum ไม่รองรับ search_path ที่แสดงชื่อแบบไม่ระบุ public ปรับรูปแบบให้รองรับทั้งสองแบบ แล้วชุดยกเลิกผ่าน 37 ข้อ

## หลักฐานตรวจรับ

- `supabase/tests/purchase_cancellation_test.sql` ผ่าน 134 ข้อในฐาน schema clone แยกจากฐานใช้งานจริง ครอบคลุมทั้งสามสินค้า เงินบาท กีบ การจ่ายผสม จ่ายบางส่วน เงินสดในรายการรวมที่แยกไม่ได้ และการอนุมัติจริงผ่าน worker รวมใช้เครดิต เพิ่มสลิป และ replay/สิทธิ์หลัง cleanup ประวัติ (ผลรอบที่เจ็ด)
- `scripts/verify-locked-purchase-corrections.mjs --cancellation-concurrency` ใช้ PostgreSQL สอง session ทดสอบใช้ยอดจ่ายล่วงหน้าพร้อมกัน เกิดผลครั้งเดียว และอนุมัติคำขอที่สำเร็จแล้วพร้อมกันคืนผลเดิมโดยรักษาสลิป
- `supabase/tests/locked_purchase_correction_test.sql` ผ่าน 206 ข้อพร้อม migration ยกเลิก และ `--concurrency` ผ่านการล็อกเที่ยว การปิดรอบ การอนุมัติ สลิปเพิ่ม และการแข่งขันกับการลบคำขอ
- `npm run test:isolated` รอบที่หกผ่าน 2,318 ข้อ ข้าม 2 ข้อเดิม มีการสร้าง PDF จริงด้วย PDFKit และฟอนต์ของโครงการ ตรวจข้อความการยกเลิกและจำนวน -4,000 จากไฟล์ที่สร้างแล้ว รอบที่เจ็ดตรวจ Route เพิ่มเฉพาะขอบเขตได้ 44 ข้อผ่าน โดยไม่รัน isolated ทั้งหมดซ้ำ
- `npm run test:ui-smoke` ผ่าน 58 ข้อในรอบพัฒนา แล้วตรวจ `tests/locked-purchase-ui.spec.ts` รอบที่หกได้ 23 ข้อผ่าน รวมคีย์บอร์ด พับทีละแถว ปุ่มบิลทั่วไป หน้าคำขอคืนเงิน ผลตอบกลับ เครดิตชุด และเพิ่มสลิปของเครดิตโอนล้วนที่ยังไม่เข้ารายงาน
- ตรวจครบทุกขั้นของ `npm run verify` โดยแยกรันส่วนที่เหลือหลัง auth-outage timeout: lint, types, source-size, import direction, isolated 2,318 ข้อ/2 ข้อข้ามเดิม, build, offline assets 177 รายการ, service worker และ bundle budget หน้าแรก 313.4 KiB จากเพดาน 320 KiB ผ่าน ตัวตรวจ auth-outage แยก cold compilation ออกจาก compiled request budget 30 วินาทีแล้วผ่าน ทั้งสองครั้งต้อง HTTP 200/login shell และไม่มี Supabase requests

## กติกาและขอบเขตที่ตรวจแล้ว

- คำขอยกเลิกใช้ inbox และการอนุมัติเดิม เฉพาะ Super Admin/System Manager มี fingerprint ของบิล รายงาน เที่ยว และสลิป ตรวจซ้ำภายใน transaction หลังล็อกสาขาและแถวข้อมูล
- ปุ่มพับอ่าน `purchase_locked` จาก feed ที่ตกแต่งข้อมูลต่อหน้า การเปิดเที่ยวใช้การนำทางเดิมของแอป Dialog ผูกกับเจ้าของบัญชี สาขา และตัวบิล การส่งซ้ำระหว่างคำขอ pending คืนคำขอเดิม
- เงินสดรับคืนใช้ฐานจ่ายเดิมและยอดส่วนต่างที่เกิดขึ้นแล้ว บัญชียังนับยอดจ่ายเดิมหลังยกเลิก บันทึกจำนวนเงินสดที่รับคืนในรายการโอนเพื่อแยกออกจากยอดชำระที่ยังใช้ได้
- การใช้จ่ายล่วงหน้าล็อกรายการโอนและบิล ใช้บิลที่ผ่านเงื่อนไขเลือกบิลเดิม บันทึกความเชื่อมโยงในรายการโอน สำหรับชุดรวมสร้างรายการลูกให้ผูกบิลใหม่และคำนวณจากหลักฐานจ่ายจริงรวมเครดิตของรายการลูกเดิม
- รายงานปิดรอบใช้ snapshot ก่อนยกเลิก รายงานปัจจุบันใช้ entity `purchase_cancellation` ผูกบิลเดิมเพียงครั้งเดียว ค่าในหน้า Preview และ PDF มาจากข้อมูลและสูตรจัดกลุ่มร่วมกัน
- เที่ยวที่ยังมี active source อ้างบิลจะระงับคำขอยกเลิก รวมถึงเที่ยวที่ปลายทางรับและส่งต่อแล้ว ให้จัดการต้นทางผ่านขั้นตอนส่งออกเดิมจนไม่มีการอ้างบิลค้างก่อน การยกเลิกบิลเก็บเอกสารการส่งจริงไว้
- การทดสอบ fixture รายงานใช้ตัวนับเอกสารให้สอดคล้องกับรายงานที่สร้างด้วย SQL โดยตรง ส่วนการทดสอบ PDF ปรับเฉพาะ module adapter และ typed-array realm ของ test harness ให้ใช้ PDFKit ตัวจริง

## ผลรีวิวครบเส้นทาง

- ป้องกันเงินสดคืนซ้ำหลังนำเครดิตไปผูกบิลใหม่และยกเลิกบิลใหม่นั้น โดยหักยอดเงินสดที่เคยคืนแล้วก่อนคำนวณ พร้อมทดสอบวงจรยกเลิกซ้ำและตรึงยอดเงินสดเดิมในรายการโอน
- ชุดโอนรวมใช้เครดิตจากสลิปที่เคยจ่ายให้รายการลูกก่อนรวมชุดได้ โดยสลิปอยู่ที่รายการเดิมและคำนวณสถานะจ่ายล่วงหน้าให้ตรงกันทั้งข้อมูลชุดและรายการแสดงผล
- การขอยกเลิกตรวจงานแก้ไขหรือลบที่ยังค้างในคิวซิงก์ ป้องกันคำขอสองทางเปลี่ยนบิลเดียวกัน การอ่านผลกระทบตรวจสิทธิ์สาขาด้วย
- เก็บฐานเงินสดและหลักฐานรายงานผ่านระบบเดิม เพิ่ม transaction การยกเลิกและการเลือกเครดิตในฐานข้อมูล แล้วใช้ inbox, ตัวเลือกบิล และสูตร Preview/PDF ที่มีอยู่

ผลตัดสินพร้อมส่งมอบใน working tree โดย migration ใหม่รอติดตั้งบน Cloud

## รอบสแกน Business Logic และ Route วันที่ 14 ธันวาคม 2026

เป้าหมายคือให้วงจรยกเลิก ใช้จ่ายล่วงหน้า แล้วแก้บิลใหม่คำนวณเงินถูกต้อง และให้รายงานกับหน้าจอยืนยันผลตามข้อมูลจริง การแก้ครั้งนี้ใช้ตัวคำนวณสถานะและตัวตรวจ UUID ที่ระบบมีอยู่

สมมติฐานที่ตรวจตามลำดับประกอบด้วยการนับเงินสดคืนแล้วซ้ำในฐานข้อมูล สถานะผิดเฉพาะ UI การแก้บิลไม่สำเร็จ และการสูญเสียประเภทลูกค้าระหว่างเก็บ snapshot กับอ่านรายงาน ใช้ SQL fixture ตรวจค่าที่เก็บจริงและ Route fixture ที่ระบุประเภทผู้ค้าโดยตรง ฐานทดสอบไม่มีส่วนขยาย PL/pgSQL debugger จึงไล่ source และใช้ผลทดสอบหักล้างสมมติฐาน

1. ก่อนแก้ SQL พบเฉพาะบิลจ่ายโอน 3,000 บาทร่วมเงินสด 1,000 บาทที่คืนไปแล้ว เปลี่ยนยอดบิลใหม่เป็น 3,000 บาทกลับเป็น `overpaid` ทั้งที่ควร `paid` กรณีควบคุมโอน 4,000 บาทยังเป็น `overpaid` ถูกต้อง Trace ไปถึง `private.restate_purchase_transfer` ซึ่งยังใช้เงินสดเดิมเต็มจำนวน ปรับให้หัก `purchase_cash_returned` ใน migration ใหม่
2. ก่อนแก้ snapshot ผู้ค้าของทั้งสามสินค้าไม่มี `customer_class` และ Route จัดเป็น `farmer` ทั้งรายงานเดิมและรายการปรับรอบใหม่ เพิ่มประเภทลูกค้าใน snapshot และใช้ค่านี้เมื่ออ่านรายงาน รวมค่าที่ยังไม่จัดประเภทเป็น null เพื่อรักษากลุ่มเดิมเมื่อทะเบียนลูกค้าเปลี่ยน
3. ก่อนแก้ Dialog ยกเลิกและใช้จ่ายล่วงหน้าปิดเมื่อ RPC ส่งเพียงสถานะสำเร็จ แต่ไม่มีรหัสรายการที่ยืนยันได้ เพิ่มการตรวจรหัสบิล รหัสคำขอ หรือ revision ตามแต่ละคำสั่ง พร้อมรักษาเหตุผลและบิลที่เลือกเมื่อผลตอบกลับไม่ครบ
4. ทดสอบ UI ครั้งแรกของจ่ายล่วงหน้าค้างที่ `check()` เพราะชื่อ checkbox เปลี่ยนเมื่อเลือก ปรับ test ให้ click แล้วตรวจสถานะที่ชื่อหลังเลือก จากนั้นยืนยันว่าผลตอบกลับไม่ครบทำให้ Dialog ปิดก่อนแก้ และคงข้อมูลไว้หลังแก้
5. ลบเงื่อนไข DELETE ที่ไม่มีทางเข้าถึงภายในแขนง UPDATE ของ `private.guard_reported_entity` ผ่าน migration ใหม่ ตรวจการอ้างอิง RPC และ lint แล้วไม่พบ import หรือตัวแปร unused เพิ่มในขอบเขตนี้
6. พบรายการโอนที่เคยคืนเงินสดแล้วและกลับมาค้างจ่าย ยังไม่มีปุ่มเพิ่มสลิปหากยังไม่เข้ารายงาน ทดสอบ browser ยืนยันว่าปุ่มหาย ปรับเงื่อนไขแสดงปุ่มให้ใช้ทางเพิ่มสลิปเดิมได้ในกรณีนี้ด้วย
7. TypeScript ตรวจพบว่า revision ของรายการโอนเป็น optional เพิ่มการตรวจ revision ก่อนส่งคำสั่งและตรวจผลตอบกลับ เทียบกับ revision ที่ผ่านการตรวจแล้ว

ผลตรวจหลังแก้ผ่าน SQL ยกเลิก 96 ข้อและ regression 206 ข้อพร้อม concurrency, focused UI 20 ข้อ และ `npm run verify` ซึ่งรวม isolated 2,303 ข้อพร้อม 2 ข้อข้ามเดิม ผลตัดสินผ่านหลังแก้ ยอดโอนอ้างอิงเงินสดที่ยังไม่คืนและรายงานคงประเภทลูกค้าเดิมตาม snapshot

## รอบสแกน Business Logic และ Route ครั้งที่สอง — 14 ธันวาคม 2026

เป้าหมายคือส่งคำขอยกเลิกใหม่ได้หลังผู้อนุมัติลบคำขอเดิม โดยใช้ inbox และ replay guard เดิม การเปลี่ยนเฉพาะ key ตอนสร้างคำขอใหม่มีขอบเขตเล็กกว่าการเปลี่ยนระบบ retention หรือเพิ่มสถานะคำขอใหม่

สมมติฐานเรียงตามความเป็นไปได้คือ key ของคำขอเดิมถูก retire, unique constraint ชนคำขอที่ยังอยู่, revision ของบิลเปลี่ยน และ fingerprint ของสลิปไม่คงที่ ไม่มี PL/pgSQL debugger ในฐานทดสอบ จึงตรวจ source trace ร่วมกับ SQL fixture ที่ใช้ transaction และ savepoint

1. เพิ่มกรณีเปลี่ยนยอดสลิประหว่างรออนุมัติทั้งสามสินค้า ผ่านการปฏิเสธ stale fingerprint และไม่สร้างผลยกเลิก จึงหักล้างข้อสงสัยว่าการอนุมัติใช้หลักฐานเก่าโดยไม่ตรวจซ้ำ
2. กรณีควบคุมส่งคำขอ pending ซ้ำคืนคำขอเดิมทั้งสามสินค้า แต่หลังเรียก `delete_rubber_bill_approval_request` แล้วส่งใหม่ที่ revision เดิม เกิด `APPROVAL_REQUEST_EXPIRED_REPLAY` จาก `private.reject_expired_approval_request_replay` ก่อน insert ไม่ใช่ unique constraint หรือ revision conflict: การลบคำขอเก็บ key ไว้ใน `private.approval_request_replay_guards` ส่วนคำขอยกเลิกใช้ key จาก bill/revision เดิม
3. เพิ่ม UUID ใน key เฉพาะตอน insert คำขอใหม่ ยังคงค้นหาและคืนคำขอ pending เดิมภายใต้ branch/bill/advisory lock ผ่านทั้งสามสินค้าโดยไม่เปลี่ยน replay guard หรือ migration ที่ติดตั้งแล้ว
4. หลังแก้ SQL ยกเลิกผ่าน 103 ข้อ พร้อม concurrent advance และ approval replay; regression แก้บิลผ่าน 206 ข้อพร้อม concurrency; Route 35 ข้อและ lint ผ่าน ไม่พบ Dead Code เพิ่มในเส้นทางที่ตรวจ รอบนี้ไม่มีการแก้ UI จึงใช้ผล UI/full verify รอบก่อนเป็นหลักฐานเดิม ไม่อ้างว่าได้รันใหม่

ผลตัดสินผ่านหลังแก้ใน working tree; migration `20261214010000_purchase_bill_cancellations.sql` ยังรอติดตั้งบน Cloud

## รอบสแกน Business Logic และ Route ครั้งที่สาม — 14 ธันวาคม 2026

เป้าหมายคือให้ใบโอน 80 มม. แสดงยอดปัจจุบันตรงกับหน้ารายการ โดยยังแสดงเงินสดเดิม ยอดรับคืน และหลักฐานธนาคาร ใช้ `getMoneyTransferPaymentSummary` ที่มีอยู่แทนเพิ่มสูตรสำหรับใบพิมพ์อีกชุด

เส้นทางที่ตรวจคือ `get_money_transfer_detail` → `mapMoneyTransferRow` → การเพิ่มรายละเอียดต้นทางใน `MoneyTransferModule` → `buildMoneyTransferReceiptModel` → HTML preview/แชร์ PDF รวมถึง Route อ่านรายงานและสูตรสถานะชุดโอน สมมติฐานเรียงตามลำดับคือใบพิมพ์ใช้เงินสดเดิมโดยไม่หักรับคืน, mapper ทำข้อมูลรับคืนหาย, สลิปถูกนับซ้ำ และปัญหาเกิดเฉพาะ HTML formatter ใช้ fixture ที่ป้อนข้อมูลตรงเข้า builder และตรวจค่าตัวเลขก่อน render เพื่อแยกสมมติฐานเหล่านี้

1. เพิ่มกรณีรับคืน 0, 300 และ 1,000 บาท โดยสลิปเดิมเท่ากัน ก่อนแก้ผ่านกรณีควบคุม 0 แต่ส่วนต่างอีกสองกรณีเกินจริง 300 และ 1,000 บาท (11 ผ่าน/2 ไม่ผ่าน) บิลและสลิปไม่หาย ปัญหาเกิดก่อน formatter ในสูตร `slipTotal + branchPaidAmount - netAmountToPay`
2. ไล่จาก summary ของฐานข้อมูลพบเครดิตสลิปที่เก็บในรายการลูกหลังยกเลิกถูกส่งมาที่ `bundlePaidTotal` แต่ builder รวมเฉพาะสลิปของ parent เพิ่มกรณีจ่ายครบและจ่ายล่วงหน้า ซึ่งก่อนแก้ไม่รวมเครดิต 300 บาททั้งคู่ (13 ผ่าน/2 ไม่ผ่าน) ตัวเลข summary ใน fixture ถูกต้องและสลิป parent ยังรวม 1,000 บาท จึงตัดข้อสงสัยว่าเป็นสลิปซ้ำหรือ mapper
3. ใช้ payment summary เดิม โดยให้ยอด bank ของรายการเดี่ยวอ้างสลิปจริงในรายละเอียด และรายการชุดอ้าง `bundlePaidTotal` แสดงเงินสดรับคืนและเครดิตรายการลูกเป็นคนละแถวกับหลักฐานเดิม ส่วนต่างและยอดจ่ายล่วงหน้าใช้ยอดที่ยังใช้ได้
4. การตรวจ types รอบแรกพบชื่อ field ใน fixture ใหม่ผิด (`allocatedAmount` แทน `allocatedTotal`) แก้เฉพาะ fixture; focused print/state/Route ผ่าน 60 ข้อหลังแก้ ไม่ได้เปลี่ยน schema หรือกติกาการอนุมัติในรอบนี้

ผลตรวจสุดท้าย `npm run verify` ผ่าน lint, types, source-size, import direction, auth-outage, isolated 2,308 ข้อพร้อม 2 ข้อข้ามเดิม, build, offline assets 177 รายการ, service worker และ bundle 313.4 KiB จากเพดาน 320 KiB ไม่พบ unused เพิ่มในเส้นทางที่ตรวจ

ผลตัดสินผ่านหลังแก้ใน working tree: ใบโอนใช้ยอดชำระร่วมกับหน้ารายการและแสดงหลักฐานรับคืน/เครดิตแยกกัน ผล SQL 103/206 ข้อพร้อม concurrency และ focused UI 20 ข้ออ้างการตรวจรอบก่อน เนื่องจากรอบนี้ไม่เปลี่ยน SQL หรือ Dialog; migration ยกเลิกยังรอติดตั้งบน Cloud

## รอบสแกน Business Logic และ Route ครั้งที่สี่ — 14 ธันวาคม 2026

เป้าหมายคือบันทึกชุดโอนที่เก็บเครดิตหลังยกเลิกได้โดยไม่แก้หลักฐานเดิม และให้ค่าที่ฐานข้อมูล หน้าชุด และ cache ตรงกัน ใช้ `payment_bundle_summary` และ shared invalidation เดิม ลดสูตรและคำสั่ง refresh ที่ซ้ำกัน

สมมติฐานตามลำดับคือการ upsert สลิปเดิมเปลี่ยนเฉพาะ timestamp จนชน guard, การบันทึกนับเฉพาะสลิป parent โดยไม่รวมเครดิตลูก, หน้าชุดแสดง cache เก่า และสูตร UI ไม่รวมเครดิต การตรวจ SQL ใช้ schema clone กับ savepoint และ source trace เนื่องจากไม่มี PL/pgSQL debugger ในฐานทดสอบ กรณี frontend ใช้ QueryClient จริงและ browser harness ของ component

1. Fixture จำลองหลักฐานจาก transaction ก่อนหน้าโดยตั้ง `updated_at` เก่าก่อนยกเลิก ครั้งแรกติด bundle guard ระหว่างเตรียม fixture จึงใช้ mutation context ของชุดเฉพาะขั้นเตรียมข้อมูล แล้วปิดก่อนทำคำสั่งทดสอบ หลังนั้นบันทึกสลิปที่ไม่เปลี่ยนข้อมูลล้มเหลวจาก `guard_cancelled_purchase_payment` ทั้งก่อนและหลังใช้เครดิต
2. ข้าม upsert เมื่อข้อมูลสลิปทุกช่องที่จะบันทึกเท่ากัน ทำให้ no-op save ผ่านโดยไม่เปลี่ยน timestamp แต่พบสถานะ advance กลายเป็น overpaid และ paid กลายเป็น partial จึงตัดสมมติฐานว่า guard เป็นสาเหตุเดียว ตัวนับใน save ยังใช้เฉพาะ bank slips ของ parent
3. เปลี่ยนยอด bank ที่ใช้บันทึกให้มาจาก `payment_bundle_summary` และรักษา advance เมื่อ due เป็นศูนย์และมี cancellation evidence หลังแก้ SQL ผ่าน 109 ข้อพร้อม concurrency รวม assertion ที่ timestamp เดิมไม่เปลี่ยนและการเปลี่ยนยอดสลิปจริงยังถูกปฏิเสธ Regression แก้บิล 206 ข้อพร้อม concurrency ผ่าน
4. QueryClient ที่ตั้ง `staleTime: Infinity` ยืนยันว่า shared refresh ไม่ invalidate bundle detail/candidates/customer options เพิ่ม invalidation ให้ส่วนกลาง โดย candidates/customer options จำกัดสาขา และลบ invalidation ซ้ำสามคำสั่งจาก `usePaymentBundleMutations` การลองรันครั้งแรกเลือกไฟล์ที่ไม่ได้อยู่ใน isolated config จึงย้าย regression ไปไฟล์ branch-invalidation ที่รันจริง
5. Browser harness รอบแรก timeout ขณะ compile ก่อนเข้า assertion ปรับ timeout เฉพาะ beforeAll เป็น 90 วินาที การทำซ้ำต่อมายืนยันว่าชุด due 12,000 บาทที่จ่าย parent 9,000 และมีเครดิตลูก 3,000 ยังเปิดให้คัดลอกยอดค้างที่ไม่ควรมี ปรับยอดชำระให้รวมเครดิตคงเดิมกับสลิปใน draft และแสดงเครดิตแยกจากยอดชำระรวม

Focused UI ผ่าน 21 ข้อ รวมกรณีเครดิตลูก 3,000 บาทร่วมสลิป parent 9,000 บาทแล้วไม่มียอดค้างให้คัดลอก `npm run verify` ผ่าน lint/types/source-size/import direction แต่ dev server ของ auth-outage ไม่เปิดพอร์ตภายใน 30 วินาทีก่อนเริ่มทดสอบ login จึงรัน auth-outage และขั้น isolated/build/SW/bundle ที่เหลือต่อแบบลำดับ โดยไม่เปลี่ยนเกณฑ์ของ auth-outage

6. การรัน auth-outage ซ้ำเปิด server ได้ใน 15.7 วินาที แต่ request แรกหมดเวลา 30 วินาทีระหว่าง `Compiling /login` โดย upstream requests เป็นศูนย์ จึงแยกตรวจ isolated/build/SW/bundle ต่อก่อน แล้วลอง auth-outage เดิมอีกครั้งท้ายงาน ไม่เพิ่ม timeout ของ login และไม่อ้างว่าการตรวจนี้ผ่านจากผลรอบก่อน

7. Isolated รอบรวมผ่าน 2,308 ข้อและข้าม 2 ข้อเดิม แต่มี static contract เดิมหนึ่งข้อยังตรวจ string ของ invalidation ใน hook แม้ย้ายไปจุดกลางแล้ว เปลี่ยนข้อนี้ให้เรียก hook จริงผ่าน boundary mocks และตรวจว่าทั้งสาม mutation ส่ง scope ถูกต้อง พร้อมรอ shared refresh จบก่อนคืนผล โดย regression ที่ใช้ QueryClient จริงตรวจการ invalidate ของส่วนกลางแยกไว้อยู่แล้ว

Focused contract และ cache regression ผ่าน 36 ข้อหลังแทน static assertion เดิม ส่วน build ผ่าน production types, สร้าง offline assets 177 รายการ, service worker และ bundle budget 313.4/320 KiB ผ่าน ผล isolated รอบรวม 2,308 ข้อบวกข้อที่เคยล้มเหลวซึ่งตรวจผ่านใน focused run รวมครอบคลุม 2,309 ข้อ โดยมี 2 ข้อข้ามเดิม ไม่อ้างว่าได้รัน isolated ทั้งหมดซ้ำหลังเปลี่ยน test นี้

8. Auth-outage ครั้งสุดท้ายผ่าน `/login` HTTP 200 ใน 29,160 ms และไม่มี request ไป Supabase โดยใช้ timeout เดิม ยืนยันว่ารอบก่อนหน้าติดเวลาเริ่ม server/compile และรอบนี้ตรวจครบแล้ว

ผลตรวจรอบที่สี่ผ่าน SQL ยกเลิก 109 ข้อและ regression 206 ข้อพร้อม concurrency, focused UI 21 ข้อ, focused contract/cache 36 ข้อ, lint/types/source-size/import direction, isolated ครอบคลุม 2,309 ข้อพร้อม 2 ข้อข้ามเดิมตามผลรวมและ targeted rerun, production build/SW/bundle และ auth-outage ไม่พบ unused เพิ่ม ลด invalidation ซ้ำสามคำสั่งโดยรวมไว้ส่วนกลาง

ผลตัดสินผ่านหลังแก้ใน working tree: การบันทึกชุดคงหลักฐานและเครดิตถูกต้อง migration ยกเลิกยังรอติดตั้งบน Cloud

## รอบสแกน Business Logic และ Route ครั้งที่ห้า — 14 ธันวาคม 2026

เป้าหมายคือให้รายงานใช้ snapshot ยกเลิกที่ครบและตรงกับสมาชิกของรายงานเท่านั้น ใช้รูปแบบ parser ของหลักฐานโอนเดิมและตัวตรวจ UUID/timestamp ที่มีอยู่ เพิ่มการตรวจที่ขอบเขต RPC ก่อนใช้สูตร Preview/PDF เดิม โดยไม่เปลี่ยนกติกาทางบัญชีหรือ schema

สมมติฐานตามลำดับคือ TypeScript cast ไม่ได้ตรวจข้อมูล runtime, สูตร `number()` ทำข้อมูลผิดรูปแบบเป็นศูนย์, membership ของรายการรายงานไม่ครบ และ fixture เดิมไม่มี entity ปรับยอดครบถ้วน Trace คือ GET รายงาน → อ่าน report_items → RPC cancellation → cast/array check → original map/negative adjustments → Preview/PDF การทดสอบ Route ใช้ VM source module และแทนเฉพาะ Supabase boundary เพื่อทำผลตอบกลับผิดรูปแบบซ้ำได้ ตรวจด้วย source trace และผลตอบกลับจริงของ Route

1. เพิ่ม membership fixture `purchase_cancellation` ให้ตรงกับกรณีปรับยอดที่ทดสอบ แล้วรันกรณีควบคุมเดิม 35 ข้อซึ่งยังผ่าน กรณีใหม่ 6 ข้อทั้งหมดกลับได้ HTTP 200 ได้แก่ adjustment เป็น string, timestamp เสีย, net_total ไม่ใช่ตัวเลข, รหัสบิลนอกชุด, adjustment ซ้ำ และ original snapshot ที่ไม่มี original item อยู่ในรายงาน ยืนยันว่าการ cast กับตรวจเฉพาะ array ไม่ป้องกันข้อมูลผิด และตัวแปลง number จะซ่อนยอดเสียเป็นศูนย์ได้
2. เพิ่ม parser ตรวจรูปแบบแต่ละรายการ, UUID/timestamp, ตัวเลข finite/nonnegative, flag boolean, membership และรายการซ้ำ รวมทั้งจำนวน adjustment ต้องครบตาม report_items คืนรหัสบิลที่ normalize แล้วเพื่อจับคู่ UUID แบบไม่แยกตัวพิมพ์ใหญ่เล็ก ลบ type assertion และ array check เดิมที่ถูกแทนด้วยการตรวจ runtime

3. หลังแก้ Route ผ่าน 43 ข้อ รวม missing adjustment และ case-insensitive UUID เพิ่มอีกสองข้อ กรณี Preview/PDF ตัวจริงเดิมยังผ่าน ข้อมูลเสียถูกปฏิเสธก่อนคำนวณยอด แทนการใช้ศูนย์หรือรายการซ้ำ
4. `npm run verify` ผ่าน lint/types/source-size/import direction แต่ auth-outage หมดเวลา request 30 วินาทีระหว่าง compile login (compile 23.8 วินาที, upstream requests เป็นศูนย์) จึงตรวจ auth-outage เดิมซ้ำและรัน isolated/build/SW/bundle ต่อเป็นลำดับ โดยไม่เปลี่ยน timeout หรือยกเว้นการตรวจ
5. Auth-outage รอบซ้ำผ่าน login HTTP 200 ใน 28,060 ms และไม่มี request ไป Supabase โดยใช้เกณฑ์เดิม
6. Isolated รอบรวมหลังแก้ผ่าน 2,317 ข้อ และข้าม 2 ข้อเดิม รวม regression ของการ refresh ชุดที่ปรับในรอบก่อนและ Route ใหม่ทั้ง 43 ข้อ

ผลตรวจรอบที่ห้าผ่าน Route 43 ข้อและ isolated รอบรวม 2,317 ข้อพร้อม 2 ข้อข้ามเดิม, lint/types/source-size/import direction, auth-outage หลังรันซ้ำ, production build, offline assets 177, SW และ bundle 313.4/320 KiB ไม่พบ unused เพิ่มในขอบเขตที่ตรวจ ผล SQL 109/206 พร้อม concurrency และ UI 21 ข้อเป็นหลักฐานรอบที่สี่ เนื่องจากรอบนี้เปลี่ยนเฉพาะการอ่านรายงานและการตรวจข้อมูล RPC

ผลตัดสินผ่านหลังแก้ใน working tree: รายงานปฏิเสธ snapshot ผิดรูปแบบ นอกชุด ซ้ำ หรือ adjustment ไม่ครบก่อนเผยแพร่ยอด migration ยกเลิกยังรอติดตั้งบน Cloud

## รอบสแกน Business Logic และ Route ครั้งที่หก — 14 ธันวาคม 2026

เป้าหมายคือจ่ายยอดค้างหลังนำเครดิตโอนล้วนไปผูกบิลใหม่ได้ โดยเก็บสลิปเดิมและใช้ RPC เพิ่มสลิปที่มีอยู่ ใช้ cancellation evidence เดิมคำนวณ boolean ใน list/detail แทนเพิ่มตารางหรือสถานะการจ่ายใหม่ และให้ UI ปิดทางแก้/ลบที่ guard ฐานข้อมูลปฏิเสธอยู่แล้ว

สมมติฐานเรียงตามลำดับคือปุ่มเพิ่มสลิปตรวจเฉพาะรายงานหรือเงินสดรับคืน, RPC ไม่อนุญาตกรณีโอนล้วน, ข้อมูล marker หายระหว่าง mapping และกรณีจำลองมีรายงานล็อกต่างจากรายการจริง Trace คืออนุมัติยกเลิก → private.purchase_cancel_transfers → apply_purchase_advance → get_money_transfer_list/detail → mapMoneyTransferRow → action predicate → append_purchase_transfer_slip ใช้ SQL schema clone กับ browser harness เพื่อแยกการอ่าน marker ออกจากคำสั่งจ่ายจริง ไม่มี PL/pgSQL debugger ในฐานทดสอบ จึงตรวจ source และผล SQL โดยตรง

1. Browser fixture โอน 4,000/บิล 4,200 ไม่มี report lock และไม่มีเงินสดรับคืน ไม่พบปุ่มเพิ่มสลิป ส่วนกรณีควบคุมเดิมที่มีคืนเงินสดหรือ report lock มีปุ่มตามเดิม SQL ใหม่ 6 assertions พบว่า list/detail ไม่ส่ง marker ทั้งสามสินค้า แม้ private cancellation evidence มีจริง
2. เพิ่ม `has_purchase_cancellation` ให้ JSON ของ list/detail จาก indexed existence query ภายใน RPC เดิม map เป็น `hasPurchaseCancellation` และใช้เปิดปุ่มเพิ่มสลิปเมื่อ partial ปุ่มแก้/ลบของรายการโอนเดี่ยวที่มีหลักฐานถูกปิดพร้อมคำอธิบาย ส่วนการดูชุด การเลือกบิลใช้ advance และปุ่มบิลทั่วไปใช้ทางเดิม การตรวจเบื้องต้นผ่าน SQL 115 ข้อพร้อม concurrency และ browser 22 ข้อ
3. เพิ่มวงจร SQL นำ advance ไปใช้ แล้วแก้ยอดบิลใหม่เป็น 5,000 บาทและเพิ่มสลิปผ่าน RPC เดิม รวมกรณีคืนเงินสดแล้ว เพิ่ม mapping/control สำหรับรายการธรรมดา เพื่อหักล้างข้อสงสัยว่า backend ไม่รองรับหรือการแก้ UI กระทบรายการทั่วไป
4. การรันวงจรเพิ่มสลิปครั้งแรกพบเฉพาะ cassava ที่เคยคืนเงินสด 1,000 บาทยังเก็บสถานะ `branch_and_transfer` แทน `paid` แม้ bank slips ครบ 5,000 บาทและสูตรยอดหักเงินคืนถูกต้องแล้ว ส่วนสินค้าโอนล้วนอีกสองกรณีผ่าน Trace ไปถึง `append_purchase_transfer_slip` ที่แก้สูตรยอดแล้วแต่ยังใช้ `when branch_paid_amount>0` ในการเลือกสถานะ เปลี่ยนเฉพาะเงื่อนไขนี้เป็นเงินสดเดิมมากกว่าเงินที่คืนแล้ว เช่นเดียวกับ `restate_purchase_transfer`
5. หลังแก้ SQL ผ่าน 123 ข้อพร้อม concurrent advance/approval replay และ browser ทั้งไฟล์ผ่าน 23 ข้อ รวมรายการธรรมดาที่ยังแก้/ลบได้ และรายการโอนล้วนจากยกเลิกที่เพิ่มสลิปผ่าน Dialog เดิมได้ ปุ่มบิลทั่วไปไม่ได้รับผลจาก marker ของรายการโอน
6. Regression แก้บิลเดิมผ่าน 206 ข้อพร้อม concurrency หลังแก้ migration ใหม่ `npm run verify` ผ่าน lint/types/source-size/import direction แต่ auth-outage หมดเวลาหลัง compile login 23 วินาที จึงรัน auth-outage ซ้ำด้วยเกณฑ์เดิมและตรวจ isolated/build/SW/bundle ต่อแยกเป็นลำดับ
7. Auth-outage รอบซ้ำเปิด Next ได้ใน 11.6 วินาทีและ compile login 23.5 วินาที แต่ยังเกิด DOM Timeout ระหว่างโหลด response จึงเก็บเป็นผลไม่ผ่านและตรวจ isolated/build ต่อก่อนลอง auth-outage เดิมอีกครั้งท้ายงาน ไม่ปรับ timeout และไม่สรุปว่าเป็น regression ของ Business Logic โดยยังไม่มีหลักฐาน
8. Isolated รอบรวมผ่าน 2,318 ข้อพร้อม 2 ข้อข้ามเดิม รวม mapping ของ marker ที่เงินสดรับคืนเป็นศูนย์และ fallback ของรายการธรรมดา
9. Production build, offline assets 177 รายการ, service worker และ bundle budget 313.4/320 KiB ผ่าน การจบ pipeline ยังมี exit 1 จาก auth-outage ที่บันทึกไว้ก่อนหน้า จึงรัน auth-outage เดิมหลัง build แยกครั้งสุดท้าย
10. Auth-outage หลัง build ยัง timeout แต่ upstream requests เป็นศูนย์ Diagnostic ที่เปลี่ยน timeout เฉพาะในหน่วยความจำเป็น 90 วินาที (ไม่ใช่ผล gate) ได้ HTTP 200 ใน 34,006 ms โดยไม่มี request ไป Supabase ยืนยันว่า deadline เดิมรวม cold compilation ของ dev route ซึ่งเริ่มหลัง `Ready in` แล้ว ไม่ใช่หลักฐานว่า login รอ Auth
11. ปรับ harness ให้ first render มี setup budget 90 วินาที แล้วตรวจ compiled render ด้วย request budget เดิม 30 วินาที ทั้งสองครั้งต้อง HTTP 200, มี login shell และ upstream requests ต้องเป็นศูนย์ตลอด นำการอ่าน response body เข้า error handler เดียวกับ fetch เพื่อให้ timeout แสดง phase และจำนวน upstream แทน raw DOMException ไม่เปลี่ยนโค้ด login หรือเกณฑ์ห้ามเรียก Auth
12. Harness หลังแก้ผ่าน first render 39,164 ms และ compiled render 488 ms พร้อม HTTP 200/login shell และไม่มี Supabase requests ทั้งสองครั้ง ESLint ของ script และ diff check ผ่าน ไม่รัน isolated/build ซ้ำเพราะหลังผลผ่านเปลี่ยนเฉพาะ test harness
13. Negative control เรียก HTTP ไปยัง unavailable Auth stub หนึ่งครั้งใน diagnostic ที่แทนโค้ดเฉพาะในหน่วยความจำ แล้วรัน first render จริง ตัวตรวจปฏิเสธด้วย `/login made 1 request(s)` ก่อนเข้า compiled-page check ยืนยันว่า setup budget ใหม่ไม่ซ่อนการเรียก Auth ในครั้งแรก และไม่ reset counter ระหว่างสองครั้ง

ผลตรวจรอบที่หกผ่าน SQL ยกเลิก 123 ข้อและ regression 206 ข้อพร้อม concurrency, browser 23 ข้อ, isolated 2,318 ข้อ/2 ข้อข้ามเดิม, lint/types/source-size/import direction/build/SW/bundle และ auth-outage หลังแยก cold compilation ไม่พบ unused เพิ่มในขอบเขตที่ตรวจ

ผลตัดสินผ่านหลังแก้ใน working tree: เครดิตโอนล้วนจ่ายส่วนต่างได้ผ่านทางเดิม และสถานะไม่นับเงินสดที่คืนแล้ว migration ยกเลิกยังรอติดตั้งบน Cloud

## รอบสแกน Business Logic และ Route ครั้งที่เจ็ด — 14 ธันวาคม 2026

เป้าหมายคือยืนยันว่า replay ของการยกเลิกยังปลอดภัยหลัง cleanup ประวัติชั่วคราว โดยไม่เพิ่ม logic หรือสถานะใหม่ เส้นทางที่ตรวจคือ approve Route → requireRubberApprover → ตรวจ acknowledgement → public approve RPC → private.purchase_cancellations.result และตัวตรวจ actor/manager/location ของหลักฐานถาวร พร้อมตรวจจุดเรียก review และ reference ของตัวแปลงผล

1. เพิ่ม Route regression ที่คืน durable cancellation acknowledgement และให้การอ่านตารางคำขอเดิมล้มเหลว หาก Route กลับไปพึ่งประวัติชั่วคราวจะไม่ผ่าน ผล Route ทั้งไฟล์ผ่าน 44 ข้อ รวม UUID casing, payload validation และ mapping ของ permission/lock errors
2. เพิ่ม SQL fixture ล้างคำขอหลังอนุมัติด้วย retention context เดิม แล้วเปลี่ยนเป็น role authenticated เพื่อเรียก replay ตรวจยอดคืนไม่เพิ่ม และจำลองการถอนสิทธิ์ manager/ปิดบัญชี กรณีแรกติด `permission denied for table cancellations` ของตาราง temp ที่เก็บ expected result ก่อนถึง RPC จึง grant SELECT เฉพาะ temp fixture ให้ role ทดสอบ ไม่เปลี่ยนสิทธิ์ตารางจริง
3. Scoped ESLint ของ Route/review/contract และ TypeScript ผ่าน ไม่พบ import หรือตัวแปร unused เพิ่ม รอบนี้ยังไม่มีการแก้ Business Logic หรือ Route เพราะยังไม่พบพฤติกรรมเสียของระบบ
4. SQL หลัง grant temp fixture ผ่านกรณี replay หลัง cleanup ทั้งสามสินค้า ไม่มี refund เพิ่ม และปฏิเสธ delegated/inactive actors แต่ rollback ของ fixture block ทำให้ counter ของ pgTAP ย้อนจาก 134 เป็น 123 ก่อน finish เปลี่ยนเป็นคืนค่า profile ของ fixture ตรง ๆ ตอนท้าย โดยให้ outer transaction/harness จัดการ cleanup ตามเดิม เพื่อให้กรณีใหม่อยู่ในผลนับสุดท้ายด้วย

ผลตรวจรอบที่เจ็ดผ่าน SQL 134 ข้อพร้อม concurrent advance/approval replay, Route 44 ข้อ, scoped ESLint และ typecheck ไม่พบ Dead Code หรือบั๊ก Business Logic/Route เพิ่ม เปลี่ยนเฉพาะ regression tests และการเตรียม fixture จึงไม่รัน build/UI/full verify ซ้ำ ผล production build/UI 23 ข้อและ full isolated 2,318 ข้อ/2 ข้อข้ามเดิมยังเป็นหลักฐานรอบที่หก

ผลตัดสินผ่านในขอบเขต replay หลัง cleanup และสิทธิ์: manager ที่ยัง active เรียกผลเดิมได้โดยไม่คืนเงินซ้ำ ส่วน delegated/inactive actors ถูกปฏิเสธ migration ยกเลิกยังอยู่ใน working tree และรอติดตั้งบน Cloud

## Release วันที่ 14 ธันวาคม 2026 — main และ Cloud Supabase

- Feature commit `2e1e981a` รวมการยกเลิกบิล การใช้เครดิต รายงาน และผลแก้จากการสแกน พร้อมแก้ fixture ของ correction/cancellation ให้ตั้งราคาทดสอบเองเมื่อมี settings เดิมอยู่แล้ว CI ของ main เดิม `d5520528` เคยล้มเหลวเพราะ cassava/dried_cassava เริ่มต้นเป็น not-ready และ fixture ใช้ `ON CONFLICT DO NOTHING` ทำซ้ำกับ `--fresh-product-defaults` ได้ตรงอาการก่อนแก้ หลังแก้ผ่าน correction 206 และ cancellation 134 assertions พร้อม concurrency
- Release browser ทั้งชุดผ่าน 67 ข้อ และ `npm run verify` รอบปล่อยงานผ่าน exit 0: isolated 2,319 ข้อ/2 ข้อข้ามเดิม, lint/types/source-size/import direction, auth-outage (first render 11,405 ms / compiled 135 ms / zero upstream requests), production build, offline assets 177, SW และ first load 313.4/320 KiB
- สำรอง schema และข้อมูล public/private ก่อน migration พร้อม SHA-256 manifest ใน ignored `supabase/cloud-backups/purchase-cancellation-20261214/` ข้อมูล backup ไม่ถูกนำเข้า Git
- Cloud project `psxwhhwjmolqperxrlzj`: `supabase db push --linked --yes` ติดตั้ง migration ใหม่หนึ่งตัวสำเร็จ ตรวจ history ว่า latest เป็น `20261214010000` และ final dry-run แจ้ง up to date ไม่มีการใช้ seed/reset/include-roles หรือแก้แปด migrations ที่ติดตั้งไปก่อนหน้า
- CLI มี warning หลังติดตั้งตอน cache pg-delta หา certificate ไม่พบ ตรวจฐานจริงแยกด้วย read-only SQL แล้ว migration/RPC/ACL ถูกต้อง Authenticated เรียก request/advance ได้, anon เรียกไม่ได้, private ledger อ่านตรงไม่ได้, ledger ใหม่ว่าง และยอดคืนเริ่มต้นเป็นศูนย์
- มีผู้ใช้งานเขียนข้อมูลระหว่าง deployment จึงไม่อ้างว่า whole-table hashes ของข้อมูลสดตรงกัน ตรวจ ID จาก backup ของเจ็ดตารางธุรกิจครบ 62,597 รายการว่ายังอยู่ทั้งหมด บัญชี Auth IDs เดิมยังครบ และ profile/permission hash ตรงเดิม ไม่มีการย้อนข้อมูลที่เพิ่งบันทึก
- ดึง schema หลังติดตั้งจาก Cloud มาอัปเดต `supabase-schema.sql` และตรวจว่าประกาศ object เดิม 822 รายการยังมีอยู่ ผล CI/Vercel หลัง push และ commit ปลายทางบันทึกใน Daily/vault เมื่อได้รับผลจริง
