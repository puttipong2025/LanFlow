# Business Logic / Route scrutiny รอบ3 — ส่งออกสามสินค้า

ตรวจรายละเอียดส่งออกต่อใน [รอบ 4](dried-cassava-scrutiny-round4-20261204.md)

ตรวจ 2026-12-04 ต่อจาก [รอบ2](dried-cassava-scrutiny-round2-20261204.md) เน้นรายการส่งออกจาก RPC page IDs → hydration → cursor/UI, ตัวเลือกส่งออกและสิทธิ์ตามสาขา อ่าน approval groups/controls และ branch receipts ประกอบ ใช้ scrutinize/debug-mantra ไม่มีการออกแบบโมดูลใหม่

## Dead Code

ไม่พบ unused เพิ่มจาก strict TypeScript และ AST 70 business modules/260 exported runtime declarations ไม่ลบ Next route handlers/SQL RPC ที่ framework เรียก หรือสร้างการ refactor เพื่อให้มีรายการลบ

## 1. รายการส่งออกตอบสำเร็จแม้ page/hydration ไม่ครบ

**เส้นทาง:** `GET rubber-exports` รับ `get_rubber_export_page_ids` แล้วอ่านรายละเอียดอีก request ก่อนสร้าง response เดิมใช้ `(data ?? {})`, `ids ?? []` และ `flatMap` ข้าม ID ที่รายละเอียดหาย จึงส่ง200พร้อมรายการบางส่วนและ cursor ที่ผ่าน IDนั้น หรือแปลง upstream null เป็นรายการว่างที่ดูสำเร็จได้

**พิสูจน์:** ถือ auth/สาขา/สินค้า/page IDs[A,B] เดิม เปลี่ยนเฉพาะข้อมูล hydration ให้เหลือ[A] พบ response200/exports[A]/nextCursor B; control ที่ข้อมูลครบได้[A,B] ตามเดิม Node Inspectorหยุดที่การสร้างresponseเห็น IDsกับMapไม่เท่ากัน ทดสอบ null/duplicate/oversized/missing cursor, wrong branch/product, rowถูกลบระหว่างอ่าน และ tailต่างกัน1microsecondด้วย

**แก้:** ตรวจpage shape, ขอบเขต/UUID/IDไม่ซ้ำ, pointerตรงtail และรายละเอียดต้องครบชุด/ตรงสาขา-สินค้า-status พร้อมเปรียบเทียบtimestampระดับmicrosecond ก่อนสร้างresponse ถ้าอ่านไม่ครบคืน503/private no-storeให้ลองใหม่ ไม่แสดงเป็นข้อมูลว่างหรือบางส่วนที่สำเร็จ เพิ่มproduct filterในqueryเดิม ใช้primitivesเดิม ไม่เพิ่มRPC/migrationหรือtransaction framework

ตรวจ runtime `pg_get_functiondef` แล้ว SQLยังส่งtail metadataของหน้าสุดท้ายแม้hasMore=false จึงรองรับสัญญานี้ รวมหน้าสุดท้ายที่มีรายการน้อยกว่าlimit และยังส่งnextCursor=nullตามเดิม ไม่มีการบังคับให้เปลี่ยนSQLตามvalidatorใหม่

## 2. ตัวเลือกส่งออกไม่ตรวจ UUID สาขาก่อน RPC

**เส้นทาง:** `GET rubber-exports/options` เดิมให้ผู้จัดการผ่านpermissionแล้วส่งlocationIdว่าง/ผิดรูปแบบไปยังUUID RPC การแปลงชนิดในPostgreSQLล้มเหลวและอาจกลายเป็น500แทน400

**พิสูจน์:** authผู้จัดการเดียวกัน locationIdว่างยังเรียกRPCได้ในrepro; read-only PostgreSQLปฏิเสธempty/invalid UUIDก่อน functionทำงาน เปลี่ยนเป็นUUIDถูกต้องยังต้องอ่านได้ และสาขาอื่นสำหรับAdminต้องยัง403

**แก้:** ใช้ `isUuid` เดิมหลังauthก่อนpermission/RPC ปฏิเสธ400โดยไม่แตะฐานข้อมูลธุรกิจจากinputผิด ตรวจครบยาง/หัวมัน/มันแห้ง

