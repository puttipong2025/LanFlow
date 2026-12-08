# Master data — Business Logic/Route scrutiny round 3, 2026-12-08

เป้าหมาย: การลบและย้ายรายชื่อต้องแสดงผลตามคำสั่งจริง และผลจากหน้าเดิมต้องไม่รบกวนผู้ใช้/สาขา/สิทธิ์หรือหน้าปัจจุบัน

## แนวทางที่เล็กที่สุด

ใช้ SweetAlert และ guarded delete RPC เดิม แยกขั้นตอนยืนยันลบที่ซ้ำกันสองหน้าเป็น useMasterDelete เพียงจุดเดียว เพิ่ม ownership ของ DOM popup และ cleanup ตอน unmount ไม่เพิ่มระบบคำสั่งหรือตารางใหม่ การปิด UI ไม่ได้ยกเลิก transaction ที่ส่งไปแล้ว

## Findings ที่แก้แล้ว

1. **กล่องยืนยันลบค้างหลังเปลี่ยนเจ้าของหน้า** — CustomersModule/TransportModule เดิมเรียก singleton appSwal.fire โดยไม่มี cleanup ทั้งที่ LanFlowApp ถอดโมดูลเมื่อเปลี่ยน tab หรือ key ของ profile/สาขา/capability ทำให้กล่องของหน้าเดิมยังรับการยืนยันได้ เพิ่ม hook ที่จด popup ตัวเองตั้งแต่ willOpen และปิดเฉพาะ popup นั้นเมื่อ unmount (src/hooks/useMasterDelete.ts:9, src/components/LanFlowApp.tsx:719)
2. **ข้อผิดพลาดจากการลบเก่าแสดงในกล่องของรายชื่อใหม่** — catch เดิมใช้ appSwal.showValidationMessage โดยไม่ตรวจ alive หรือ popup ต้นทาง Browser เปิดคำสั่ง Oldest แบบตอบกลับช้า เปลี่ยนเจ้าของแล้วเปิด Newest: ข้อความ23503ของOldestปรากฏในNewestทั้งสองโมดูล เพิ่มการตรวจ alive+DOM identity ก่อนส่งคำสั่ง/เขียน error และก่อนคืนผลสำเร็จให้ SweetAlert; late result คืน false เพื่อไม่ปิด popup ของคำสั่งใหม่ (src/hooks/useMasterDelete.ts:16,27)

## Dead code

Strict TypeScript noUnusedLocals/noUnusedParameters และตรวจผู้เรียกของ helper ใน call graph ไม่พบ unused function/variable/import เพิ่มเติม ไม่ลบ exported helper ที่มีผู้เรียก ส่วนโค้ดยืนยันลบเดิมเป็น duplicated live code จึงย้ายมารวม ไม่รายงานว่าเป็น dead code

## Trace และขอบเขต

- Delete: ปุ่ม/สิทธิ์รายแถว → confirmDelete → useMasterDelete → useCustomers/useTransportStaffs → delete_master_data → masterError/masterResult(expectedID) → query invalidation → confirmation/toast
- Move: MasterMoveDialog → useMasterSubmission (busy/snapshot/retry) → useMoveMasterData → move_master_data → masterError/masterResult → invalidate ทั้งสองประเภท → toast/onClose เฉพาะ component ที่ยังอยู่ Native dialog ถูกถอดพร้อม component
- Permission Route: requireSystemManager → boundedUTF8 body1KiB/UUID/boolean → set_master_data_access → strict acknowledgement → safe no-store response/catch ตรวจซ้ำด้วย tests ที่อยู่ใน verify ไม่มีการแก้ Route เพิ่มรอบนี้
- DB authorization, revision/receipt, hard-delete customer/soft-delete transport และข้อมูลที่ตัดทิ้งเมื่อย้ายคง contract ที่ตรวจรอบก่อน ไม่เพิ่ม migration หรือรัน reset/SQL/concurrency ซ้ำเพราะเปลี่ยนเฉพาะ UI lifecycle

## Repro / debugger / differential

| Run | ผลและข้อสรุป |
| --- | --- |
| E1 popup-before | owner-change assertions ล้มทั้ง customer/transport; popup ยังอยู่หลัง readonly remount |
| E2 invalid late probes | role locator ถูก aria-hidden / force click ชน overlay จึงยังเปิด Oldest; ไม่ใช้ผลนี้สรุป stale-error |
| E3 late-event-before | dispatch click จำลองหน้าใหม่เปิด Newest หลัง profile update; error23503จากOldestเขียนทับNew popupทั้งสองประเภท |
| E4 Inspector before | breakpoint พบ alive=false/currentPopup=new แต่ callback เก่ายัง showValidationMessage ไป new |
| E5 popup-after | regression4เคสที่ล้มก่อนแก้ผ่านทั้งหมด |
| E6 Inspector after | cleanupปิดold; late callbackที่alive=false/popupOwner=old/currentPopup=newคืนfalseและไม่เขียนerror |
| E7 foreign-popup control | เปลี่ยนcurrentเป็นnewก่อนcleanup: cleanupไม่ปิดnew และ callbackเก่าไม่เขียนerror |
| E8 implementation check | ระหว่างแยกhook compilerพบ form callbacksเดิมยังต้องใช้alive; คืน lifetime imports/refก่อนรันทดสอบชุดสุดท้าย ไม่ใช่บั๊กเดิมของระบบ |

สมมติฐานที่หักล้าง: การลบผิดพลาดทุกกรณี (refusal/retry controls ผ่าน), เฉพาะtransportมีปัญหา (ทั้งสองประเภทล้มเหมือนกัน), DBไม่มีauthorization guard (อาการเกิดจาก UIหลังได้รับerrorที่ถูกต้อง ไม่แก้DBเพื่อกลบอาการ) Detailed ledger/diagnostics อยู่ใน ignored output/master-data/scrutiny-round3/

## Verification

- Browser/HTTP27ผ่าน รวม6 regressionใหม่: owner remount/late error/late success ทั้ง customer และ transport; ใช้ actual modules/hooks กับ disposable UI harness และ mocked network
- npm run verify exit0: isolated2,255passed/2existing skips, lint/types/source-size/import-direction/auth-outage/production build/SW/bundle ผ่าน
- Strict unused compiler exit0 ไม่มีdiagnostics; git diff --check ผ่าน; ไม่มีdebug probeในproduct source
- ไม่มีการเปลี่ยนmigration/schema หรือเขียน Localหลัก/Cloud และไม่commit/push/deploy

Verdict: ship (isolated verification) — กล่องลบมีเจ้าของและ late callback ไม่รบกวนกล่องใหม่ regression/build ผ่าน
