# แก้บิลที่ผูกเอกสาร — Business Logic / Route scrutiny รอบหก

วันที่14ธันวาคม2026 ตรวจผลอนุมัติผ่านคิวไปถึงการrefreshข้อมูลสาขาปลายทาง รวมผลตอบกลับของRouteและdurable replay

## ทางแก้ที่เล็กกว่า

ใช้protected correction contextเดิมบอกสาขาที่แก้จริงในผลอนุมัติ แล้วนำสาขาเหล่านั้นเข้าSetที่central-syncใช้invalidateอยู่แล้ว ไม่เพิ่มendpoint/event bus/polling และไม่invalidateทุกสาขาทั่วระบบ ใช้shared manager result validatorเดิมกับdirect approve Route เพื่อตรวจcontractเดียวกันและลบvalidationซ้ำ

## ปัญหาที่ทำซ้ำได้

### หลังอนุมัติข้ามสาขา บิลรับปลายทางยังแสดงต้นทุนเก่า

`private.restate_purchase_exports` แก้บิลรับปลายทางจริง แต่ผลอนุมัติไม่มีขอบเขตสาขาที่ได้รับผล และ `central-sync.ts` เพิ่มเฉพาะevent.locationIdในchanged Set จากนั้นacknowledgeคิวออกและเรียก `invalidateMoneyFlowLocation` เฉพาะต้นทาง การrefreshตอนรับคำสั่งก็ไม่พิสูจน์ว่าการอ่านใหม่เกิดหลังcommitของworker

Reproใช้QueryClientจริงและIndexedDBทดสอบ: บิลfeed/stockปลายทางถูกcacheไว้และไม่staleก่อนอนุมัติ เมื่อรับapproved updateที่ยืนยันcommand/request/billแล้ว คิวหายแต่ปลายทางisInvalidated=false โดยต้นทางrefreshแล้ว; สาขาที่ไม่เกี่ยวข้องคงเดิมได้ตามปกติ

แก้draft migration `20261213013000_purchase_correction_exports.sql` ให้สร้าง `affectedLocationIds` จากrubber_bill contextของbackend/transactionปัจจุบันหลังrestateทั้งหมด ครอบคลุมต้นทาง/บิลรับต่อเนื่อง เลือกdistinctและเรียงuuidก่อนเก็บในdurable result คิว/clientใช้รายการนี้เฉพาะผลapproveที่ยืนยันแล้ว และยังใช้scopeต้นทางสำหรับผลเก่าที่ไม่มีfieldนี้

### ตรวจขอบเขตสาขาก่อนนำไปใช้

เพิ่มfieldในcontractแบบoptionalเพื่อรองรับผลอนุมัติเดิม ถ้ามีต้องเป็นnonempty UUID array ก่อนรับเป็นconfirmed result รูปแบบผิดต้องไม่retireงานในclientหรือให้direct Routeตอบsuccess ใช้ `isConfirmedRubberManagerResult` ร่วมกันทั้งสองช่องทาง และใช้sameUuidสำหรับsync.id/billId เพื่อคงการรองรับUUIDตัวพิมพ์ต่างกันของRouteเดิม ส่วนนี้เป็นvalidationของcontractที่เพิ่มเพื่อแก้refresh scope ไม่อ้างว่าfieldนี้ถูกใช้ผิดอยู่แล้วในฐานProduction

## Dead Code / โค้ดที่ลดออก

ลบlocal `isRubberBillApprovalResult` หลังเปลี่ยนcall siteไปใช้shared validator และลบimports `isIsoTimestamp`, `isJsonObject`, `isSafePositiveInteger` จากapprove Route เป็นการลดตัวตรวจซ้ำที่กลายเป็นunusedหลังรวมเจ้าของ ไม่อ้างว่าฟังก์ชันเดิมไม่มีผู้เรียกก่อนแก้

## Ledger

