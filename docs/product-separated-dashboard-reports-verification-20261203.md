# แยกยาง/มันในภาพรวมและรายงาน — implementation ledger

สถานะ: พัฒนาและตรวจรับครบ4 Phase/26งานบน Local เมื่อ2026-12-03 ไม่มี Cloud write/commit/push/deploy

แผนหลัก: Obsidian `10_Daily/2026-12-03 1.md` ฉบับ3 และ `docs/product-separated-dashboard-reports-design.md` เป้าหมายคือแยกส่วนแสดงสินค้าโดยใช้ snapshot/สูตร/คิว/สิทธิ์/รายงานและการเงินร่วมเดิม ใช้การตั้งค่าเดิมในจัดการสินค้าและข้อยกเว้นตรวจสาขาสำหรับผู้จัดการ ไม่เพิ่มการตั้งค่าหรือโหมดใหม่

## Baseline และขอบเขตข้อมูล

- Focused baseline ก่อนแก้ 42 tests ผ่าน: purchase UI, branch-summary route, report presentation/response และ alert state
- Dedicated Supabase `lanflow-purchase-product-test` ใช้ API55631/DB55632 แยกจาก application Local API55421/DB55422 เตรียมด้วย `scripts/prepare-individual-bonus-tests.mjs --purchase-products`
- Application ทดสอบ port3007 มี build/cache แยกใน ignored `output/product-separated-dashboard-reports-20261203/app` ไม่ใช้ `.next` ร่วมกับ Local port3000
- การทดสอบที่แก้ fixtures ใช้ฐาน dedicated เท่านั้น ไม่ reset หรือ seed application Local
- Phase1: full DB105ไฟล์/2831assertionsผ่าน, isolated1825ผ่าน/2existing skips และ typecheck/lint/source/import checks ผ่าน ติดตั้ง forwards `20261203030000_shared_purchase_dashboard_readouts` และ `20261203040000_contain_shared_weight_rpc_context` บน Local หลังสำรอง archiveตรวจอ่านแล้ว เทียบ146public/private/Authตาราง count/hashตรงเดิม หลักฐาน `local-migration-receipt.json` และ `local-data-before/after.json` อยู่ ignored output

## Debug ledger

| การทดลอง | ผลและข้อสรุป |
| --- | --- |
| regressions ใหม่ก่อนแก้ | 3ล้มเหลว: manual payload ถูกกรองจนnull, ไม่มี display policy ของผู้จัดการ, report ยังไม่แยกสินค้า; parser caseผ่าน |
| หลังแก้ helper/presentation | ทั้ง4ผ่าน ใช้ capabilityเดิม ไม่เปลี่ยนค่าการแสดงของสาขา และเงินยกมาคงชุดเดียว |
| SQLใหม่บน dedicated | 17assertionsผ่าน: ไม่รวมน้ำหนัก สิทธิ์ข้ามสาขา equality missing metrics และเกณฑ์ร่วม |
| full DB regression รอบแรก | พบ expected counts เดิมต้องรวม unavailable ของมัน และ fixture ยังต้องการกลุ่มเกณฑ์แยกสินค้า; พบ product context ค้างหลัง RPC ตั้งค่าใน transactionเดียว |
| หักล้าง context hypothesis | feed/WEX ใน transactionเดียวเปลี่ยนสินค้าเมื่อเรียกการตั้งค่าก่อนหน้า จึงแก้การคืน caller context ทั้งสำเร็จและ exception เพิ่ม assertions โดยไม่แก้สูตรส่งออก |
| function SET clause probe | migration role ไม่มีสิทธิ์ตั้ง custom parameter ผ่าน function SET จึงไม่เพิ่ม parameter privilege ใช้ wrapper ที่คืน context เดิมแทน |
| Browser harness | source junction/cache เดิมทำให้404และ AuthContextซ้ำ ใช้สำเนา source จริง แยกcache พร้อม PostCSS และ shared Supabase source โดยไม่แก้ Auth product code |
| Role/visibility matrix | พบปุ่มของสินค้ายังอยู่เพราะใช้สาขานอกสิทธิ์คำนวณ available products แก้ให้ส่งเฉพาะ authorized scope เข้า display policy; 3บทบาท×4ค่าซ่อนผ่าน |
| Manual error → automatic | regression ทำซ้ำได้: manual500แล้วรอบถัดไปใช้ inspectionค้าง ทำให้ hidden-only popupปรากฏ แก้ล้าง manual mode เมื่อไม่มีผลเปิดอยู่ ทั้ง errorและ effect restart; regressionผ่าน |
| PDF visual review | หัวข้อสินค้าค้างท้ายหน้าก่อนตาราง แก้กันพื้นที่ product/subgroup heading กับ headerและแถวแรก ตรวจภาพ3หน้าและ ActualTextผ่าน |
| Fresh DB rerun | resetแบบ no-seedต้องตามด้วย dedicated prepare เพื่อสร้าง Auth stubของ seed profile ตามสัญญาชุดทดสอบเดิม เมื่อprepareแล้ว SQL105ไฟล์/2831assertionsผ่าน ไม่มีการแก้ appเพื่อกลบ fixture failure |
| Offline/controlled browser | dev modeปิดSW จึงใช้ buildจริงบนport3007สำหรับ offline regression; presentation variantsและfont-error testsบล็อกSWเพื่อให้ page.routeควบคุมresponseจริง ไม่อ้างผลmockที่ถูกSWข้าม |
| Legacy settings test popup race | traceยืนยัน auto popupแทรกระหว่างเปิดbranch list/เลือกoption แล้วคืนfocusทำให้listปิด ชุดsettingsที่ไม่ได้ตรวจalertจึงseed last-checked timestampก่อนเปิด ส่วนเวลา/autoยังตรวจแยกในalert suite ไม่แก้productให้ซ่อนpopupเพื่อผ่านtest |

