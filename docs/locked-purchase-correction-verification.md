# ผลตรวจการแก้บิลรับซื้อที่ผูกเอกสาร

วันที่ 13 ธันวาคม 2026 ตรวจในฐานข้อมูลที่สร้างจาก schema ของ Supabase ทดสอบและใช้ข้อมูลสมมติ แผนหลักอยู่ใน `docs/rubber-bill-locked-correction-plan.md` เช็กลิสต์งานอยู่ใน Daily note วันที่เดียวกัน

**Release update14ธันวาคม2026:** Cloudติดตั้งแปดmigrationsสำเร็จแล้ว และfinaldry-runไม่มีค้าง ข้อความ“ยังไม่ติดตั้ง/ไม่deploy”ด้านล่างเป็นสถานะ ณ รอบตรวจในวันที่13–14ก่อนคำสั่งปล่อยงาน ดูสถานะล่าสุดใน [release record](locked-purchase-correction-release-20261214.md)

## บันทึกการทดลอง

| รอบ | สิ่งที่ทดสอบ | ผลและข้อแก้ไข |
| --- | --- | --- |
| 1 | สร้างฐานทดสอบจาก Local หลัก | พบ Local หลักอยู่ก่อน migration สกุลเงิน เปลี่ยนต้นแบบเป็น Supabase ทดสอบที่มีสัญญาสกุลเงินครบ และใช้ `supabase_admin` restore schema เพื่อรองรับค่าพารามิเตอร์ใน dump |
| 2 | อนุมัติแก้บิลที่ติดรายงาน | การคืนค่า `NEW` จาก trigger ในกรณี DELETE ขัดขวางการลบรายการชั่งเดิม แก้ให้คืน `OLD` ในทางลบ แล้วตรวจว่าการแทนรายการชั่งทำงานผ่านเจ้าของเดิม |
| 3 | ลงเงินรับคืน | พบชื่อตัวแปรสกุลเงินชนกับคอลัมน์ใน SQL เปลี่ยนชื่อให้ชัด แล้วผ่าน 11 assertions ครบสามสินค้า |
| 4 | แก้เงินสดซ้ำและ replay | ผ่าน 22 assertions ยอดเดิม 4,000 → 3,800 → 4,100 บาทลงรับคืน 200 และจ่ายเพิ่ม 300 บาท การอนุมัติซ้ำใช้ผลเดิม |
| 5 | ส่งออกและบิลรับ | แก้ alias ของ recursive query ที่ชนตัวแปร receipt ผ่านการแก้น้ำหนักและมูลค่า การส่งต้นทุนถึงบิลรับ และหยุดทั้งคำขอเมื่อต้นทางต่ำกว่าน้ำหนักชั่งจริง |
| 6 | โอนที่ติดรายงานและสลิปเพิ่ม | แก้ fixture ที่ใช้เลขบิลท้องถิ่นซ้ำ และแก้ตัวแปรรหัสสลิปที่อ้างขอบเขตไม่ถูกต้อง ผ่าน 51 assertions รวมเปลี่ยนเป็นค้างจ่าย จ่ายเพิ่มเลขโอนเดิม และสลิปใหม่รอรายงานรอบถัดไป |
| 7 | คิวกลางและสิทธิ์ | ผ่านรับคำสั่งและสร้างคำขอผ่าน worker จริงทั้งสามสินค้า ปฏิเสธ Admin ที่ได้รับสิทธิ์อนุมัติทั่วไป เพิ่มการอนุมัติจาก worker และแก้ fixture ให้ส่งคำสั่งถัดไปผ่านคิวหลังใช้คิวแล้ว ผ่าน 66 assertions |
| 8 | หน้าจอและเอกสารในเครื่อง | UI สองขนาด 390/1280px ผ่าน 2 กรณี ตรวจผลก่อน–หลัง เปิด dialog ส่งสลิป แสดงข้อผิดพลาด และลองใหม่ด้วยรหัสเดิม ชุด immediate receipt ผ่าน 15 กรณี รวมการกันแชร์บิลที่ยังรออนุมัติ |
| 9 | สกุลเงินจริงและภาระดำเนินงาน | สร้างบิลกีบและรับคืนกีบทั้งสามสินค้า พบ currency trigger ล้าง payment ที่ไม่ได้ผูก submission context แก้ให้ส่วนต่างใช้ context ของรายการที่สร้างจริง จากนั้น netCashFlowKip เท่ากับ -6,840,000; แยกส่วนต่างซื้อออกจาก operating expenses และตรวจ regression จาก 900 เหลือ 0 |
| 10 | ชุดโอนหลายสินค้าและเงินสาขา | ชุดโอนรวม 12,000 → 12,600 บาทกลับมาค้างจ่ายและแนบ 600 บาทเลขเดิมสำเร็จ แก้ guards ให้รับคำสั่งเฉพาะ protected context; โอนเดี่ยวที่สาขาจ่าย 1,000 และโอน 3,000 ยังนับฐานเงินสาขาหลังแก้และแนบเพิ่ม |
| 11 | ขอบเขต RPC และการอ่านรายงาน | ปฏิเสธ revision ว่าง fee เกินทศนิยม และรหัสสลิปว่าง; ทดสอบ replay ด้วย role authenticated จริงบน schema ที่คง grants; สร้างรายงานผ่าน RPC จริง เก็บสลิปเพิ่มสี่ใบครั้งเดียวและแสดงเฉพาะยอดใหม่ 1,200 บาท ส่วนหลักฐานเดิมคง 23,000 บาท |
| 12 | ราคา น้ำหนัก และขายแล้ว | ครบสามสินค้า: แก้ราคาอย่างเดียวที่ 95 กก., เพิ่มน้ำหนักเป็น 105 กก. เทียบชั่งจริง 90 เหลือสูญเสีย 15 กก., ลดเป็น 95 เหลือ 5 กก.; 85 หยุดทั้งธุรกรรม เที่ยวมันแห้งที่ขายแล้วแก้ต้นทางได้โดยคงเวลาขาย |
| 13 | Retention และการอ่านย้อนหลัง | เก็บ snapshot คำขอที่อนุมัติพร้อม requester และเอกสารที่ได้รับผลในผลถาวร ทดสอบล้างคำขอด้วย context ของ retention เดิม แล้ว authenticated replay ยังตอบผลเดิม; Report API ไม่เรียก allocation ปัจจุบันเมื่อมี snapshot แล้ว |
| 14 | ชุด SQL เดิม | สำเนา schema ไม่มี singleton settings จึงเกิดข้อผิดพลาดเดียวกันทั้งก่อนและหลัง feature เพิ่มค่า settings สมมติใน harness แล้วรันได้ เปลี่ยน assertion เดิมที่ตรวจชื่อฟังก์ชันโดยตรงให้ไล่ผ่าน wrapper ของ reportable items |
| 15 | ยอดสุทธิหลังแก้เป็นศูนย์ | ทำซ้ำพบ Dashboard ได้ 11,600 แทน -1,000 เพราะ payable filter ตัดฐานเดิมทั้งที่คืนเงินแล้ว แก้เฉพาะ cash read models ให้รวมบิลที่มี frozen baseline ตรวจทั้งสามสินค้าที่สาขาปลายทางแยก: Dashboard คืนยอดก่อนซื้อ, รายงานคงหลักฐานจ่าย 12,600 และ daily feed คงจ่ายเดิมสินค้าอย่างละ 4,200 |

