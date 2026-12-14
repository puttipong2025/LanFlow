# แก้บิลที่ผูกเอกสาร — Business Logic / Route scrutiny รอบห้า

ตรวจต่อเนื่อง13–14ธันวาคม2026 ตรวจคำขออนุมัติ สิทธิ์ผู้จัดการ การส่งผลซ้ำ และหลักฐานเงินของรายงานต่อจากรอบสี่ เป้าหมายคือรายงานต้องไม่แสดงยอดจากข้อมูลที่ตรวจไม่ครบ และคงเจ้าของ business logic/สิทธิ์เดิม

## ทางแก้ที่เล็กกว่า

ใช้ `isNonNegativeNumeric12Scale2` ที่ตรวจเงินของรายการแม่อยู่แล้วเพิ่มเงื่อนไขเดียวให้บิลลูกใน `src/lib/reports/purchase-transfer-evidence.ts` และย้ายRPCหลักฐานเดิมให้อ่านหลังbank rowsเสร็จ ไม่เพิ่มจำนวนRPC ไม่เปลี่ยนสูตรเงินกลาง ไม่เพิ่มschema/endpoint/workflow และไม่เปลี่ยนการอ่าน snapshot เก่าที่ไม่มีค่าเงินสาขา

## สิ่งที่พบและเส้นทาง

### รายงานอาจใช้ยอดโอนหลังแก้แทนหลักฐานเดิมเมื่ออนุมัติระหว่างโหลด

Report Routeอ่านbank rowsกับevidence RPCในPromise.allพร้อมกัน หากRPCเสร็จก่อนapproval commitจะยังไม่มีsnapshot แต่bank queryที่เสร็จทีหลังอ่านยอดใหม่4,200/partialได้ Routeจึงfallbackไปใช้ยอดใหม่ในรายงานเดิมแทน4,000/paid ทั้งที่ธุรกรรมอนุมัติเก็บsnapshotแล้ว

แก้ให้RPCหลักฐานเริ่มหลังbank rowsทุกpage/chunkเสร็จ หากbank rowsเห็นค่าหลังอนุมัติ RPCที่เริ่มภายหลังจะเห็นsnapshotที่commitพร้อมการแก้นั้น หากไม่มีcorrectionยังใช้empty envelopeและlive rowตามเดิม วิธีนี้เพิ่มdependencyของการอ่านหนึ่งจุด ไม่เพิ่มqueryซ้ำหรือย้ายread modelทั้งชุด

Reproควบคุมลำดับการเสร็จของbank readและRPCในAPI fixtureด้วยevent-loop barrier ได้HTTP200/amount4,200/partialก่อนแก้ แทนHTTP200/amount4,000/paid จึงเป็นraceที่API boundary ไม่ใช่การทดสอบconcurrent transactionในฐานProduction

### เงินสาขาของบิลลูกไม่ถูกตรวจรูปแบบก่อนนำไปคำนวณ

`get_purchase_report_transfer_evidence` → `parsePurchaseTransferEvidence` → Report Route `previousPaid/outstanding/remaining` ตรวจ child net/slips/allocated แต่ไม่ตรวจ `branch_paid_amount` ทั้งที่ Routeนำไปหักยอดค้างหลังรอบสี่ ข้อความ `broken` ถูกnumber helperแปลงเป็น0, ค่าติดลบทำให้ค้างมากขึ้น, ทศนิยมเกินและค่าเกินช่วงถูกแสดงต่อพร้อมHTTP200

แก้ให้ child cash ที่มีค่าต้องเป็นจำนวนไม่ติดลบ อยู่ในช่วงnumeric(12,2)และไม่เกินสองตำแหน่ง เช่นเดียวกับรายการแม่ ค่าผิดทำให้การอ่านหลักฐานถูกปฏิเสธผ่านเส้นทางerrorของรายงานเดิม ไม่แสดงยอดศูนย์หรือหลักฐานปัจจุบันแทน ค่าที่หาย/nullยังเข้ากติกาเดิม และกรณีcash200/slips4,000/due4,400ยังให้previousPaid4,200/outstanding200/remaining0เมื่อจัดสรร200

## Ledger

