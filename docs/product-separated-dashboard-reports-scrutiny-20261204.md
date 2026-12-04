# Scrutiny — Dashboard, branch summaries, alerts and reports

ตรวจเมื่อ2026-12-04 Asia/Bangkok ต่อจากการพัฒนา2026-12-03 ขอบเขตคือBusiness LogicและRouteที่ต่อกับงานแยกสินค้า/สรุปสาขาแบบพับ ไม่ใช่การรับรองทุกโมดูลของrepository

## Intent และทางเลือกที่เล็กกว่า

คงUI/สูตร/สิทธิ์/รายงานเดิม แต่ลบผลลัพธ์ที่เลิกใช้และรับerrorในชั้นเดิม ใช้ `reportErrorResponse`/`reportCreateErrorResponse` ร่วม ไม่เพิ่มmiddleware/framework/workerใหม่ ไม่เปลี่ยนSQLหรือบัญชีเงิน

## Findings ที่แก้

- P1: `useRubberWeightAlert` เก็บalert/manualเก่าเมื่อsilent refreshตอบ401/403 แม้serverปฏิเสธแล้ว แก้clearผลและmanualเมื่อสิทธิ์ไม่ผ่าน ไม่ล้างผลสำหรับtransient500ตามพฤติกรรมเดิม
- P2: report detailอ่านheaderนอกtry/catch; collection current/deletions/POSTและDELETEก็ปล่อยtransport throwหลุด แก้ครอบเส้นทางที่ติดต่อฐานด้วยerror mapperเดิม คืนJSONและไม่retryการสร้าง/ลบโดยอัตโนมัติ
- P2: report error responsesไม่มีCache-Controlในหลายstatus รวม5xx แก้helperกลางให้private/no-store ไม่เปลี่ยนstatusหรือbusiness-error groups
- Dead Code: ลบarrays `traderRubberBills`/`farmerRubberBills`/`branchReceiptRubberBills` และcountsทั้ง3ที่ไม่มีproduct callerแล้ว เหลือเฉพาะเทสต์เก่าให้คงไว้ ใช้ `purchaseProducts[].groups` ชุดเดียวในPreview/PDF/Printและเทสต์ ลดfilterซ้ำ3รอบ

## Trace และexperiment ledger

| Run | ผลและข้อสรุป |
| --- | --- |
| strict unused baseline | noUnusedLocals/noUnusedParametersผ่าน จึงไม่มีimport/localที่ยืนยันว่าunusedให้ลบ พบreturned groupsเก่าโดยค้นreferencesทั้งsrc/testsแทน |
| auth refresh regressionก่อนแก้ | 401และ403ยังคืนalertเก่า; control500เก็บผลได้ตามเดิม ยืนยันว่าแก้เฉพาะauthorization denial ไม่ใช่ล้างทุกerror |
| detail headerก่อนแก้ | rejected promiseหลุดจากGET และreturned errorไม่มีno-store |
| sibling Routeก่อนแก้ | list/deletions/delete/wake/create transport rejectionหลุดทุกกรณี ใช้mockเฉพาะboundaryฐาน ไม่มีธุรกรรมจริง |
| หลังแก้ | 10focused casesผ่าน รวมno retryหลังmutation failure และredaction/private JSON |
| isolated full | 1835ผ่าน/2existing live-OCR skips รวม regressionsใหม่10ข้อ |
| browser warmup | cold dev moduleยังขึ้นกำลังโหลดเกินexpect5s จึงแก้helperรอreadiness20s ไม่มีการแก้productเพื่อกลบfailure |

## ผลตรวจและขอบเขต

- Focused route/helper/presentation/dashboard/threshold regressions45ผ่าน; targetedสุดท้าย10ผ่าน
- Strict unused/typecheck, lint, source-sizeและTime/Payroll import-directionผ่าน
- Application Localอ่านreportเดิม6ฉบับHTTP200ครบหลังแก้ ไม่สร้าง/ลบรายงานบนข้อมูลLocal
- Browserจริง4ผ่าน: manual failureก่อนauto, open resultsปิดหลัง401/403, reportจริงสองสินค้า/1,001รายการ/Preview/PDF/Print; controlของtransient500อยู่ในfocused suite
- อัปเดตReport Batch/Branch Threshold Alerts/Core Brainด้วยatomic CASและอ่านกลับตรวจSHAตรงกัน Vault auditไม่มีissueเพิ่ม ปิดเฉพาะtest app3007 คง Local3000
- ไม่รันSQLหรือproduction buildซ้ำในรอบscanนี้ ไม่มีmigration/schema change; TypeScriptตรวจstrictunusedพร้อมRoute/helper regressionและauthenticatedHTTPจริงแล้ว ไม่มีcommit/push/Cloudwrite/deploy

Verdict: ผ่านการตรวจในขอบเขตนี้ หลังแก้authorization stale resultและRoute transport failures ไม่พบblockerค้างจากเส้นทางที่ตรวจ

หลักฐานrawอยู่ignored `output/product-separated-dashboard-reports-20261203/scrutiny-*` ไม่บันทึกcredentialsหรือข้อมูลจริงในเอกสาร