| สมมติฐาน / การทดลอง | ผล / ข้อสรุป |
| --- | --- |
| ต้นทุนDBไม่ตาม, query keyผิด, completionrefreshเฉพาะต้นทาง หรือfieldหลุดระหว่างทาง | SQLตรวจต้นทุนบิลรับสองสาขาผ่าน แต่resultไม่มีสาขาปลายทาง; QueryClientจริงชี้ว่าต้นทางinvalidatedแต่feed/stockปลายทางไม่เปลี่ยน จึงแก้ทั้งผลอนุมัติและcompletion scopeโดยไม่เปลี่ยนสูตรต้นทุน |
| แก้ด้วยinvalidateทุกbranch/feed root | ไม่เลือก เพราะมีprotected contextที่ระบุเอกสารที่แก้จริงแล้ว ใช้จำนวนสาขาที่ได้รับผลจริงและdedupผ่านSetเดิมแทน |
| TS/API red run |5fail/88pass: downstreamcacheไม่refresh, invalid UUID arrayทำให้ackงานออก และdirectRouteยอมรับempty/string/invalid UUIDเป็น200; controlผลเก่าไม่มีfieldยังผ่าน |
| SQL red runหลังข้ามเที่ยงคืนไทย |7fail/171: metadata4กรณีหาย และdaily cash fixture3กรณีใช้current_dateUTCของวันที่13เทียบbillDateไทยวันที่14 จึงไม่ถือสามกรณีหลังเป็นproduction cash bug |
| Timezone differential |ตั้งtimezoneเฉพาะtransactionของfixtureเป็นAsia/Bangkok แล้วdaily cashทั้งสามผ่าน เหลือmetadata4fail ทำซ้ำด้วยสำเนาmigrationก่อนเพิ่มfieldเพื่อตัดความเสี่ยงไฟล์ถูกแก้ระหว่างharnessอ่าน แก้เฉพาะtest fixture ไม่เปลี่ยนtimezoneของฐานหลัก |
| หลังแก้ |TS/APIเฉพาะสองไฟล์93pass; SQL171passพร้อมconcurrencyและregressionเดิม360pass; เพิ่มassertionsของactual workerและretention replayเพื่อยืนยันfieldไม่หลุดกลางทาง |
| Strict typecheckรอบแรก |helperทดสอบกำหนดcallbackเป็นreturn tupleของPromise.all แต่defaultnoopคืนvoid แก้typeเฉพาะhelperเป็นPromise<unknown>โดยคงParametersของinvalidatorจริง ไม่ใช่production bug |

## ผลตรวจรับ

- SQLฟีเจอร์175 assertions + regressionเดิม11ชุด/360 assertionsผ่าน รวม535 ครบสามสินค้า มีactual worker receiptและdurable replayหลังลบคำขอที่ยังคงaffectedLocationIds
- Isolated/API2,292 passed / 2existing skips; หลังปรับtypeของhelperและเพิ่มUUIDต่างตัวพิมพ์ รันfocusedสองไฟล์อีกครั้ง93passed
- Browser UI7passed รวม390/1280px การส่งซ้ำ เปลี่ยนบัญชี/สาขาและlate callback
- Strict unused/types, lint, source-size, import-direction, production build, offline assets, service-workerและbundle budgetผ่าน First-load313.4KiB/320KiB
- Concurrencyไม่มีdeadlock: exportconflict232msรวมDocker; report/approval/supplement branchserialization399–420msรวมDocker ภายใต้statement_timeout2s/lock_timeout250ms

คำสั่งหลัก: `node scripts/verify-locked-purchase-corrections.mjs --concurrency`, regression11ชุดผ่านharnessเดียวกัน, `npm run test:isolated`, Playwrightไฟล์`tests/locked-purchase-ui.spec.ts`, strictTypeScript unused scan, lint/buildและSW/bundle scripts

ฐานSQLเป็นschema-onlyแยก/synthetic fixtures Client/APIใช้controlled fixturesร่วมกับQueryClient/IndexedDBจริง ไม่มีการติดตั้งLocalหลัก/Cloudหรือdeploy ไม่มีauthenticated browserต่อฐานเป้าหมายครบทั้งเส้นทาง การแก้migrationเป็นdraftเดิมที่ยังไม่ถูกติดตั้งบนฐานใช้งานจริง

Verdict: ship ในขอบเขตที่ตรวจ แก้ผลอนุมัติและcompletion refreshให้ครอบคลุมสาขาที่แก้จริงพร้อมregressionผ่าน ขั้นตอนreleaseบนฐานเป้าหมายยังไม่ได้ทำ
