# Business Logic / Route scrutiny รอบ 2 — สามสินค้า

ตรวจ 2026-12-04 ต่อจาก [รอบแรก](dried-cassava-scrutiny-20261204.md) ตาม scrutinize/debug-mantra เน้น legacy sync → product scope → identity lookup → conflict resolution → IndexedDB consumer พร้อมอ่าน WEX mutation/options, price controls/groups และสัญญาข้อความของ PostgreSQL รอบนี้แก้ production เพียง `src/app/api/lanflow/rubber-bills/route.ts`

## Dead Code

ไม่พบ unused เพิ่มจาก strict TypeScript `--noUnusedLocals --noUnusedParameters` และ AST รอบนี้ 70 business modules/260 exported runtime declarations ไม่มี single-name candidate ไม่ลบ route handlers หรือ SQL functions ที่ framework/RPC เรียก และไม่อ้างว่าสแกนชื่อเพียงอย่างเดียวพิสูจน์ reachability ครบทั้ง repository

## P1 — ตรวจสินค้าช้ากว่าการสั่งทิ้งงาน legacy

**พบ:** product header/payload guard เดิมอยู่หลัง lookup `expectedServerId` ถ้าข้อมูลต่างกันหรือค้นไม่พบในสาขาที่อ่านได้ Route คืน409 `resolution=discard_local` ไปก่อนตรวจสินค้า

**ผล:** `recordRubberSyncFailure` ของคำสั่ง legacy ที่ไม่มี contractVersion2 ยอมรับ resolution ที่ผูก clientTempId/operation แล้วลบ draft จาก IndexedDB ได้ แม้คำขอนั้นมี header ผิดสินค้าก็ตาม Protocol2มี fence ป้องกัน discard อยู่แล้ว ปัญหานี้เกี่ยวกับ compatibility ของงานเก่า

**หลักฐาน:** ทำ header/body ผิดคู่ครบ6แบบของยาง/หัวมัน/มันแห้ง × lookup missing/other ใช้ auth/สาขาเหมือนกัน พบ409/discard ทั้งหมด เปลี่ยนเฉพาะ header ให้ตรงจะเป็น legacy absence control เดิม Node Inspectorยืนยันเข้าบล็อก lookupก่อน product guard และทดสอบ IndexedDBจริงด้วย draftสังเคราะห์แล้วจำนวน draftเหลือ0ก่อนแก้

**แก้:** ย้าย `isPurchasePayloadProduct` เดิมขึ้นหลัง submission identity validation และก่อน lookup/ผลdiscard/RPC คืน400/no-storeเมื่อสินค้าไม่ตรง โดยไม่เปลี่ยน consumer หรือกติกา legitimate missing-bill conflict

## P2 — ข้อความรหัสอ้างอิงไม่ผ่านสัญญา PostgreSQL/คำสั่ง

**พบ:** `clientTempId`/`idempotencyKey` เดิมตรวจแค่เป็นข้อความไม่ว่าง จึงยอมรับ NUL และ unpaired surrogate ที่ JSONBไม่รองรับ รวมถึง clientTempIdเกินขอบเขต512codepointsของ command context/central queue

**ผล:** invalid identityไปถึง lookup/RPC แล้วอาจกลายเป็น permanent database error ที่ Routeตอบ503ให้ retry หรือเข้า absence/discard path ส่วน IDเกิน512ขัดกับ command-context API/queue contract

**หลักฐาน:** อ่านอย่างเดียวบน PostgreSQLฐานdisposable: JSONBที่มีNULหรือsurrogateขาดคู่ถูกปฏิเสธ แต่อีโมจิ512ตัวเก็บได้และlength=512 ไม่ใช่1024 Node Inspectorยืนยัน guardเดิมปล่อยNUL/513ตัวไปต่อ ขณะที่512ASCIIและ512emojiควรถูกยอมรับ ตรวจ aggregate Localจริงพบ existing clientTempIdเกิน512จำนวน0 ไม่อ่านหรือแก้ข้อมูลลูกค้ารายแถว

