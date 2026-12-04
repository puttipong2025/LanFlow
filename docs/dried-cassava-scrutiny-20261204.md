# Business Logic / Route scrutiny — สามสินค้า

ตรวจ 2026-12-04 หลังเพิ่มมันแห้ง ตาม `scrutinize` และ `debug-mantra` เป้าหมายคือรักษาชนิดสินค้า สิทธิ์ งานค้างและผลเงินเดิม พร้อมลบโค้ดที่พิสูจน์ว่าไม่ใช้ ขอบเขตครอบคลุม purchase-product/header, middleware/auth, queue/probe/retry, visibility cache/bootstrap, WEX/export cursors และ bonus/report/financial seams ของงานสามสินค้า

## Dead Code ที่ลบออก

ลบตัวแปร `service` และการสร้าง Supabase client ที่ไม่เคยใช้ใน `tests/income-expense/cash-branch-transfer-contract.spec.ts` ภายในกรณี `exact, shortage, overage, zero, and duplicate receipt` จุดเดิม line 180 Client นี้ไม่ถูกอ่านแม้แต่ครั้งเดียวและปิด persist/auto-refresh อยู่แล้ว การลบไม่เปลี่ยน request/fixture ของการทดสอบ ไม่ลบ import `createClient` เพราะกรณีอื่นยังใช้

strict TypeScript `--noUnusedLocals --noUnusedParameters` ก่อนแก้พบจุดนี้เพียงจุดเดียว หลังลบผ่าน AST scan ครอบคลุม business modules 70 ไฟล์/260 exported runtime declarations ไม่มี candidate ที่ชื่อปรากฏครั้งเดียวใน source การสแกนชื่อเป็นตัวกรองเบื้องต้น ไม่ถือว่าใช้แทน call graph หรืออนุญาตให้ลบ Next route handlers ที่ framework เรียก

## บั๊กที่แก้ไข

### 1. แท็บเก่าทับ cache revision เดียวกันแล้วค่ามันแห้งหายหรือย้อนค่า

**ผลกระทบ:** เมื่อแท็บเก่าเขียนทั้ง revision receipt และ bootstrap โดยไม่มี field มันแห้ง การเปิดแอปออฟไลน์ใหม่อาจซ่อนมันแห้งที่เปิดไว้ หรือย้อนค่าที่เพิ่งปิดเป็นเปิด ไม่เปลี่ยนข้อมูลธุรกรรมหรือสิทธิ์ API

**เส้นทาง:** `writeBootstrapCache` → `rememberPurchaseUi` เขียน `lanflow:purchase-ui:<owner>:<branch>:<revision>` → แท็บเก่าเขียน key เดิมโดยไม่มี dried field → `readBootstrapCache` → `latestPurchaseUi` หา dried revision ไม่พบหรือเลือกค่ารุ่นก่อน → navigation/alerts ใช้ flag ผิด

**หลักฐาน:** regression ทำ new receipt true/revision 4 แล้วจำลอง code เก่าเขียน key 4 และ bootstrap ทับ Node Inspector หยุดที่ cache return พบ `driedRevision=-1` กรณี false/revision 6 ที่ถูกทับก็ย้อนเป็น true/revision 4 ได้ control ที่ fallback รู้ค่าอยู่แล้ว/ไม่มีการเขียนทับไม่พัง จึงหักล้างปัญหา server/revision ordering เพียงอย่างเดียว

**แก้:** `src/lib/lanflow/purchase-ui-cache.ts:14` เก็บสำเนาค่าที่มีมันแห้งใน suffix `dried_cassava:<revision>` ซึ่ง client เก่าไม่เขียน อ่านร่วมกับ keys เดิมโดยเลือก explicit dried field ล่าสุด และคงยาง/หัวมันจาก receipt ใหม่ตามเดิม การล้าง cache ตามบัญชีครอบคลุมทั้งสองรูปแบบ ใช้ระบบ cache เดิม ไม่เพิ่ม store/worker

### 2. WEX cursor ยอมรับ timestamp ที่ PostgreSQL/ตัวกรองอ่านไม่ได้

**ผลกระทบ:** `Date.parse` ยอมรับ `2026-02-31...` แล้วเลื่อนไป 3 มีนาคม รวมถึง RFC date ที่มี comma และค่า `"0"` Decoder จึงส่งต่อค่าที่ผู้ใช้ส่งเข้า `.or(...)` ทำให้ query ล้มเหลวและ route อาจตอบ 500 แทน 400 นอกจากนี้ยังไม่จำกัดขนาด cursor ก่อน decode

**เส้นทาง:** `GET export-vehicle-weigh-bills` → base64/JSON decoder → permissive timestamp check → scoped query `.or(created_at...)` → PostgreSQL/PostgREST error → error response

**หลักฐาน:** debugger หยุดที่ decoder พบ 31 กุมภาพันธ์แปลงเป็น 3 มีนาคม และ Route mock ยังตอบ 200 ทดสอบ SELECT จริงแบบอ่านอย่างเดียวในฐาน disposable: canonical microseconds ตอบ 200; วันที่ผิด/`"0"` ตอบ 400 code `22008`; RFC comma ตอบ 400 `PGRST100` โดย auth/product/branch เหมือนกัน ไม่มีข้อมูล corrupt หรือการเขียนข้อมูล