## 3. UUID เปลี่ยนตัวพิมพ์แล้ว Admin ถูกปฏิเสธทั้งที่เป็นสาขาเดิม

**เส้นทาง:** `canAccessRubberExports`/`canAdministerRubberExports` ใช้ `.includes` แบบcase-sensitive ในขณะที่ตัวตรวจUUIDยอมรับuppercaseและPostgreSQLมองเป็นUUIDเดียวกัน Cursor scopeก็เทียบสาขาเป็นข้อความตรงตัว

**พิสูจน์:** Adminมอบหมายสาขาlowercaseได้true แต่คำขอuppercaseของUUIDเดียวกันได้false; read-only SQLเปรียบเทียบUUIDสองรูปแบบได้true ทดสอบrole Userพร้อมflagค้าง/สาขาอื่น/ผู้ดูที่ไม่มีสิทธิ์verifyเพื่อหักล้างการขยายสิทธิ์

**แก้:** เทียบUUIDสาขาโดยlowercaseในpermission helpersและcursor scopeเดิม ไม่เปลี่ยนroles, capabilities, RLSหรือowner scope ทดสอบต่อRouteและcursorจากuppercase→lowercaseแล้ว รวมตัวเลือกส่งออกและคง403สาขาอื่น

## หลักฐานและขอบเขต

- Initial reproductionมี52fail/3passรวมquery-shape assertions3จุด จึงตัดassertionsที่ผูกกับimplementationออก ให้controlตรวจresponseจริง การรันpublic behaviorก่อนแก้พบ5fail/2passแล้วหยุดด้วยmax-failures; เก็บboundaryอื่นไว้ตรวจหลังแก้
- Node Inspector8breakpoint hits; PostgreSQL differentialแบบread-only ไม่มีdebug probesค้างในproduction
- Focusedชุดสุดท้าย61กรณีตรวจboundary/role/cursor และชุดcompatibilityก่อนหน้า101ผ่าน ก่อนเพิ่มpublic UUID-route controls3กรณี
- สินค้ามี3ชนิดตามเดิม ไม่มีการเปลี่ยนสูตร เลข เงิน schema หรือmigrations ตรวจbranch receipts/approval controls/groupsไม่พบข้อบกพร่องเพิ่มที่ทำให้เกิดซ้ำได้ในขอบเขตที่อ่าน

หลักฐานใน ignored `output/dried-cassava-scrutiny-round3/`: `repro-before.log`, `behavior-repro-before.log`, `debug-before.log`, `postgres-disproof.log`, `focused-after.log`, `contract-final.log`, `unused-final.log`, `ledger.md`

## ผลตรวจสุดท้าย

| ชุด | ผล | หลักฐานในoutputรอบ3 |
| --- | --- | --- |
| Public contract regression | 61ผ่าน | `contract-final.log` |
| npm run verify | lint/typecheck/source/import/auth outage/isolated/build/PWA/SW/bundleผ่านครบ | `verify-final.log` |
| Isolated | 2,010ผ่าน/2existing skips | `verify-final.log` |
| Strict unused | ผ่าน ไม่มีunusedเพิ่มให้ลบ | `unused-final.log` |
| Browserจริง | 5ผ่าน รวม6draft exportsสังเคราะห์ที่cleanupแล้ว, microsecond paging, final-page tail, Admin UUID aliases, read-only permissionsและforeign-branch denial | `browser-final.log` |
| Route/auth | 115ผ่าน | `routes-final.log` |
| Bundle | first load311.7/320kB | `verify-final.log` |
| Whitespace | git diff --checkผ่าน | `diff-check.log` |

ทดสอบproduction app3007กับdisposable Supabase55631/55632 คง environmentผ่านwrapperเดิม ไม่seed/reset/เปลี่ยนข้อมูลธุรกิจหรือAuthของLocalจริงหรือCloud ไม่มีmigration/commit/push/deploy

**ผลรีวิว: ship ใน Local** — การอ่านส่งออกที่ไม่ครบไม่ถูกส่งเป็นผลสำเร็จแล้ว และHTTPจริงยืนยันว่าข้อมูลปกติ/หน้าสุดท้าย/สิทธิ์สาขาเดิมยังทำงาน
