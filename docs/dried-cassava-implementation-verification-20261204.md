# ผลตรวจรับมันแห้งและชื่อหัวมัน

วันที่ 2026-12-04 — Local implementation ตาม [ADR 0127](adr/0127-separate-dried-cassava-with-shared-purchase-calculation.md) และ [แผน](dried-cassava-integration-design.md) ครบ Phase 1–6; การเปิดใช้งานอยู่ใน [runbook](dried-cassava-rollout-runbook.md) ไม่ได้ commit/push/deploy Cloud หรือส่ง Telegram จริง

## ผลที่ได้

- `rubber`, `cassava`, `dried_cassava` ใช้สูตร ตาราง คิว worker และชุดเลขเดิม แยกราคา บิล ส่งออกและน้ำหนัก ชื่อ cassava ใน UI/เอกสารใหม่เป็น “หัวมัน” ไม่มีการแปรรูปภายในสาขา
- มันแห้งใช้ alias `/api/lanflow/dried-cassava-bills` และ `dried-cassava-exports` → handler เดิม → header `dried_cassava` → SQL/queue/receipt ที่คงชนิดสินค้า ไม่ยอมเปลี่ยนสินค้าที่ไม่รู้จักเป็นยาง
- ค่าการแสดงแยกสาม flags มี 8 แบบ ซ่อนมันแห้งเป็นค่าเริ่มต้น ไม่เปลี่ยนการเงิน งานค้าง รายงานหรือสิทธิ์ตรวจของผู้จัดการ RPC เก่า 4 arguments ไม่ทับค่ามันแห้ง
- แยกหมวดรายงาน/ภาพรวม/เกณฑ์น้ำหนัก/อัตราโบนัสครบสามสินค้า คงเงินสาขาและผลโบนัสร่วมหนึ่งผล เงินนับเงินครั้งเดียว มี daily source ID มันแห้งใหม่โดยคงรหัสและ cursor ยาง/หัวมันเดิม
- capability v1 เพิ่ม products/driedCassavaReady โดยคง consumer เดิม; IndexedDB 12 รักษา stores และคิวเก่า ป้องกัน uploader version 11 อ่านคำสั่งสินค้าที่ไม่รู้จัก แคชจากแท็บรุ่นเก่าไม่ทับ flag ใหม่
- ใช้ Telegram cash-only ปัจจุบันตามเดิม ไม่มี catalog/dispatcher/poller สินค้าใหม่

## หลักฐานทดสอบ

ใช้ app production แยก port 3007 และฐาน disposable `supabase_db_lanflow-purchase-product-test` (API 55631/DB 55632) ไม่ seed/reset Local ข้อมูลจริง และไม่ชน `.next` ของ dev server 3000 ชุด `verify:full` ถูกตรวจแยกตามองค์ประกอบด้านล่างเพื่อเปลี่ยนเป้าหมาย SQL/concurrency ไปฐาน disposable; ไม่ได้อ้างว่ารัน wrapper `npm run verify:full` ตรง ๆ กับ Local ข้อมูลจริง