## Phase 2 — UI และการซ่อนสินค้า

- ใช้ข้อมูล snapshot ที่มีอยู่ แยกแนวโน้มยอดซื้อ/ต้นทุน/น้ำหนักยางและมัน ไม่เพิ่ม request หรือ worker แยกสินค้า
- BranchPurchaseSummary แสดงสองสินค้าในหนึ่งรายการสาขา ยอดเงินเดิมหนึ่งครั้ง รองรับ legacy rubber projection และ explicit null ของ metricเก่าโดยแสดงรอข้อมูล ไม่สร้างศูนย์แทนข้อมูลหาย
- UI สาขาใช้เกณฑ์ร่วมแต่เทียบ `>` ของสินค้านั้นเอง แยกสถานะ stale/missing/no threshold/normal/over threshold
- ผู้จัดการใช้ capabilityเดิมในการตรวจ Dashboard/branch/manual alerts/approval counts พร้อมซ่อนในสาขา; operational tabsยังใช้ flagsเดิม รอบautoไม่ยกเว้น
- Role matrix, capability revoke, manual error/auto, open-dialog reload, pending count+source branch+settingsเข้าถึงได้ ตรวจบน authenticated browser กับ dedicatedฐานจริง ปุ่มเป็นจำนวนสาขาและแสดง0 ไม่มี overflowที่390px/1280px
- Flagsของหน้าปัจจุบันยังใช้ boot snapshot ตาม ADR0121 การแก้ขณะเปิด dialogจึงมีผลเมื่อ reload ไม่เพิ่ม polling/บังคับปิดร่าง

## Phase 3 — รายงานและ Route audit