| สมมติฐาน / การทดลอง | หลักฐาน / ข้อสรุป |
| --- | --- |
| Review RPCอาจข้ามสาขาของSystem Manager | ไล่ `private.rubber_actor_manager` และ `private.can_access_location` พบSuper Admin/System Managerมีglobal location accessตามสัญญาเดิม จึงไม่เพิ่มข้อจำกัดสาขา ไม่มีหลักฐานว่าพฤติกรรมนี้เป็นบั๊ก |
| Durable replayอาจต้องใช้product headerเดียวกับบิล | ไล่เจ้าของอนุมัติเดิมพบ `private.set_purchase_approval_context` เลือกสินค้าจากคำขอโดยตั้งใจ ไม่เปลี่ยนกติกานี้ ส่วนsubmissionยังตรวจimmutable productตามเดิม |
| Workerอาจอาศัยauth.uidผิดระหว่างreplay | ไล่workerพบตรวจpending request/target fingerprintก่อนinvoke approval; requestที่เสร็จแล้วถูกdiscardตามเจ้าของคิว ไม่เพิ่มเส้นทางหรือแก้จากสมมติฐานที่ยังทำซ้ำไม่ได้ |
| Reportผิดเพราะnumber helper, snapshot fallback, parent parser หรือchild parser | API22กรณี: invalid parent cashถูกปฏิเสธ แต่child cash `broken`, -1,0.001และ10,000,000,000กลับ200ทั้งสี่กรณี; อีก18ผ่าน รวมsnapshotอ่านไม่ได้/สลิปผิดและchildcashปกติ จึงระบุช่องว่างที่child parser โดยไม่แก้number helperทั้งRoute |
| ต้นเหตุเกิดในDBหรือข้อมูลจริงหรือไม่ | Reproเป็นRPC boundary fixtureที่ผิดรูปแบบ ไม่พบหลักฐานว่าฐานใช้งานจริงเก็บค่าดังกล่าว ปัญหาคือAPIยอมรับหลักฐานการเงินผิดสัญญาและเผยแพร่รายงานสำเร็จ ไม่อ้างว่าเป็นการแก้ยอดเสียในฐานจริง |
| Approvalระหว่างbank/evidence readsอาจเผยแพร่ยอดปัจจุบัน | หลังแก้child parser API23กรณีผ่าน22แต่raceล้ม1 ได้4,200/partialแทน4,000/paid; controlsมีทั้งsnapshotเดิมและuncorrected transferที่empty envelope จึงไม่แก้โดยบังคับว่าต้องมีsnapshotเสมอ |
| หลังจัดลำดับอ่านหลักฐาน | API23กรณีผ่านทั้งหมด รวมraceที่failก่อนแก้; ชุดisolatedก่อนเพิ่มraceผ่าน2,283 และรอบสุดท้ายหลังแก้ผ่าน2,284/2existing skips |

## Dead Code

ตรวจcall graphของ approval/queue/replay และread-model wrappers ไม่พบunusedเพิ่มเติม ไม่ลบfunctionsที่ยังเป็นเจ้าของเส้นทางเดิม Strict TypeScript unused imports/locals/parametersผ่าน ไม่เพิ่มabstractionใหม่เพื่อแก้เงื่อนไขเดียว

## ผลตรวจรับ

- SQLฟีเจอร์167 assertionsผ่านในschema-only databaseแยกและsynthetic fixtures ไม่มีSQL/schema/workerเปลี่ยนในรอบนี้
- Report/approval APIเฉพาะไฟล์23กรณีผ่าน รวมraceที่ล้มก่อนแก้ และinvalid child cashทั้งสี่ค่า
- Isolated/APIรอบสุดท้าย2,284 passed / 2existing skips; strict unused/types, lint, source-sizeและimport-directionผ่าน
- Production build, offline assets, service-workerและbundle budgetผ่าน First-load313.3KiB/320KiB
- SQLregression360/UI7/concurrencyของรอบสี่เป็นหลักฐานเดิม ไม่อ้างว่าได้รันใหม่ในรอบนี้ เพราะไม่มีการเปลี่ยนSQL/worker/UI ส่วนAPI raceทำซ้ำด้วยcontrolled boundary fixture ไม่ใช่การวัดProduction concurrency

ใช้ `node scripts/verify-locked-purchase-corrections.mjs`, `npm run test:isolated`, Playwrightไฟล์`tests/locked-purchase-report-route.spec.ts`, `tsc --noEmit --noUnusedLocals --noUnusedParameters`, lint/buildและscriptsตรวจSW/bundle ไม่มีการติดตั้งLocalหลัก/Cloudหรือdeploy

Verdict: ship ในขอบเขตที่ตรวจ แก้raceของหลักฐานรายงานและช่องว่างvalidationพร้อมregressionแล้ว การreleaseบนฐานเป้าหมายยังไม่ได้ทำ
