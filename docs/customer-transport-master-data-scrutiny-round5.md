# Master data — Business Logic/Route scrutiny round 5, 2026-12-08

เป้าหมาย: ตรวจการเปลี่ยนสิทธิ์ระหว่างทำงาน validation และ Route ในขอบเขตลูกค้า/ขนส่งและพนักงานเดิม โดยไม่ปรับโค้ดเมื่อไม่พบความผิดพลาดที่พิสูจน์ได้

## แนวทางที่เล็กที่สุด

คง implementation เดิม ใช้ชุด regression ที่ตรวจพฤติกรรมจริงและไล่ call graph เพิ่ม ไม่เพิ่ม abstraction/validation rule/retry policy หรือเปลี่ยน schema จากข้อสงสัยที่ยังไม่มีหลักฐาน

## Dead code

Strict TypeScript noUnusedLocals/noUnusedParameters exit0 ไม่มี diagnostics และตรวจผู้เรียกของ helper/handlers ในขอบเขตแล้วไม่พบ unused เพิ่ม จึงไม่มีรายการลบ ไม่ถือ exported API ที่ยังมีผู้เรียกเป็น dead code

## Trace ที่ตรวจ

- สิทธิ์: canManageMasterRow (src/lib/master-data.ts:23) → ปุ่ม/handlers ทั้งสองโมดูล → private.can_manage_master_data (supabase/migrations/20261208010000_customer_transport_master_commands.sql:5) ตรวจ active actor/manager/delegation/สาขา Legacy null branch เป็น manager เท่านั้น อ่าน SQL contract รอบนี้ ไม่ apply หรือรัน DB mutation
- ลดบทบาท: role Route ล้าง can_manage_master_data เมื่อเป็น user (src/app/api/lanflow/admin/users/[id]/role/route.ts:29) และ AdminModule อัปเดต capability ใน local state ให้ตรงกัน (src/components/AdminModule.tsx:208) ส่วน module key เปลี่ยนเมื่อ capability เปลี่ยน (src/components/LanFlowApp.tsx:719) ไม่มีหลักฐาน bypass ใหม่
- Submit: CustomerModal:92 / TransportModal:84 → useMasterSubmission:4 → save hooks → expected revision/request receipt/ack ID; controls เดิมครอบคลุม busy/retry และผิดรายชื่อ ไม่เพิ่มรูปแบบเบอร์โทร/เลขบัตรที่ยังไม่มี product decision ใหม่
- Delete: useMasterDelete ผูก popup กับเจ้าของ → hooks ตรวจ ack ID → masterError; late success/error ไม่แตะ popup ใหม่ และการปฏิเสธคง UI พร้อมเหตุผล ตรวจผ่าน actual browser tests
- Move: MasterMoveDialog → useMasterSubmission → useMoveMasterData → masterResult/error mapping → invalidate ทั้งสองรายการ ตรวจ required destination class/การปฏิเสธจาก business references และ native dialog/lifetime guards
- Read: query error/cache → MasterReadError/refetch แยกจาก empty-state; browser ตรวจ initial/cached failure และ recovery ทั้งสองประเภท
- Permission Route: requireSystemManager → bounded UTF8 1KiB/UUID/boolean → set_master_data_access → strict boolean acknowledgement → opaque JSON/no-store response (src/app/api/lanflow/admin/users/[id]/master-data-access/route.ts:10) ชุด tests ตรวจ authorization-before-body, oversized/invalid input, thrown/upstream decode errors และ diagnostics redaction

## ผลตรวจ

ไม่พบ bug, edge case ที่ทำให้ Route พัง หรือ performance bottleneck เพิ่มที่พิสูจน์ได้ในขอบเขตนี้ จึงไม่แก้ product source และไม่มี debugging probe ใน source ไม่เริ่มแก้จากข้อสงสัยล้วน

- Focused isolated Business Logic/Route19ผ่าน (master-data.spec.ts/master-data-round2.spec.ts/master-data-scrutiny.spec.ts)
- Browser/HTTP31ผ่านบน actual components/hooks ใน disposable UI harness พร้อม mocked network
- Strict unused, source-size guard และ git diff --check ผ่าน
- ไม่รัน full build/DB reset/SQL/concurrency ซ้ำ: รอบนี้ไม่มีการเปลี่ยน product source; full verify/build ที่ผ่านล่าสุดอยู่ในรายงาน round4 ไม่อ้างว่าเป็นการรันใหม่รอบนี้
- Ledger/logs: ignored output/master-data/scrutiny-round5/ ไม่เขียน Localหลัก/Cloud และไม่ commit/push/deploy

Verdict: ship (isolated regression scope) — ไม่พบปัญหาเพิ่มจาก call graph ที่ตรวจ และ regression19+31ผ่าน