| เส้นทาง | ผลตรวจและขอบเขตที่คงไว้ |
| --- | --- |
| บิล/feed/queue/ราคา/อนุมัติ | ใช้ requestPurchaseProduct, product header และ RPC contextเดิม cursorผูกสินค้า/owner/location ตรวจ productก่อนpagination ไม่เพิ่ม feedหรืออนุมัติคนละ lifecycle |
| ส่งออก/รับเข้าสาขา | ต้นทาง source bill/export ต้องสินค้าเดียวกัน ใช้กฎเดิมที่มี SQL regression ไม่เปลี่ยนการรับยาง/มันเป็นคนละเงินสาขา |
| บิลรถ | `export-vehicle-weigh-bills/route.ts` ตรวจสินค้าในcursorและqueryก่อนlimit; ไม่ใช้ UI flagห้ามธุรกรรม |
| เกณฑ์น้ำหนัก | ตั้งค่าเดิมอ้างกลุ่มrubberชุดเดียว ทั้งค่ากับสมาชิก public wrapperคืน caller contextก่อนจบทั้ง success/error ไม่เปลี่ยน productของ feed/WEXถัดไป |
| Report detail | ไม่อ่าน flagเพื่อกรองรายการ อ่าน report_items/sourceเป็นชุดพร้อมpaging/chunks คง shared ledger/opening/cutoff/lockและยอดเดิม เพิ่มเฉพาะ product labelของstock/work/bundle children |
| Report presentation/Preview/PDF/Print | shared purchaseProductsเรียงrubber/cassava แต่ละสินค้ามี3กลุ่มและยอดรวม หนึ่งledger ไม่มี report number/cutoffแยกสินค้า PDF headingอยู่กับตาราง |
| เงิน/รับ–จ่าย/นับเงิน/โบนัส/ประวัติผู้อนุมัติ | ไม่มี filterสินค้าใหม่ ไม่แยกเอกสารหรือยอดเงิน คง API/RLSและ source locksเดิม |

Authenticated HTTP จริงบน dedicatedฐานผ่าน mixed reportทั้งที่ซ่อนสองสินค้า, source-stock labelของมัน, report1,001รายการไม่ตกหล่น/ซ้ำ และ ordinaryอ่านreportนอกสาขา404 Presentation variantsเฉพาะยาง/เฉพาะมัน/ว่างใช้ detailจริงเป็นฐานแล้วควบคุม responseเพื่อตรวจ Preview/PDF/Print ไม่อ้างว่า variantsเหล่านี้เป็นเอกสารจริงใหม่

Application Local ตรวจซ้ำรายงานเดิม6ฉบับ HTTP200ครบ และ branch-summaries/threshold-alert/weight-group authenticated200ทั้ง3 anonymous401ทั้ง3 ไม่มีการสร้างรายงานหรือธุรกรรมทดสอบบนข้อมูล Local

## Phase 4 — verification receipts

หลักฐานคำสั่งและผลล่าสุดเก็บ ignored `output/product-separated-dashboard-reports-20261203/`:

- `db-final-prepared.log`: SQL105ไฟล์/2831assertionsผ่าน บนฐานแยก fresh+prepareก่อน browser fixtures
- `isolated-accepted.log`: 1825ผ่าน/2existing live-OCR skips
- `local-migration-receipt.json`:146ตาราง count/hashตรงเดิม archiveตรวจอ่านแล้ว ทั้งสอง forwardเฉพาะ Local
- `local-readout-http.json` และ report-product-read probe: readouts200/anon401 และรายงานจริง6ฉบับ200
- Schema refreshใช้ complete Local dumpและตรวจdiff เฉพาะ6public/private definitionsเดิม+4private implementationsและACLปิด direct execute ไม่ทับส่วนแก้ของงานก่อนหน้า

`build-accepted.log`: Next production buildผ่าน พร้อมtype validation/offline173assets/SW/bundle budget311.5kBจากเพดาน320kB สร้างในignored build copy ไม่แก้public/SWของworkspaceหรือใช้cacheร่วมกับdev port3000

`delivery-product-browser.log`: 8ผ่าน ครอบคลุม3บทบาท×4flags,ถอนcapability, pending count/source/settings,เปลี่ยนflagขณะเปิดผลแล้วreload,manual500ก่อนauto และรายงานจริง/variants/1,001รายการ

`delivery-reports-alerts.log`: 16ผ่าน (เลือกread-only/mocked5alert regressionsและ11report/print/PDF cases; ไม่รวมcash-group mutation caseของsuiteเดิม) ครอบคลุมfocusคืน/รอบตรวจ/in-flight/error/offline/empty/font-cache/cancel/searchable multi-page PDFและmobile report overflow

`isolated-delivery.log`:1825ผ่าน/2existing skipsหลังแก้hookและapproval label; `lint-delivery.log`, `typecheck-accepted.log`, source-size/import-direction/login-outage และdiff checkผ่าน โดยdiffมีเพียงGit line-ending warnings ไม่มีwhitespace errors

