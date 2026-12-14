# แก้บิลที่ผูกเอกสาร — Business Logic / Route scrutiny รอบเจ็ด

วันที่14ธันวาคม2026 ตรวจเส้นทางอ่านผลกระทบก่อนอนุมัติ การจัดการerror และการแสดงตัวเลขจากRPCต่อจากรอบหก

## ทางแก้ที่เล็กกว่า

เติมnetWeightจากบิลจริงเฉพาะoriginal_payloadของlocked correctionในtriggerสร้างคำขอเดิม ไม่เปลี่ยนcurrent_rubber_bill_payloadทั่วระบบ และไม่อ่านบิลปัจจุบันมาแทนค่าเดิมเมื่อเปิดreview จากนั้นใช้queryFnและisError/refetchของReact Queryเดิม ตรวจschemaของผลRPCก่อนคืนdataให้render ไม่เพิ่มError Boundaryใหม่ ไม่แทนข้อมูลผิดด้วย0/empty array และไม่แก้number formatterหรือworkflowอนุมัติทั้งระบบ

## ปัญหาและเส้นทาง

### ข้อมูลน้ำหนักก่อนแก้ขาดจากRPCจริง

Producer `private.current_rubber_bill_payload` เก็บheader weightแต่ไม่มีheader netWeight ขณะที่reviewอ่านrequest.original_payloadโดยตรง และUIเรียกformatNumber(before.netWeight)ซึ่งdefaultundefinedเป็น0 ทำให้บิลจริง100กก.แสดงก่อนแก้เป็น0 กรณีbrowserเดิมจำลองbefore.netWeightเองจึงไม่พบสัญญาที่ขาดนี้

SQLทดสอบpublic RPCจริงครบสามสินค้าล้มที่before.netWeightทั้งสาม แก้ `capture_locked_purchase_request` ให้เติมnetWeightจากบิลที่ownerล็อกไว้ ณINSERTของlocked correctionเท่านั้น การUPDATEคำขอเมื่ออนุมัติไม่เขียนทับน้ำหนักเดิม เพิ่มassertionหลังอนุมัติว่าค่ายังคง100แม้บิลกลายเป็น95

### ผลRPCผิดรูปแบบทำให้หน้าพังหรือแสดงNaN

`RubberBillApprovalModal` → `PurchaseCorrectionReview` → `get_purchase_correction_review` → queryFnที่เดิมใช้type assertion → React render before.netWeight/exports.length โดยไม่ตรวจdata

ก่อนแก้ข้อมูลตอบกลับที่ไม่ครบทำให้Reactเกิดuncaught TypeErrorและunmountหน้าที่อยู่ใต้root ส่วนnetTotalที่เป็นข้อความผ่านformatNumberแล้วแสดงNaNโดยไม่เข้าquery error UI ผู้ใช้จึงไม่มีกดลองใหม่ของreviewได้ในกรณีหน้าพัง

เพิ่มlocal type guardใน `src/components/rubber-bills/PurchaseCorrectionReview.tsx` ตรวจbefore/afterเป็นobject ตัวเลขweight/totalเป็นfinite number reportNumber/inTransferและexportsเป็นชนิดที่ใช้จริง หากผิดให้queryFnthrowเพื่อใช้error/refetch UIเดิม และคงnullเป็นผลที่ยอมรับได้สำหรับordinary updateที่ไม่ใช่locked correction

ส่วนguardเป็นการแก้การรับผลRPCผิดสัญญาที่browser boundary ไม่พบหลักฐานว่าฐานใช้งานจริงเก็บJSONเสีย การเติมweightเป็นการแก้contractในdraft migrationที่ยังไม่ติดตั้งบนฐานใช้งานจริง ไม่แก้หรือbackfillข้อมูลฐานจริง

## Ledger