| ชุด | ผลและขอบเขต | หลักฐานใน `output/dried-cassava/` |
| --- | --- | --- |
| SQL รวม | 110 ไฟล์ / 2,964 assertions ผ่าน | `sql-final.log`, `sql-full-summary.json` |
| SQL เพิ่มคิวมันแห้ง | 27 ผ่าน; scope/probe/retry/correction/retire/compacted receipt/permission/badge/delete audit | `dried-queue-final.log`; รวมกับชุดก่อนเป็น 2,991 assertions ที่ไม่ซ้ำ |
| SQL สินค้าสามชนิด | 23 ผ่าน; fixture ตั้งราคาสองสินค้าเริ่มต้นชัดเจน รันซ้ำหลัง browser แล้วผ่าน | `dried-sql-final.log` |
| SQL workflow/contract มันแห้ง | 44 + 36 ผ่าน อยู่ในชุดรวมแล้ว; WEX/export/receipt/retry/shared cash/กลุ่ม/โอนสามสินค้า | `dried-workflows-final.log`, `dried-contract-final.log` |
| legacy concurrency | รอบรวม 57/58; deadline หนึ่งกรณีเกิน 3s ระหว่าง build; รันกรณีเดิมแยกผ่าน 2,310ms โดยคงเกณฑ์เดิม | `concurrency-full.log`, `concurrency-deadline-recheck.log` |
| product concurrency | 6 ผ่าน ยาง–หัวมันและยาง–มันแห้ง: employee/day claim, exact replay, reversal locks | `product-concurrency.log` |
| Route/auth | 115 ผ่าน ด้วย production app 3007; anonymous/invalid session และ middleware public/protected paths | `routes-final.log` |
| verify | lint/type/source size/import checks/auth outage/isolated 1,887 ผ่าน, 2 skipped ตามเดิม/build/PWA/SW/bundle ผ่าน | `verify-final.log` |
| build หลังแก้หัวแอป | ผ่าน compile/type/lint/build; ตรวจ browser geometry ใหม่ | `header-build.log`, `browser-final.log` |
| browser หลัก | 27 ผ่าน: flags 8 แบบ × 3 บทบาท, hidden sources, keyboard/mobile, revision conflict/response loss, offline reload/sync, report >1,000 rows และ microsecond pagination | `browser-final.log` |
| โบนัส UI | 2 ผ่าน: สองสินค้า 140 บาท/สามสินค้า 340 บาท อัตราแยก เงินนับเงินครั้งเดียว ยืนยันจริงและเปิด REX ตามสินค้า | `bonus-three-browser.log` |
| UI smoke | 42 ผ่าน; cash PDF/sync/recovery/camera/Telegram config จำลอง | `ui-smoke-final.log` |
| ตรวจท้ายงาน | lint/typecheck/source-size/git diff --check ผ่านหลังแก้ครบ | `lint-final.log`, `typecheck-final.log`, `source-size-final.log`, `diff-check.log` |

Strict no-unused เพิ่มเติมพบของเดิม 1 จุด `tests/income-expense/cash-branch-transfer-contract.spec.ts:180` (`service` ไม่ถูกใช้) ตรวจพบใน snapshot ก่อนงานนี้ด้วย จึงคงไว้ตามขอบเขต ส่วน lint/typecheck มาตรฐานผ่าน ไม่มีการลดเกณฑ์หรือปิดกฎเพื่อให้งานผ่าน

ผลข้างต้นเป็นสถานะตอนส่งมอบ Phase 6; [Business/Route scrutiny รอบถัดมา](dried-cassava-scrutiny-20261204.md) ลบ unused client จุดนี้ตามคำสั่งสแกนของผู้ใช้แล้ว และแก้ same-revision legacy cache overwrite กับ validation ของ WEX cursor โดยคงสิทธิ์/ข้อมูลธุรกรรมเดิม

## ตรวจหน้าจอและไฟล์จริง

ตรวจ 375/1280px ไม่มี page overflow; brand text และสถานะออนไลน์ไม่ทับกัน (`dried-375.png`, `dried-1280.png`) ทดสอบออฟไลน์สร้างบิลสามสินค้าได้ลำดับ 1–2–3 เก็บผ่าน reload และซิงก์ครบโดยรายการไม่ปน ดาวน์โหลด `dried-offline.pdf` จากแอปจริงและเรนเดอร์อ่านชื่อ “ใบรับซื้อมันแห้ง” น้ำหนัก 100 กก./ยอด 200 บาทได้

รายงานจริง `mixed-report.pdf` และหน้า Print มีหัวมัน/มันแห้ง/ยางตรงกัน เรนเดอร์หน้าสินค้าและรับ–จ่ายแล้วตรง fixture: ยาง 19 + หัวมัน 39 + มันแห้ง 59 = 117 บาท ไม่มีการนับเงินซ้ำ ภาพ `mixed-report-render.png`, `mixed-report-pages-2.png`, `mixed-report-pages-3.png`, `mixed-report-print.png` เป็นข้อมูลทดสอบเท่านั้น

## ความคงเดิมของข้อมูล Local

ก่อน apply สำรอง custom-format public/private/Auth/migration schemas ขนาด 36,937,618 bytes และตรวจ `pg_restore --list` SHA-256 `2d3e57b5966a6b684a87f1ff812b5e57477e9352850f96d530beba6dafdd2902`