`visibility-accepted.log`:8ผ่านบนproduction build ครบsave4flags/concurrent CAS200+409/ordinaryและrevoked403/keyboard+conflict recovery/lost response/other-account draft/offline queuesและต้นทางทั้ง2สินค้าหลังcallback รวม browser32กรณีจากสามชุด ไม่มีการใช้suiteที่seed application Local

## Final scrutiny และขอบเขตส่งมอบ

ทางเลือกที่เล็กที่สุดคือใช้ snapshot/RPC/group/presentation/settingsเดิมร่วมกัน แทนสร้างบัญชี/worker/เกณฑ์/รายงานคนละสินค้า ติดตาม entry→auth/product scope→SQL projection→API validation→display policy→document output แล้ว แก้scopeของปุ่ม/GUC context/manual-error stateและPDF headingที่ทำซ้ำพบจริง พร้อมลบimports/ตัวแปรที่เป็นorphanจากUIเดิมในขอบเขตนี้

Verdict: ผ่านสำหรับ Local ตามขอบเขตแผน ไม่ใช่หลักฐาน Production deployment ไม่มี blockerของงานชุดนี้ค้าง ใช้เงิน/นับเงิน/โบนัส/ประวัติผู้อนุมัติร่วมเดิม งานเพิ่มตัวกรองสินค้าประวัติผู้อนุมัติยังถูกตัดออก

Daily `10_Daily/2026-12-03 1.md` อ่านกลับยืนยันครบ26/26 พร้อมimplementation_status complete อัปเดตอีก5โน้ต (hub/read-model/alerts/UI visibility/report) ด้วย atomic CASและตรวจbytes/SHAอ่านกลับตรง Vault auditเทียบก่อน/หลังไม่มีissueใหม่ในทุกหมวด คงปัญหาเก่าที่อยู่นอกขอบเขตเดิม และตรวจbacklinksผ่านObsidian CLIแล้ว ปิดเฉพาะtest application3007หลังตรวจ ทิ้ง application Local3000ให้ใช้งานต่อ

ก่อนนำไปenvironmentอื่นต้อง backupและตรวจlegacy cassava group mapping รวม forward column grant20261203020000และreadout forwardsตามลำดับ ไม่มีการยุบกลุ่มหรือapply Cloudอัตโนมัติในงานนี้ ผลตรวจ labelsของwork/bundleเป็นsource traceประกอบfinancial SQL regressionsเดิม ส่วนHTTPใหม่สร้างmixed purchase/stock fixturesบนฐานแยก ไม่อ้างว่าได้สร้างชุดจ่ายจริงใหม่เพื่อทดสอบทุกคู่กรณี

หลักฐานและ private recovery artifacts อยู่ ignored `output/product-separated-dashboard-reports-20261203/` ไม่บันทึกรหัสผ่าน token หรือข้อมูลรายแถวจริงในเอกสารนี้

## Follow-up — สรุปสาขาแบบพับ 2026-12-03

ตามคำขอผู้ใช้ สรุปสินค้าพับเป็นค่าเริ่มต้น แสดงชื่อยาง/มันกับน้ำหนักคงเหลือบนแถวไม่ตัดบรรทัด ลดpadding/gapและเลื่อนแนวนอนเฉพาะส่วนสินค้าเมื่อพื้นที่ไม่พอ ปุ่มขยายรายละเอียดสินค้าอยู่เหนือรายการสาขาเพียงจุดเดียวเพื่อไม่สร้างปุ่มซ้อนในbutton/option ขยายแล้วเห็นบิล/น้ำหนักวันนี้ ราคาเฉลี่ยและสถานะเกณฑ์ พับใหม่ทุกครั้งที่เปิดเมนู คงflags/manager badge/ข้อมูลเก่า/สถานะstaleและการเลือกสาขาเดิม

Focused browserตรวจ1280pxและ390pxผ่าน: พับ/ขยายด้วยEnterและSpace ไม่ปิดเมนูหรือเลือกสาขาเอง กลับมาพับหลังเปิดเมนูใหม่ ไม่มีbuttonซ้อนหรือpage overflow หลักฐาน `compact-summary-qa.log` และภาพcompact/expanded-summaryในignored output ใช้ฐานแยก อ่านUIจริง; lint/typecheck/source-sizeผ่าน ไม่เปลี่ยนSQL/APIหรือรันfull DB/buildซ้ำสำหรับการปรับlayoutนี้