## หลักฐานที่ใช้รันซ้ำ

- `node scripts/verify-locked-purchase-corrections.mjs --concurrency` สร้างฐาน schema-only แยกจาก `supabase_db_lanflow-rex-retention-test` โดยคง grants ติดตั้ง migration ของงานและรัน pgTAP ตรวจทั้ง SQL error และผล `not ok` แล้วลบฐานที่สร้างสำหรับรอบนั้น กำหนด `statement_timeout=2s` และ `lock_timeout=250ms`
- `npx playwright test --config=playwright.ui-smoke.config.ts tests/locked-purchase-ui.spec.ts` ตรวจหน้าจอจริงโดยจำลองเฉพาะการตอบกลับ RPC
- `npx playwright test --config=playwright.isolated.config.ts tests/rubber-immediate-pdf.spec.ts` ตรวจ eligibility และเส้นทางงานในเครื่อง

## ผลตรวจรับและขอบเขต

- SQL ของฟีเจอร์ 108 assertions ผ่าน รวม public submission/approval, worker จริง, สินค้าผิด, delegated Admin, native currency, รายงาน, โอนเดี่ยว/รวม, ส่งออกต่อสองสาขา, rollback, retention/replay และยอดสุทธิศูนย์
- SQL regression เดิม 11 ชุด/360 assertions ผ่าน: currency payment/source/edge, report product grants, payment bundles/selection, branch receipt, export value/weight/report ledger และ queue actor evaluation
- Row lock ของเที่ยวส่งออกคืน conflict 200–257 ms รวม Docker ในรอบตรวจ คู่แข่งขอล็อกสาขาต่อได้โดยไม่ deadlock; report cutoff, approval และ supplement replay ชน branch lock ที่รายงาน/นับเงินใช้ร่วมกันแล้วคืน lock timeout ตามกรอบ 250 ms (รวม Docker 375–412 ms)
- Report API 3 กรณีผ่าน: ยอดซื้อใหม่คู่หลักฐานโอนเดิม, เฉพาะสลิปเพิ่มในรอบใหม่ และอ่านหลักฐานล้มเหลวไม่เผยแพร่ยอดปัจจุบันทดแทน
- UI 2 กรณีผ่านที่ 390/1280px ใช้ component และ CSS จริง จำลองการตอบ RPC; ชุด isolated รอบสุดท้ายผ่าน 2,260 และข้ามเดิม 2 กรณี รวม API เพิ่มสามกรณี
- Typecheck, lint, source-size, import-direction, production build, offline assets, service-worker และ bundle budget ผ่าน; หน้า login เมื่อ Auth ล่มผ่านโดยไม่ส่งคำขอ Supabase
- UI ใช้ฟอร์ม/approval/ModalShell เดิม แสดงผลก่อน–หลังและผลกระทบ จำกัดสิทธิ์แก้และอนุมัติเฉพาะผู้จัดการ และ invalidate กลุ่มข้อมูลเงินเดิมหลังเพิ่มสลิป

