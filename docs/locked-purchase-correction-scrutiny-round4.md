# แก้บิลที่ผูกเอกสาร — Business Logic / Route scrutiny รอบสี่

วันที่ 13 ธันวาคม 2026 ตรวจการรวมชุดโอนหลังแก้บิลที่สาขาเคยจ่ายเงินสด การอ่านรายงาน และการลองเพิ่มสลิปซ้ำหลังยืนยันผลไม่ได้ ครอบคลุมยาง หัวมัน และมันแห้ง

## ทางแก้ที่เล็กกว่า

แก้สูตรยอดค้างในเจ้าของชุดโอนเดิมทั้งห้าฟังก์ชันและเจ้าของ ledger รายงานเดิม ไม่เพิ่ม workflow หรือแหล่งยอดเงินใหม่ ไม่ย้ายเงินสดที่จ่ายไปแล้วเข้า parent และไม่รวม child cash ซ้ำใน Dashboard คง `paid_amount` / `childPaidTotal` เป็นยอดธนาคารตามสัญญาเดิม เฉพาะรายงานช่อง “จ่ายเดิม” รวมเงินสดที่จ่ายจริงด้วย

## เส้นทางและหลักฐาน

- `create_or_update_payment_bundle` เลือก standalone partial ที่ยังไม่เข้ารายงานได้ หลัง correction ของบิลที่เคยโอน4,000และสาขาจ่าย200จากยอด4,200เป็น4,400 สถานะกลับมา partial ตามจริง แต่สูตรชุดโอนเดิมหักเฉพาะสลิป4,000 จึงเรียกเก็บ400แทน200ต่อสินค้า
- ไล่ `payment_bundle_summary` → candidates/detail → create/save owner พบสูตรเดียวกันครบทั้งห้าจุด แก้สูตรเดิมให้หัก child branch cash ก่อนจัดสรร การแก้ migration ทำใน draft วันที่20261213ที่ยังไม่เคยติดตั้งเป้าหมาย ใช้ drift check หากหา source pattern ไม่พบ
- `report_income_expense_period_rows_before_withdrawal_adjustments` อ่านเงินสาขาจาก parent ซึ่งมีค่า0เท่านั้น จึงเพิ่มการอ่านเงินสดของ active children ที่ไม่มีรายงานตนเองในแถวรายงานชุดเดียวกัน คงรหัส/date/amountของ child และไม่แตะ Dashboard ที่อ่าน child cash อยู่แล้ว
- Report Route อ่าน frozen child net/slips แต่ไม่หัก branch cash ทำให้ outstanding/remainingเกิน200 แก้ `previousPaid` ให้รวมเงินที่จ่ายจริงทั้งสองทาง และยังแสดงรายการสลิปเฉพาะธนาคารตามเดิม
- `PurchaseSupplementSlipDialog` เคยตรึง UUID แต่แก้ input ได้หลัง acknowledgement ว่าง ขณะที่ RPC replay ยอมรับเฉพาะ tupleเดิม หากครั้งแรก commitแล้ว การเปลี่ยนยอดทำให้ `MT_SLIP_CONFLICT` จึงเก็บ payloadที่ส่งและล็อก fieldsระหว่างส่ง/รอยืนยัน ลองซ้ำด้วย payloadเดิมทุกครั้ง พร้อมข้อความใน dialog
- หากครั้งแรกได้ SQLSTATE errorที่ยืนยันrollback อนุญาตแก้ฟอร์มใหม่ได้ แต่หากมีครั้งก่อนผลไม่แน่ชัดแล้ว แม้ retryได้ SQL rejectionก็ยังเก็บ payloadเดิม เพราะ errorครั้งหลังไม่พิสูจน์ว่าครั้งแรกไม่commit

## Ledger การทดลอง

