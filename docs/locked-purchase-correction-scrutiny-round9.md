# แก้บิลที่ผูกเอกสาร — Business Logic / Route scrutiny รอบเก้า

วันที่14ธันวาคม2026 ตรวจการอนุมัติ/ยกเลิกคำขอพร้อมกัน เส้นทางdurable replay การคงผลทางการเงิน และcontractของapprove Route

## ทางแก้ที่เล็กกว่า

ตรวจrequestที่อ่านซ้ำหลังได้branch/request lockในเจ้าของอนุมัติเดิม หากหายหรือไม่pendingให้business rejectionเดิม ไม่เพิ่มlock/queue/workflowใหม่ และไม่เปลี่ยนRouteให้กลบconstraint errorทุกชนิดเป็น400 Durable resultยังถูกตรวจและreturnก่อนตรวจpendingเพื่อคงreplayของคำขอที่อนุมัติแล้ว

## ปัญหาและเส้นทาง

approveอ่านrequest → รอbranch lock → อีกsessionที่ถือbranch lockยกเลิกrequestผ่านpublic delete RPCแล้วcommit → approveได้lock → SELECTrequest FOR UPDATEได้0แถว → before_bill.idเป็นnull → insertpurchase_correction_contextละเมิดNOTNULL23502 → directapproveRouteตอบ500

publicdeleteและworkerใช้branch lockก่อนrow lockอยู่แล้ว ไม่พบเหตุให้เปลี่ยนลำดับล็อกทั้งระบบ จุดขาดคือapproveไม่ตรวจผลSELECTหลังรอlock ทั้งที่มีช่องให้requestถูกลบระหว่างinitial readกับreadหลังlock

แก้ `supabase/migrations/20261213011000_locked_purchase_settlement.sql` ในdraftที่ยังไม่ติดตั้งบนฐานใช้งานจริง เพิ่มguardหลังdurable replay recheckและก่อนอ่านbill/context ให้raiseข้อความไม่พบคำขอที่รออนุมัติ(P0001) Routeเดิมจัดเป็น400 ไม่มีการสร้างsettlement/resultใหม่

## Ledger

| สมมติฐาน / การทดลอง | หลักฐาน / ข้อสรุป |
| --- | --- |
| ยกเลิกอาจถือrequestก่อนbranchจนdeadlock, missingrequestguardไม่พอ, หรือactor/revisionหาย | ไล่publicdelete wrapperและworkerพบbranchก่อนrequestตามเดิม MissingIDก่อนเริ่มมีunitSQLผ่านอยู่แล้ว แต่หลังbranchwaitมีSELECTrequestใหม่โดยไม่ตรวจfound แยกเหตุจากpermission/revision |
| Reproconcurrencyจริง |ใช้schema-only fixtureที่commitในโหมดconcurrency: holderล็อกสาขา, approvalอีกconnectionอ่านrequestแล้วรอ ตรวจpg_stat_activityให้ถึงLockจริงก่อนให้holderเรียกpublicdeleteและcommit ไม่มีการเดาจังหวะด้วยsleepนาน |
| Red run |SQL193assertionsและexport/report/approval/supplement lock controlsเดิมผ่าน แต่ใหม่ล้ม23502ตรงentity_idnullในcontextพร้อมSQLCONTEXTยืนยันfailpath ไม่ใช่การเดาHTTP500จากmock |
| Disproof / control |คำขอไม่พบตั้งแต่ก่อนเริ่มใช้businesserrorแล้ว และcancelRPC/workerรักษาลำดับbranchlockอยู่ จึงไม่แก้missingIDแรก/lockordering/permissionทั้งระบบหรือRouteerrorทั่วไป |
| วิธีแก้ |recheckrequest.idและpendingหลังได้lock โดยเก็บdurable result checkไว้ก่อนguard จากนั้นทดสอบจำนวนsettlements/resultsก่อน–หลังraceต้องเท่าเดิม |
| Green concurrency |SQL193และraceใหม่ผ่าน หลังcancelcommitการอนุมัติได้P0001 ไม่มี23502/deadlock จำนวนsettlementsและdurable resultsก่อน–หลังraceเท่าเดิม |

## ขอบเขตที่ตรวจเพิ่มเติม

- report Routeอ่านevidenceหลังbank rows และparserตรวจsnapshot/supplement identities/ยอดตามสัญญาของรอบก่อน ไม่พบปัญหาใหม่ที่ทำซ้ำได้จากtraceนี้
- receipt.net_weight/net_rubber_valueเป็นgenerated columnsในschemaจริง ไม่แก้โดยเขียนคอลัมน์generatedเอง
- role/location checksของmanagerคงglobal scopeตามเจ้าของสิทธิ์เดิม ไม่เพิ่มข้อจำกัดสาขาจากสมมติฐาน

## Dead Code

ไม่พบunusedเพิ่มเติมจากcall graphที่ตรวจ ไม่ลบSQL wrappers/legacyownersที่ยังมีผู้เรียก Guardที่เพิ่มอยู่ในเจ้าของเดิม ไม่เพิ่มฟังก์ชันAPIซ้ำ

## ผลตรวจรับ

- SQLฟีเจอร์193 assertions + regressionเดิม11ชุด/360 assertionsผ่าน รวม553 พร้อมconcurrent cancellation/approvalที่fail23502ก่อนแก้และผ่านP0001หลังแก้ ไม่มีfinancial effectsเพิ่ม
- Strictunused/types, lint, source-sizeและimport-directionผ่าน ไม่พบunusedเพิ่ม
- Isolated/API2,297 passed / 2existing skips รวมRoutecontractของP0001จากคำขอที่ถูกยกเลิกต้องตอบ400และไม่เผยprivate diagnostic
- Concurrencycontrolsเดิมไม่มีdeadlock exportconflict2,985msและbranchserialization1,324–1,893msรวมDocker/ภาระเครื่อง เวลานี้ไม่ใช่SQLlockwaitอย่างเดียว SQLcontrolsเดิมยังใช้statement_timeout2s/lock_timeout250ms ส่วนcancelraceใหม่ใช้statement_timeout5s/lock_timeout4sและpg_stat_activitybarrierเพื่อประสานsessions ไม่ใช่การวัดperformanceProduction
- ไม่มีproductionTypeScript/UI/Routecodeเปลี่ยนรอบนี้ ไม่รันUI/build/SW/bundleซ้ำ ผลรอบแปดเป็นหลักฐานเดิม ไม่อ้างเป็นการรันใหม่

คำสั่งหลัก: `node scripts/verify-locked-purchase-corrections.mjs --concurrency`, regression11ชุดผ่านharnessเดียวกัน, `npm run test:isolated`, strictTypeScript unused scan, lintและscriptsตรวจsource/import

ฐานSQLเป็นschema-onlyแยก/synthetic fixtures Raceใช้PostgreSQLsessionsจริงในฐานแยกและAPIboundary fixture ไม่มีการติดตั้งLocalหลัก/Cloudหรือdeploy

Verdict: ship ในขอบเขตที่ตรวจ ยกเลิกระหว่างapprovalรอlockไม่ทำให้constraint500และไม่สร้างผลทางการเงินเพิ่ม ขั้นตอนreleaseยังไม่ได้ทำ