**แก้:** ใช้ `isPostgresText` เดิมกับสอง textual identity fields; clientTempIdมี quick bound1024UTF16unitsและขอบเขต512Unicode codepointsตามสัญญาเดิม ไม่ใช้ `length<=512` เพียงอย่างเดียว ไม่จำกัดidempotencyKeyตาม512เพราะ legacy keyมีoperation/revisionต่อท้าย และไม่เพิ่มschema migration

## วิธีพิสูจน์และทางที่เล็กกว่า

- ก่อนแก้ regression40กรณี:31fail/9pass ได้แก่ mismatch/invalid identity/IndexedDB draft loss และ matching-scope/Unicode boundary controls
- Node Inspector10breakpoint hits ที่ identity guardและexpected-ID lookup ไม่มี debug probesค้างในproduction
- Disproofก่อนแก้: correct headerและ512emojiยังผ่าน; เปลี่ยนเพียงheaderทำให้เกิดปัญหา จึงไม่ใช่RLS/ข้อมูลlookupcorrupt; ใช้consumerจริงยืนยันการลบและแยกJSONBconstraintด้วยread-onlySQL
- หลังแก้ focused106ผ่าน รวม40กรณีใหม่, sync recovery, product capability/payloadและcompatibilityเดิม ไม่เปลี่ยนสูตร เลข เงิน สิทธิ์ คิวconsumer หรือmigrations
- WEX mutation/optionsและcontrols/groupsไม่พบข้อบกพร่องเพิ่มที่พิสูจน์ได้จากเส้นทางที่อ่าน จึงไม่เพิ่มwrapper/refactorจากสมมติฐานเพียงอย่างเดียว

หลักฐานใน ignored `output/dried-cassava-scrutiny-round2/`: `repro-before.log`, `debug-before.log`, `postgres-disproof.log`, `focused-after.log`, `unused-before.log`, `export-references.json`, `ledger.md`

## ตรวจรับสุดท้าย

| ชุด | ผล | หลักฐานใน output ของรอบ2 |
| --- | --- | --- |
| Focused regression/compatibility | 106 ผ่าน รวม40กรณีใหม่ | `focused-after.log` |
| npm run verify | ผ่านทั้ง lint/typecheck/source/import/auth outage/isolated/build/PWA/SW/bundle | `verify-final.log` |
| Isolated | 1,949 ผ่าน /2existing skips | `verify-final.log` |
| Strict unused | ผ่าน ไม่มีunusedใหม่ให้ลบ | `unused-final.log` |
| Browser production | 4 ผ่าน รวมlegacy sync HTTP matrixและoffline3สินค้า/PDF/syncเดิม | `browser-final.log` |
| Route/auth | 115 ผ่าน | `routes-final.log` |
| Bundle | first load311.7/320.0kB | `verify-final.log` |
| Whitespace | git diff --checkผ่าน | `diff-check.log` |

ทดสอบproduction app3007กับdisposable Supabase55631/55632 ใช้wrapperส่งenvironmentครบ ไม่มีปัญหาbuild environmentรอบก่อนซ้ำ ไม่seed/reset/เขียนข้อมูลธุรกิจหรือAuthของLocalจริง/Cloud ไม่commit/push/deploy ไม่มีmigrationใหม่

**ผลรีวิว: ship ใน Local** — จุดที่เคยอนุญาตให้คำขอผิดสินค้าลบlegacydraftถูกกันก่อนlookupแล้ว และregression/HTTPจริงยืนยันว่าพฤติกรรมที่ถูกต้องยังผ่าน

ดูผลตรวจต่อใน [รอบ3 — export hydration และ UUID scope](dried-cassava-scrutiny-round3-20261204.md) สำหรับการป้องกัน partial success, options location validation และ UUID case equivalence
