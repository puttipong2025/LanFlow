# Business Logic / Route scrutiny รอบ 4 — รายละเอียดส่งออกสามสินค้า

ตรวจ lifecycle หลังบันทึกต่อใน [รอบ 5](dried-cassava-scrutiny-round5-20261204.md)

ตรวจ 2026-12-04 ต่อจาก [รอบ 3](dried-cassava-scrutiny-round3-20261204.md) ไล่ hook → detail/edit/verify/sale/items/weight routes → product/location guards/RPC → mapper → UI audit indicator ใช้ scrutinize และ debug-mantra

## Dead Code

ไม่พบเพิ่ม: strict TypeScript `--noUnusedLocals --noUnusedParameters` ผ่าน และ AST reference scan ใน 65 business modules/248 exported runtime declarations ไม่พบชื่อที่ปรากฏเพียง declaration ไม่ลบ framework entry points หรือ SQL RPC เพราะไม่มี static TypeScript caller การตรวจนี้ไม่อ้างว่าพิสูจน์ reachability ของทั้ง repository

## บั๊กที่แก้ไข

`GET /api/lanflow/*-exports/[exportId]` ยอมรับ UUID ตัวพิมพ์ใหญ่/ผสม และ PostgreSQL อ่านรายการได้ แต่ `(workTransferIds ?? []).includes(exportId)` ใช้ข้อความจาก URL เทียบกับ UUID lowercase ที่ RPC คืนมา ทำให้ `hasWorkTransfer=false` ทั้งที่รายการเดียวกันมีรายการโอนค่าทำงานจริง ส่งผลให้ audit section ใน `RubberExportDetailModal.tsx:309` ไม่แสดงสถานะรายการโอน

**พิสูจน์ก่อนแก้:** public route regression 6 fail/15 pass โดย uppercase/mixed UUID ล้มเหลวครบสามสินค้า ขณะที่ lowercase ผ่าน Node Inspector หยุดที่ response construction 4 ครั้ง พบ row.id/transfer ID ตรงกันแต่ raw URL membership=false การต่อ breakpoint ครั้งแรกไม่หยุดเพราะ VM script URL เป็น file://; เปลี่ยนไป attach scriptId แล้วตรวจถึงจุดจริง Read-only PostgreSQL ยืนยัน uppercase UUID cast คืน lowercase และ equality=true

**หักล้างสมมติฐาน:** คง row/RPC/auth เดิม เปลี่ยนเฉพาะ URL case; empty/foreign transfer controls ยังคง false และ inaccessible row/unauthenticated/invalid ID/upstream error คง semantics เดิม ชุด disproof 12 ผ่านก่อนแก้ ยืนยันว่าปัญหาเกิดใน route ก่อน UI ไม่ได้เกิดจาก cache หรือ product filtering

**แก้ขั้นต่ำ:** ใช้ `.includes(row.id)` กับ UUID ของรายการที่โหลดแล้ว ไม่เพิ่ม query/helper/migration หรือขยายสิทธิ์ ไม่มีการเปลี่ยนยอดเงินหรือ mutation

## ตรวจรอยต่อและทางเลือกที่เล็กกว่า

- ไม่เพิ่ม normalizer ทั่วระบบเมื่อ canonical identity มีอยู่แล้วใน row
- ไล่ `useRubberExports` options cache กับผู้เรียกจริงที่ `LanFlowApp.tsx`: `PurchaseProductProvider key={activeTab}` remount เมื่อเปลี่ยนสินค้า จึงหักล้างข้อสงสัยเรื่อง cache ข้ามสินค้าใน navigation นี้ ไม่แก้โดยคาดเดา
- อ่าน create/preview/items/update/verify/revert/sale/weight/delete ผ่าน RPC และ product scope guards เดิม ไม่เปลี่ยน transaction/authorization ขณะซ่อม indicator

## หลักฐานตรวจรับ

- Focused 111 ผ่าน รวม regression ใหม่ 21 กรณี, รอบ 3 และ weight/save boundaries
- Strict unused ผ่าน; lint ของ browser/regression ใหม่ผ่าน
- `npm run verify` ผ่าน exit 0: lint/typecheck/source-size/import/auth-outage/isolated 2,031 ผ่านและ 2 existing skips/production build/PWA/SW/bundle budget
- Browser จริง 6 ผ่าน (1.2 นาที) รวม authenticated HTTP 18 detail requests จาก UUID lower/upper/mixed ของ 6 verified exports ครบสามสินค้า และ 6 wrong-product 404 controls; 3 เที่ยวมีรายการโอนจริงและ 3 เที่ยวไม่มี ไม่ทดสอบด้วยการ mock RPC ในรอบนี้ ตรวจหลังจบ owned export/transfer fixtures เหลือ 0/0
- Route/auth 115 ผ่าน (16.2 วินาที) และ hash ของ source ใน production build ตรงกับ workspace
- Bundle `/` 125.3 kB, first load 311.7/320 kB ไม่เปลี่ยนจากรอบก่อน
- Debug artifacts อยู่ใน `output/dried-cassava-scrutiny-round4/` พร้อม ledger, before/after inspector และ PostgreSQL disproof ไม่มี runtime instrumentation ค้างใน source

ไม่สร้าง migration และไม่แก้ข้อมูลธุรกิจ Local จริงหรือ Cloud ใช้ fixture เฉพาะ disposable stack `supabase_db_lanflow-purchase-product-test`

**Verdict: ship ในขอบเขต Local ที่ตรวจแล้ว** — รายละเอียดส่งออกใช้ canonical identity เดียวกับฐานข้อมูล และผ่าน control ที่มี/ไม่มีรายการโอนจริงครบสามสินค้า
