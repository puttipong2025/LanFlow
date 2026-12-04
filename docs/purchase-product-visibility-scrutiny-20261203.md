# Business Logic / Route scrutiny — UI สินค้ารายสาขา

วันที่: 2026-12-03 · ขอบเขต: งานเปิด–ซ่อนสินค้า, bootstrap/cache, counts/approval, shared command/sync และ Route/auth ที่เชื่อมกัน

เป้าหมาย: หา dead code และ failure paths โดยคงสิทธิ์ กฎธุรกิจ และคิวเดิม ใช้ helper ที่มีอยู่แทนการสร้างระบบใหม่

## Dead code

Strict TypeScript (`--noUnusedLocals --noUnusedParameters`) และ lint ผ่าน สแกน identifiers ทั้ง 555 source files โดยตรวจ 125 โมดูลที่เกี่ยวข้อง/430 runtime exports ไม่พบ single-identifier candidate แล้วตรวจผู้เรียกของ visibility/cache/auth/command helpers ต่อ ไม่พบ declaration/import ที่พิสูจน์ว่าลบได้ จึงไม่มีการลบโค้ด

การสแกนชื่อเป็นตัวคัดกรอง ไม่ใช่คำยืนยันว่าไม่มี dead code ทุกชนิดใน repository; exports ของ framework และ SQL trigger/RPC ต้องตรวจตาม entry point แยกกัน

## บั๊กที่แก้ไข

### [P2] Route ค่าตั้งอ่าน JSON ทั้ง body และยอมรับ byte UTF-8 เสีย

ไฟล์: `src/app/api/lanflow/admin/locations/[locationId]/purchase-ui/route.ts`

ก่อนแก้ `Request.json()` อ่าน body ที่มี Content-Length 4,140 bytes หรือ chunked body จนหมดแล้วตอบ 200 โดยไม่มีเพดานเฉพาะ Route ส่วน byte `0xff` ในค่าของ property ที่ถูกเขียนทับภายหลังถูกแทนด้วย replacement character ก่อน JSON parse จึงตอบ 200 เช่นกัน

เส้นทาง: ตรวจ manager → resolve สาขา → `request.json()` → parse boolean/revision → RPC เมื่อทดสอบสามกรณีนี้ล้มเหลว พร้อม control สำหรับ input ปกติและขอบเขต 4 KiB ที่ผ่าน Node Inspector หยุดหลัง parse ยืนยัน `bodyUsed=true`, Content-Length 4,140 และเหลือเฉพาะสาม key ที่ถูกต้อง จึงหักล้างว่ามี guard เดิมตัด request ก่อน parse/RPC

แก้โดยใช้ `readBoundedUtf8Body` เดิมและเพดาน 4 KiB ตาม Route ตั้งค่า history-retention:

- Content-Length/ข้อมูล streaming เกินเพดานตอบ 413 ก่อน RPC
- UTF-8 ผิดรูปแบบตอบ 400 ก่อน JSON parse
- JSON ผิดรูปแบบ/field ผิดยังตอบ 400; request ถูกต้องที่ 4 KiB ยังบันทึกได้
- สิทธิ์/atomic revision/error sanitization/ผล receipt เดิมคงอยู่ ไม่เพิ่ม migration หรือเปลี่ยนข้อมูลธุรกิจ

## หลักฐานและผลตรวจ

`output/purchase-ui-scrutiny-20261203/` เก็บ `reference-scan.json`, `ledger.md`, before/Inspector/after logs และผล verify ไม่เก็บ raw production rows หรือ credentials

- `body-before.log`: 3 regressions ล้มเหลว / 4 controls ผ่าน
- `body-inspector.log`: breakpoint หลัง `Request.json()` ยืนยัน fail path
- `focused-after.log`: 193 tests ผ่าน ครอบคลุม Route/settings/cache และ shared feed/queue/sync recovery
- `verify.log`: lint/types/source/import/Auth-outage/isolated/build/SW/bundle ผ่าน; isolated 1,816 ผ่าน / 2 existing skips
- Debugger probes ถูกลบจาก source/tests หลังตรวจแล้ว

ไม่มีการเขียน application Local/Cloud database, migration ใหม่, commit, push หรือ deployment จากรอบ scrutiny นี้

Verdict: ship สำหรับขอบเขตที่ตรวจ — ตัด body ที่เกินเพดานหรือ UTF-8 เสียก่อนถึง RPC และ regression เดิมคงผ่าน
