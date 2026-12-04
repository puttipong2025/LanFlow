# Business Logic / Route scrutiny รอบ 2 — 2026-12-03

เป้าหมาย: ตรวจค่าตั้ง แคช บัญชี และการนำทางเปิดต้นทางของงานแสดงสินค้า โดยคงสิทธิ์/สูตร/คิวเดิม ไม่สร้างระบบนำทางหรือ guard ใหม่

## Dead code

สแกน identifiers ทั้ง 555 source files โดยตรวจ runtime exports 430 รายการใน 125 โมดูลที่เกี่ยวข้อง ไม่พบ single-identifier candidate ตรวจผู้เรียกจริงของ visibility/cache/command helpers และ strict unused TypeScript เพิ่มแล้ว ไม่พบฟังก์ชัน ตัวแปร หรือ import ที่พิสูจน์ว่าลบได้ การสแกนชื่อเป็นตัวคัดกรอง ไม่ใช่ข้อยืนยันครอบคลุม dead code ทุกชนิดใน repository

## [P2] การเปิดต้นทางเปลี่ยนหน้าเอกสารก่อนผ่าน leave guard และมี guard ซ้ำในโบนัส

ไฟล์: `src/components/LanFlowApp.tsx:606`, `src/components/LanFlowApp.tsx:623`, `src/components/LanFlowApp.tsx:632`, `src/components/LanFlowApp.tsx:753`

ก่อนแก้: `openRubberBillSource`/`openRubberExportSource`/`openMoneyTransferSource` เรียก `changeSelectedLocation` ซึ่งครอบเฉพาะการเปลี่ยนสาขาด้วย `withBonusLeaveGuard` แล้วคืน true ทันที จากนั้น source opener เปลี่ยน pending document/active tab นอก guard ทั้งที่ผู้ใช้ยังไม่ตัดสินใจ

ทางโบนัสครอบ `openRubberExportSource` ด้วย guard อีกชั้น: เมื่อยืนยันครั้งแรกแล้ว source opener ส่ง guard ครั้งที่สอง การเปลี่ยนสาขายังค้างรอยืนยัน แต่หน้าเอกสารเปลี่ยนแล้ว ทำให้สาขากับเอกสารไม่สอดคล้องกัน และเสี่ยงออกจากแบบประเมินก่อนผ่านเงื่อนไขที่กำหนด

หลักฐาน: ทดสอบ callback ที่ดึงจาก AST ของ `BusinessLanFlowApp` และ JSX caller จริง โดยใช้ cancelable event ของ production navigation helper และแทนเฉพาะ React setters พบ source regression ล้มเหลว 2 กรณี; ทดสอบ caller โบนัสพบหลัง confirm ครั้งเดียวสาขายังคง A แทน B ขณะที่ positive control แบบไม่มี guard และการห้ามข้ามสาขาออฟไลน์ผ่าน

Node Inspector หยุดก่อน pending-export setter ยืนยันว่ามี event ที่ถูก preventDefault แล้ว แต่ setter/active tab ยังทำงาน รายละเอียดและผลที่หักล้างสมมติฐานอยู่ใน `output/purchase-ui-scrutiny-round2-20261203/ledger.md` และ `source-inspector.log`

แก้ขั้นต่ำ: ให้ `changeSelectedLocation` รับ callback ที่ทำต่อเมื่อยืนยัน แล้ววางการเปลี่ยน pending document, source context และ active tab ไว้ภายใน callback เดียวกับการเปลี่ยนสาขา ลบ boolean return ที่ไม่จำเป็นหลังย้าย flow และลบ guard ซ้ำของ caller โบนัสให้ source opener ใช้ guard เดิมเพียงครั้งเดียว ไม่เปลี่ยนสิทธิ์/ข้อจำกัดออนไลน์

## หลักฐานตรวจรับ

- `source-before.log`: 2 failing reproductions ก่อนแก้
- `source-disproof.log`: actual bonus caller ล้มเหลว แต่ unguarded/offline controls ผ่าน
- `focused-after.log`: settings/cache/source/Route 17 tests ผ่านหลังแก้
- `focused-final.log`: 33 tests ผ่าน รวม regression เพิ่มของ GET settings: missing row → 404, malformed/upstream failure → 503 พร้อมข้อความสาธารณะ ไม่มี RPC บันทึกจาก GET
- `browser.log`: browser จริงผ่านทั้งต้นทางยาง/มันจากรับ–จ่ายและโบนัส preview ข้ามสาขา; Cancel รักษาหน้า/สาขา/ร่าง, Confirm ครั้งเดียวเปิดเอกสารในสาขาปลายทาง แม้เมนูซ่อน
- `verify.log`: full verify ตาม log รอบนี้ รวม isolated 1,820 ผ่าน/2 existing skips; GET regression ที่เพิ่มหลังเริ่ม full suite ผ่านใน focused-final แยกต่างหาก
- `reference-scan.json`, `strict-unused.log`: ผลสแกนและ unused checks; debugger probes ถูกลบแล้ว

ใช้ browser server/source copy และ disposable purchase-product stack แยกจาก application Local ไม่เปลี่ยน migration หรือข้อมูล application Local/Cloud และไม่มี commit/push/deployment ในรอบนี้

Verdict: ship สำหรับขอบเขตที่ตรวจ — การเปลี่ยนสาขา/หน้า/เอกสารเกิดพร้อมกันหลัง leave guard อนุมัติเพียงครั้งเดียว