ไม่ต้อง rebuild ยอดยกมาทั้งสายรายงาน: cash basis ของเอกสารเดิมถูกตรึงตามการจ่ายจริง และส่วนต่างเป็นรายการใหม่ ณ วันอนุมัติ รายงานปิดรอบตามเจ้าของเดิม วิธีนี้หลีกเลี่ยงการสแกนทุก report ในธุรกรรมอนุมัติ

ขอบเขตผลวัดเป็น fixture สมมติและสาขาทดสอบสองแห่ง ไม่ใช่ benchmark ข้อมูล Production และไม่ได้รัน browser ที่ล็อกอินกับฐานใช้งานจริงตลอดเส้นทางเดียวกัน SQL/worker, API และ UI ตรวจแยกตามขอบเขตข้างต้น

## การติดตั้งเมื่อปล่อยงาน

ยังไม่มี Local หลัก/Cloud migration, commit, push หรือ deployment จากงานนี้ ฐาน Local หลักยังอยู่ก่อน migration สกุลเงิน จึงใช้ฐานทดสอบที่มีสัญญา currency ครบเป็นต้นแบบ ตรวจ migration prerequisites/สำรองฐานเป้าหมายก่อนปล่อย และติดตั้ง forward migrations แปดไฟล์ตามลำดับก่อน app ที่เรียก RPC ใหม่ การปล่อยเฉพาะ app ก่อนฐานจะทำให้หน้า report เรียก RPC ไม่พบ

การอนุมัติ/เงิน/สถานะโอน/ส่งออก/บิลรับ/audit อยู่ในธุรกรรมเดียว หากตรวจน้ำหนักหรือล็อกไม่ผ่านให้ลองคำขอเดิมใหม่ หลังอนุมัติแล้วให้แก้ด้วยคำขอใหม่ ไม่ลบ settlement หรือแก้ SQL ย้อนผลบางส่วน