**แก้:** `src/app/api/lanflow/export-vehicle-weigh-bills/route.ts:42` ใช้ `isIsoTimestamp` ของโครงการ ซึ่งตรวจ calendar จริงและคง microseconds; line 74 จำกัด cursor 4,096 ตัวอักษรก่อน decode คืน 400/no-store และไม่ query ฐานข้อมูลสำหรับ input ผิด ตรวจครบยาง/หัวมัน/มันแห้ง

## การเลือกแนวทางที่เล็กกว่า

ใช้ตัวตรวจ timestamp และ cache เดิม ไม่สร้าง parser, endpoint, protocol catalog หรือ cache store ใหม่ เก็บ compatibility กับ key/field/receipt เก่า และเพิ่มเพียง key ที่ client เก่าเขียนทับไม่ได้ ไม่แก้สูตร ราคา เลข การเงิน RLS หรือ migrations ไม่ใช้ชื่อ export ที่ framework เรียกเป็นเหตุลบโค้ด

## หลักฐานและขอบเขตการยืนยัน

เก็บ reproduction, debugger และ disproof ใน ignored `output/dried-cassava-scrutiny/`:

- `repro-before.log`: 14 regression cases ล้มเหลวก่อนแก้
- `debug-paths-before.log`: Node Inspector 4 breakpoint hits ไม่มี debug instrumentation ใน production
- `postgrest-disproof.log`: SELECT จริงเทียบ canonical/impossible/RFC/zero timestamp ไม่มี write
- `focused-after.log`: 46 ผ่านหลังแก้ รวม regression 14 และ compatibility/payload/cache เดิม
- `unused-before.log`/`unused-after.log`: strict unused จาก 1 จุดเป็นผ่าน
- `export-references-before.json`/`export-references-after.json`: scope 70 modules/260 exports ไม่มี single-name candidate

ไม่อ้างว่า scan นี้ครอบคลุมทุก subsystem ของ repository หรือเป็นหลักฐาน Cloud deployment

การนำ WEX contract suite เดิมเข้าชุด isolated เพิ่มพบ expected value เก่าที่ให้ `user` พร้อม stale manager flag ผ่านได้ ตรวจ ADR 0049, `deriveEffectiveCapabilities` และ SQL `private.can_access_super_admin_features` แล้วตรงกันว่าต้องเป็น `admin` จึงแก้ fixture ให้ใช้ Admin manager และเพิ่ม assertion ปฏิเสธ User ที่มี flag ค้าง พร้อมแก้ถ้อยคำเก่าใน `docs/module-development-rules.md:241` ไม่เปลี่ยนหรือผ่อนสิทธิ์ production

## ผลตรวจสุดท้าย

| ชุด | ผล | หลักฐานใน `output/dried-cassava-scrutiny/` |
| --- | --- | --- |
| Focused regression/compatibility | 46 ผ่าน | `focused-after.log` |
| Isolated รวม WEX contract | 1,909 ผ่าน / 2 existing skips | `isolated-final.log` |
| lint/typecheck/strict-unused | ผ่าน ไม่มี unused ที่ compiler รายงาน | `lint-final.log`, `typecheck-final.log`, `unused-final.log` |
| source size/import directions | ผ่าน; grandfather 15 ไฟล์ไม่โต และ Time/Payroll 33 modules ไม่มี cycle | `verify.log` |
| Auth outage | /login 200 และ 0 Supabase requests | `verify.log` |
| Production build/PWA/SW/bundle | ผ่าน; first load 311.7/320.0 kB | `build-targeted-final.log` |
| Browser จริง | 3 ผ่าน: readiness/flags/auth aliases, offline 3 สินค้า+PDF+sync และ WEX malformed cursors+legacy same-revision overwrite+offline restart | `browser-final.log` |
| Route/auth | 115 ผ่าน ทั้ง anonymous/invalid session และ public/protected middleware paths | `routes-final.log` |
| Whitespace | git diff --check ผ่าน | `diff-check.log` |

ตรวจองค์ประกอบของ verify แล้วต่อด้วย browser production ที่ app3007 และฐาน disposable55631/55632 ไม่ seed/reset Local จริงหรือ deploy Cloud รอบแรกของชุดรวมพบ stale WEX fixture ตามที่อธิบายข้างต้นและแก้โดยคง authorization เดิม Browser รอบต้นที่ build ไม่มี Supabase URL ยืนยันจาก trace แล้ว build ใหม่ผ่าน wrapper ที่ส่ง environment ของฐานทดสอบครบ อีกกรณี automatic alert แทรก branch selector คุมจังหวะด้วย last-check timestamp ใน fixture ตามรูปแบบ dashboard/bonus เดิม โดยไม่เปลี่ยน runtime alert หรือ assertion ของสินค้า

**ผลรีวิว: ship ใน Local** — ทั้ง regression ที่เคยล้มเหลวและ Route/browser จริงผ่านแล้ว มีการแก้ production เพียง cache compatibility กับ cursor validation; สูตร/เลข/เงิน/สิทธิ์และ SQL migrations คงเดิม

ตรวจต่อใน [Business/Route รอบ2](dried-cassava-scrutiny-round2-20261204.md) พบและแก้ validation ก่อน legacy discard/identity lookup เพิ่ม ผลข้างต้นเป็นหลักฐานรอบแรก ไม่ใช้แทนผลตรวจรอบถัดไป