| การทดลอง / สมมติฐาน | ผล / สิ่งที่ตัดออก |
| --- | --- |
| ชุดโอนผิดเพราะ UI cache, parent revision หรือสูตรไม่หัก child cash | SQLจริงหลังอนุมัติทั้งสามสินค้าได้ due1,200แทน600 และ save600ยังpartial; ไม่ผ่านทั้งstored dueและprivate summary จึงตัด UI/cache เป็นสาเหตุหลัก |
| Report cashหายเพราะ native currency filter, snapshot หรือ parent-only source | เพิ่มรายงานที่มีเฉพาะparentแล้ว native expenseได้0แทน600 ไล่ ledgerพบparent cash0กับchildren200×3 ชุดcurrency regressionเดิมผ่าน จึงแก้ membershipของcash rowในเจ้าของรายงาน |
| แก้ด้วยย้ายchildcashเข้าparent/รวมDashboard | Source traceพบDashboardอ่านchildrenอยู่แล้ว วิธีนี้เสี่ยงdouble count จึงไม่เลือก ใช้controlตรวจnetCashFlowก่อน–หลังbundleและbank paymentเท่าเดิม |
| Report Route child cash | API fixtureได้previousPaid4,000/outstanding400/remaining200แทน4,200/200/0ก่อนแก้; หลังแก้17 APIกรณีผ่าน |
| UI red run |7กรณี: unconfirmed ackไม่ล็อกfieldsล้ม1 ส่วนexplicit SQL rejectแก้ยอดได้และอีก5กรณีผ่าน แยกปัญหาความไม่แน่นอนออกจากการปฏิเสธที่rollbackแน่ชัด |
| คำสั่ง UI ครั้งแรก |คำสั่งผ่านnpm wrapperตีความ grepที่มี pipeผิด จึงไม่ถือว่าเป็นผลทดสอบ เปลี่ยนเป็นเรียกPlaywright CLIโดยตรงแล้วรันทั้งไฟล์ |
| หลังแก้สูตร/ledger | SQL164assertionsผ่าน รวมcandidates/detail/payment/dashboard; เพิ่มlater correctionและfrozen child cashแล้วผ่าน166 พร้อมconcurrency ไม่มีdeadlock |
| Retryหลังunknownแล้วSQL rejection | UIส่งซ้ำสามครั้งด้วยbodyเดิมทั้งหมดและfieldsยังล็อก; controlที่ครั้งแรกSQLrejectเปิดแก้200→300แล้วสำเร็จ UI7กรณีผ่าน |

## Dead Code

ไม่พบ unused imports/locals/parameters เพิ่มจาก strict TypeScript scan ไม่ลบ SQL wrappers ที่ยังเชื่อม call graph และไม่ลบ fieldsของRPC contractเพียงเพราะหน้าจอหนึ่งไม่ได้อ่าน

## ผลตรวจรับ

- SQLฟีเจอร์167 assertions และ regressionเดิม11ชุด/360 assertionsผ่าน รวม527: ทั้งสามสินค้า, candidates/create/summary/save/detail, report cash, frozen evidence, unchanged Dashboard cash และchanged-payload replayที่ต้องปฏิเสธ
- Isolated/API2,278 passed / 2existing skips; UI7 passed รวม390/1280px, branch/account switch, late response, unknown→SQLreject→retrybodyเดิม และexplicit first-attempt rollbackที่แก้ข้อมูลได้
- Strict TypeScript unused scan, lint, source-size, import direction, production build, offline assets, service-worker และbundle budgetผ่าน First-load313.3KiBต่ำกว่าเพดาน320KiB
- Concurrencyไม่มีdeadlock: exportconflict416msรวมDocker; report/approval/supplement branchserialization406–528msรวมDocker ภายใต้statement_timeout2s/lock_timeout250ms

คำสั่งหลักใช้ `node scripts/verify-locked-purchase-corrections.mjs --concurrency`, regression11ชุดผ่านharnessเดียวกัน, `npm run test:isolated`, UIไฟล์`tests/locked-purchase-ui.spec.ts`, `tsc --noEmit --noUnusedLocals --noUnusedParameters`, lint/buildและscriptsตรวจSW/bundle ผลgreenก่อนและหลังเพิ่มassertionไม่ขัดกัน

ฐานSQLเป็นschema-onlyแยกพร้อมข้อมูลสมมติ API/UIทดสอบที่ขอบเขตfixture ไม่มีการติดตั้งLocalหลัก/Cloud หรือdeploy และยังไม่มีbrowserที่ล็อกอินฐานเป้าหมายครบทั้งเส้นทาง

Verdict: ship ในขอบเขตที่ตรวจ บั๊กที่ทำซ้ำได้แก้พร้อมregressionแล้ว; ขั้นตอนreleaseบนฐานเป้าหมายยังไม่ได้ทำ