## Scrutinize รอบสุดท้าย

**ผลล่าสุดรอบสิบ (14ธันวาคม):** ไม่พบปัญหาเพิ่มเติม SQL206รวมregressionใหม่ของกีบ→mixed→bahtครบสามสินค้าและreplayไม่ลงเงินซ้ำ, concurrencyรวมcancelraceผ่าน, Route/API29, strictunused/types/lint/source/importผ่าน ไม่มีproductioncode/Route/schemaเปลี่ยน เพิ่มเฉพาะSQLtestและเอกสาร ไม่รันfullisolated/regression11ชุด/UI/buildซ้ำและไม่อ้างผลรอบก่อนเป็นผลใหม่ ดู [ledger รอบสิบ](locked-purchase-correction-scrutiny-round10.md) ยังไม่ติดตั้งLocalหลัก/Cloudหรือdeploy

**ผลล่าสุดรอบเก้า (14ธันวาคม):** SQL193 + regression360, isolated/API2,297/2existing skips และ strictunused/types/lint/source/importผ่าน แก้approvalอ่านrequestก่อนรอสาขาแล้วไม่ตรวจว่าถูกcancelระหว่างรอ ทำให้23502/Route500 เพิ่มrecheckหลังได้lockและหลังdurable replay check ได้P0001/400แทน ทดสอบPostgreSQLสองsessionsจริงและจำนวนsettlements/resultsไม่เพิ่ม ดู [ledger รอบเก้า](locked-purchase-correction-scrutiny-round9.md) ไม่มีproductionTS/UI/Routecodeเปลี่ยน ไม่รันbuild/UIซ้ำและไม่อ้างผลรอบแปดเป็นผลใหม่ ยังไม่ติดตั้งLocalหลัก/Cloudหรือdeploy

**ผลล่าสุดรอบแปด (14ธันวาคม):** SQL193, isolated/API2,296/2existing skips, UI12 และ strictunused/types/lint/build/SW/bundleผ่าน แก้summaryตีความยอดขาด/เกิน0.01บาทเป็นpaidจนปุ่มเพิ่มสลิปหาย คงpartial/overpaidที่serverยืนยันตรงส่วนต่างจำนวนเต็มสตางค์ โดยไม่เปลี่ยนlegacydrafttolerance ดู [ledger รอบแปด](locked-purchase-correction-scrutiny-round8.md) ไม่พบunusedเพิ่ม ไม่มีproductionSQL/worker/Routeเปลี่ยนรอบนี้และไม่อ้างregression360/concurrencyรอบเจ็ดเป็นผลรันใหม่ ยังไม่ติดตั้งLocalหลัก/Cloudหรือdeploy

**ผลล่าสุดรอบเจ็ด (14ธันวาคม):** SQL184 + regression360, isolated/API2,292/2existing skips, UI11 และ strictunused/types/lint/build/SW/bundleผ่าน แก้review RPCไม่มีnetWeightในข้อมูลก่อนแก้จนUIแสดง0 โดยตรึงน้ำหนักจริงเฉพาะINSERT locked correction; ตรวจรูปแบบผลRPCในqueryFnให้error/retryได้แทนหน้าพังหรือNaN ดู [ledger รอบเจ็ด](locked-purchase-correction-scrutiny-round7.md) ไม่พบunusedเพิ่ม ยังไม่ติดตั้งLocalหลัก/Cloudหรือdeploy

**ผลล่าสุดรอบหก (14ธันวาคม):** SQL175 + regression360, isolated/API2,292/2existing skips, focused93, UI7 และ strictunused/types/lint/build/SW/bundleผ่าน แก้completion refreshไม่ถึงสาขาบิลรับปลายทาง ส่งaffectedLocationIdsจากprotected contextไปกับdurable approval result ใช้shared validatorของRoute/คิวและลบตัวตรวจซ้ำ+importsสามรายการ แก้fixture timezoneเฉพาะtransactionให้ตรงวันไทย ดู [ledger รอบหก](locked-purchase-correction-scrutiny-round6.md) ยังไม่ติดตั้งLocalหลัก/Cloudหรือdeploy