| สมมติฐาน / ทดลอง | หลักฐาน / ข้อสรุป |
| --- | --- |
| เป้าหมายก่อนอนุมัติอาจพังจากquery error policy, JSXshape, formatter หรือข้อมูลproducer | Source traceพบtype assertionไม่ตรวจruntime และrenderอ่านnested fieldsทันที; RPCthrowเดิมเข้าquery errorได้แล้ว จึงตรวจเฉพาะsuccessful responseที่dataผิด |
| UI red runสามpayload | Browserจริง fail3:[]อ่านundefined.netWeight, before:nullอ่านnull.netWeight, exports:nullอ่านnull.length อีก7กรณีเดิมผ่าน รวมnull reviewที่ถูกต้องและvalid reviewบน390/1280px |
| แก้เฉพาะexports/default arraysจะพอหรือไม่ | เพิ่มpayloadที่shapeอื่นถูกแต่netTotal='broken' ไม่มีpageerrorแต่ไม่แสดงalertและไม่เปิดทางretry ทำให้red4กรณี ตัดการแก้ด้วยfallbackเฉพาะarrayหรือError Boundaryอย่างเดียว |
| วิธีแก้ | GuardในqueryFnให้errorเกิดภายในReact Query แทนหลังqueryสำเร็จในrender แล้วใช้ปุ่มลองใหม่เดิม ไม่เปลี่ยนสิทธิ์/การบันทึก/ผลอนุมัติ |
| หลังแก้ / producer compatibility | Browserทั้ง11กรณีผ่าน รวมmalformed→alert→manual retry→valid summaryครบ4payloadและ7controlsเดิม; เพิ่มSQLตรวจpublic review RPCจริงทั้งสามสินค้าเพื่อยืนยันtypeของsummaryและaffected exportsตรงกับconsumer |
| RPC producerจริง refutes fixture | หลังเพิ่มproducer contract testsได้3fail/181ตรงbefore.netWeightทั้งสาม ขณะที่affected export fieldsถูกต้อง พบcurrent_rubber_bill_payloadไม่มีheader netWeight จึงต้องแก้producerเฉพาะlocked requestก่อนถือว่าguardพร้อมใช้ |

## Dead Code

ไม่พบunused imports/locals/parametersเพิ่มเติมในขอบเขตนี้ การลบtype assertionเดิมเป็นการแทนด้วยruntime validation ไม่อ้างว่าเป็นการลบฟังก์ชันที่ไม่มีผู้เรียก

## ผลตรวจรับ

- SQLฟีเจอร์184 assertions + regressionเดิม11ชุด/360 assertionsผ่าน รวม544 ครอบคลุมreview RPCจริงทั้งสามสินค้า ตัวเลขsummary/ข้อมูลexports และน้ำหนักเดิมหลังอนุมัติ
- Browser UI11passed รวมmalformed responseสี่แบบที่แสดงalertแล้วmanual retryสำเร็จ ไม่มีpageerror และ390/1280px controlsเดิม
- Isolated/API2,292 passed / 2existing skips; strict unused/types, lint, source-sizeและimport-directionผ่าน
- Production build, offline assets, service-workerและbundle budgetผ่าน First-load313.4KiB/320KiB
- Concurrencyไม่มีdeadlock: exportconflict251msรวมDocker; report/approval/supplement branchserialization393–398msรวมDocker ภายใต้statement_timeout2s/lock_timeout250ms

คำสั่งหลัก: `node scripts/verify-locked-purchase-corrections.mjs --concurrency`, regression11ชุดผ่านharnessเดียวกัน, `npm run test:isolated`, Playwrightไฟล์`tests/locked-purchase-ui.spec.ts`, strictTypeScript unused scan, lint/buildและSW/bundle scripts

SQLเป็นschema-onlyแยกและข้อมูลสมมติ Browserใช้componentจริงกับcontrolled RPC fixtures พร้อมSQLproducer contract tests ไม่มีการติดตั้งLocalหลัก/Cloudหรือdeploy และไม่มีauthenticated browserต่อฐานเป้าหมายครบทั้งเส้นทาง

Verdict: ship ในขอบเขตที่ตรวจ แก้น้ำหนักก่อนแก้ที่หายจากproducerและการรับผลผิดรูปแบบพร้อมregressionผ่าน ขั้นตอนreleaseยังไม่ได้ทำ