- apply migrations `030000–070000` ใน transaction และลง history: count/hash ของตารางเดิม 145/145 ตรง baseline หลังตัดเฉพาะ column ใหม่และแถวค่าตั้งมันแห้งที่ตั้งใจเพิ่มออก ไม่พบการแก้ข้อมูลธุรกิจ/Auth เดิม
- ก่อน `080000` สำรองอีกครั้ง 36,956,599 bytes SHA-256 `ac8506b487a0db8effa16699b5e666f9043fee21793ce55191d147199a9de8bf`; หลัง apply เปลี่ยนเฉพาะ dashboard snapshots ที่ตั้งใจให้ refresh (144/145 ตารางคงเดิม) คืนสถานะ cron ตามเดิม
- ตรวจท้ายงาน snapshots พร้อม 34/34 และมี `dried_cassava` ครบ มันแห้ง visible branches = 0 และมีค่าตั้งราคา 0/unready หนึ่งแถว ไม่สร้างราคาธุรกิจแทนผู้ใช้
- เทียบหลังชุดทดสอบกับ baseline: business tables คงเดิม; Auth 4 ตารางเปลี่ยนระหว่าง dev server ยังเปิดอยู่ จึงนำ Auth pre-data/data จาก backup ไปฐาน audit ชั่วคราวใน disposable stack แล้วเทียบรายแถว ไม่เพิ่ม/ลบผู้ใช้ 77 คนและ credentials/identity fields คงเดิม พบ user.updated_at, session.refreshed_at/updated_at, refresh token rotation และ audit ใหม่ `token_refreshed`/`token_revoked` เท่านั้น ยืนยันว่า pre/post migration Auth ตรงกันแล้ว ไม่ปิดบังการเปลี่ยนที่เกิดระหว่าง session
- schema snapshot `supabase-schema.sql` สร้างด้วย Supabase CLI 2.118.0 จาก Local หลัง migrations และ normalize trailing whitespace ไม่มีการใช้ snapshot แทน migration

หลักฐาน aggregate: `local-apply-receipt.json`, `refresh-apply-receipt.json`, `final-integrity-receipt.json`, `auth-differences-receipt.json` Backup และรายละเอียดข้อมูลเก็บใน ignored output ไม่บันทึกใน Vault หรือเอกสารสาธารณะ ฐาน audit ชั่วคราวลบหลังตรวจ ไม่ได้ทดลอง disaster restore ทั้งระบบ

## Scrutinize และการลดขอบเขต

ทางที่เล็กที่สุดคือขยาย product union/validation และ seam เดิม ไม่สร้าง catalog, ตารางธุรกรรม, stores, สูตร, คิวหรือ scheduler อีกชุด Trace ที่ตรวจ:

1. `purchase-product.ts` → middleware/auth → `submission.ts`/`sync-request.ts` → SQL `purchase_product`/payload guards → queue → local-feed/receipts; ทดสอบ unknown products, old server, IDB upgrade, retries และ compacted receipts
2. `purchase-ui.ts`/`purchase-ui-cache.ts` → location RPC/API → navigation/header/dashboard/threshold → report/source callbacks; ตรวจเก่ากับใหม่, stale revisions, hidden data และ exceptions ของผู้จัดการ
3. export/work/WEX/branch receipts → transfer payment → daily sources → reports; SQL workflow/contract รักษาสินค้า กันเที่ยวผสมและกันจ่ายซ้ำ
4. `individual-input.ts` → normalizer/calculator wrapper → claim/fingerprint/receipt → review/source; ผ่านสินค้า 7 ชุด ผลเก่า fingerprint เดิม exact replay และ concurrent employee/day

ปัญหาที่แก้ระหว่างตรวจ: ตัวเลือก legacy bonus ที่อาจนับมันแห้งผิดเส้นทาง, seed ลบค่าตั้งมันแห้งผ่าน profile cascade, แคช flags จากแท็บเก่าทับค่าใหม่, ชื่อเอกสาร/รับเข้าสาขา และหัวแอป desktop เบียดสถานะออนไลน์ แต่ละข้อมี regression/SQL/browser evidence ข้างต้น Test setup ที่ตัดเน็ตก่อน cache พร้อมหรือใช้ price revision เก่าแก้ที่ fixture โดยคง runtime guards เดิม; กรณี auto alert เปิดทับ branch selector ใน test ใช้ last-check timestamp ของ test คุมจังหวะ

**ผลรีวิว:** พร้อมส่งมอบ Local ตามขอบเขต; การใช้งานจริงต้องตั้งราคา/กติกา เปิดทีละสาขา และปล่อย Cloud ตาม runbook แยกจากหลักฐานนี้