**ผลล่าสุดรอบห้า (ตรวจต่อเนื่อง13–14ธันวาคม):** SQLฟีเจอร์167, isolated/API2,284/2existing skips, APIเฉพาะจุด23 และ strictunused/types/lint/build/SW/bundleผ่าน แก้raceเมื่อapproval commitระหว่างbank/evidence reads และตรวจchild branch cashก่อนคำนวณรายงาน ดู [ledger รอบห้า](locked-purchase-correction-scrutiny-round5.md) ไม่มีSQL/UIเปลี่ยนและไม่อ้างผลregression/UI/concurrencyรอบสี่เป็นการรันใหม่ ยังไม่ติดตั้งLocalหลัก/Cloudหรือdeploy

**ผลล่าสุดรอบสี่:** SQL167 + regression360, isolated/API2,278/2existing skips, UI7 และ strictunused/types/lint/build/SW/bundleผ่าน แก้ชุดโอนหักเงินสาขาที่จ่ายให้บิลลูกแล้วไม่ครบ, ledger/Routeรายงานตกหล่นเงินสดของลูก และล็อกpayloadสลิปเดิมระหว่างretryผลไม่ชัดเจน ดู [ledger รอบสี่](locked-purchase-correction-scrutiny-round4.md) ยังไม่ติดตั้งLocalหลัก/Cloudหรือdeploy

**ผลล่าสุดรอบสาม:** SQL155 + regression360, isolated/API2,277/2existing skips, UI6 และ strictunused/types/lint/build/SW/bundle ผ่าน แก้ guard ขวาง correction ของยอดโอนเป็นศูนย์, UI แสดง pending ทั้งที่ due=paid=0 และ approve คำขอไม่มีอยู่หลุดเป็น constraint500 ดู [ledger รอบสาม](locked-purchase-correction-scrutiny-round3.md)

**ผลล่าสุดรอบสอง:** SQL138 + regression360, isolated/API2,276/2existing skips, UI6 และ strictunused/types/lint/build/SW/bundle ผ่าน แก้ double-count ของสลิปก่อนเข้ารายงานครั้งแรกและหลังลบรายงาน, ผูกหลักฐานกับ report_items และ dialog กับ owner/branch รวม late callback/acknowledgement ดู [ledger รอบสอง](locked-purchase-correction-scrutiny-round2.md)

**ผลล่าสุดหลังสแกน Business Logic/Route ตามคำขอถัดมา:** SQL130 + regression360, isolated/API2,273/2existing skips, UI2 และ strict unused/types/lint/build/SW/bundle ผ่าน แก้เงินสาขาของโอนที่ยังไม่เข้ารายงาน ยอดเกินของ bundle/ยอดศูนย์, report evidence validation, timestamp non-finite และ queue refusal/permission classification ดู [ผลและ ledger รายกรณี](locked-purchase-correction-scrutiny.md)

ใช้ขั้นตอนอนุมัติ คิว หลักฐานโอน และ read models เดิม เพิ่มขอบเขต correction เฉพาะธุรกรรมที่ผ่านสิทธิ์ ไม่สร้างหน้าจอหรือ workflow อนุมัติชุดใหม่ ตัดการ rebuild รายงานทั้งสายออกเพราะตรึงเงินจ่ายจริงไว้แล้ว

ไล่เส้นทาง form → queue → actor/branch/product/revision → approval → settlement/transfer/export/receipt → report API/Dashboard/daily feed → UI และตามต่อไปถึง retention/replay พบและแก้กรณีศูนย์และการอ่าน live bundle แทนหลักฐานเก่า พร้อม regression ที่ทำให้เกิดซ้ำได้ ไม่พบ blocker ค้างในขอบเขตนี้ Verdict: ship สำหรับชุดโค้ดที่ตรวจแยกแล้ว; การติดตั้งบนฐานเป้าหมายและ authenticated browser smoke หลังติดตั้งเป็นขั้นตอน release ที่ยังไม่ได้ทำ
