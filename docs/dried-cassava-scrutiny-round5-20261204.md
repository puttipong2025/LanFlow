# Business Logic / Route scrutiny รอบ 5 — คำตอบหลังบันทึกกับขอบเขตหน้าปัจจุบัน

ตรวจ 2026-12-04 ต่อจาก [รอบ 4](dried-cassava-scrutiny-round4-20261204.md) เป้าหมายคือให้การสร้าง/แก้ไขส่งออกคงสัญญา payload, product, branch และ acknowledgment โดยไม่ให้การโหลดข้อมูลหลังบันทึกรบกวนหน้าที่เปลี่ยนไปแล้ว

## Dead Code

ไม่พบเพิ่มเติมจาก strict TypeScript `--noUnusedLocals --noUnusedParameters` และ AST reference scan 65 business modules/248 exported runtime declarations ไม่พบชื่อที่ใช้เพียง declaration ไม่ลบ Next Route handlers หรือ RPC ที่ถูกเรียกผ่าน framework/ฐานข้อมูล การตรวจนี้ไม่ใช่ proof ว่าโค้ดทั้ง repository ทุกเส้นทางถูกใช้

## บั๊กที่แก้ไข

**จุดพัง:** `src/hooks/useRubberExports.ts:62` และ `:282` — หลัง create/verify/revert ได้รับคำตอบสำเร็จ callback เก่าเรียก `reloadWithBadges()` แล้ว `reload()` ของสาขา/view/search/subfilter เดิม `reload()` เรียก abort บน `listController.current` ที่ถูกแทนเป็น request ของหน้าปัจจุบันแล้ว ก่อนตรวจ scope ตอนอ่าน response จึงยกเลิก request ปัจจุบันและเริ่ม GET ของขอบเขตเก่า ส่วน helper ยังเคลียร์ตัวเลือกบิลของหน้าปัจจุบันได้

**ผลกระทบ:** รายการปัจจุบันโหลดไม่จบหรือถูกล้างตัวเลือกเมื่อคำตอบของคำสั่งก่อนเปลี่ยนหน้ามาถึง ตัวกัน response เก่าเดิมป้องกันการเขียนข้อมูลผิดสาขา แต่ป้องกัน side effects ก่อนเริ่ม request ไม่ได้ การยืนยันว่าบันทึกสำเร็จจาก server ยังต้องคงอยู่

**พิสูจน์:** regression คุม write acknowledgment ด้วย Promise gate ใช้ hook/ref เดิมแล้ว rerender สาขา/view ก่อนปล่อยคำตอบ เดิม 18 fail/18 pass (หลังแก้ matcher ของ VM Promise ใน harness) Inspector หยุดก่อน abort 3 ครั้ง แสดง capturedScope ไม่ตรง currentScope แต่ current controller จาก false กลายเป็น aborted=true และเริ่ม GET branch-a/active ตาม closure เก่า

**หักล้าง:** same-scope 9 กรณีและ rejected-write 9 กรณีผ่านก่อนแก้ คง write response/gate/transport แล้วเปลี่ยนเฉพาะ scope ผลผิดเกิดหลัง server ตอบสำเร็จและก่อนรับ GET response จึงไม่ใช่ write failure หรือ response hydration Product provider remount เฉพาะเปลี่ยน tab ไม่แก้การเปลี่ยน branch/view ใน instance เดิม

**แก้ขั้นต่ำ:** ใช้ `scopeKeyRef` เดิมตรวจตั้งแต่ต้น `reload()` ก่อน abort/loading/error และครอบ clear cache/available bills ใน `reloadWithBadges()` ด้วยขอบเขตปัจจุบัน โดยยัง invalidate badge รวมหลัง write สำเร็จแม้ย้ายสาขา ใช้สอง guard ไม่มี mutation framework, endpoint, query หรือ migration เพิ่ม ไม่เปลี่ยน payload/ยอดเงิน/สิทธิ์/transaction และไม่เปลี่ยนผล acknowledgment ของคำสั่ง

## สิ่งที่ตรวจเพิ่ม

- ไล่ `RubberExportsModule` → hook create/preview/items/update/verify/revert/sale/remove → Route validation/auth → RPC/product scope guards ประกอบ
- ชุดใหม่ขยายเป็น 69 กรณี: 3 สินค้า × create/verify/revert × เปลี่ยน branch/view/search/subfilter, same-scope, denied write และ read failure หลัง write; retained reload callbacks อีก 6 กรณี ตรวจ controller, จำนวน GET และการไม่ล้างตัวเลือกปัจจุบัน
- Focused 81 ผ่าน (69 ใหม่ + 12 save controls); Inspector หลังแก้ scope ต่างกันไม่ถึง abort/no GET ส่วน same-scope ยัง refresh ได้
- สิ่งที่ไม่แก้: cache ข้ามสินค้าที่ถูกหักล้างด้วย keyed product provider ในรอบก่อน และการปรับ payload/SQL แบบคาดเดา

## หลักฐานตรวจรับ

- Source สุดท้ายผ่าน `npm run verify` exit 0: lint/typecheck/source-size/import/auth-outage/isolated 2,100 ผ่านและ 2 existing skips/production build/PWA/SW/bundle budget
- Browser integration เดิม 6 ผ่าน (56.4 วินาที) ยืนยัน navigation/สามสินค้า/ออฟไลน์/รายการส่งออกกับ disposable database; ชุดนี้เป็น regression integration ไม่ใช่ตัวพิสูจน์ race ใหม่ ซึ่งใช้ gated production-hook tests และ debugger ตามด้านบน
- Route/auth 115 ผ่าน (8.1 วินาที); strict unused สุดท้าย exit 0 และ diff check ผ่าน
- Hash hook ใน production build ตรง workspace; bundle `/` 125.3 kB, first load 311.7/320 kB ไม่เปลี่ยนจากรอบก่อน
- ตรวจ owned export/transfer fixtures หลัง browser เหลือ 0/0

ตรวจ guard เพิ่มก่อนส่งมอบพบว่าการ early return helper ทั้งชุดจะข้ามการรีเฟรช badge รวมด้วย จึงเพิ่ม assertion และ debugger ยืนยัน invalidations=0 ใน scope ที่เปลี่ยน แล้วแก้ guard ให้ครอบเฉพาะ cache/ตัวเลือก ผลสุดท้าย scope เปลี่ยน: no GET/no abort/no options clear แต่ badge invalidation=1; same-scope refresh=1 และ denied write=0 ตามเดิม รันชุดตรวจเต็มและ browser ใหม่บน source สุดท้ายแล้ว

หลักฐานแต่ละ run อยู่ใน `output/dried-cassava-scrutiny-round5/ledger.md` รวม initial harness/lint failures และ guard refinement ไม่มี debugger/probe ค้างใน production source

ไม่สร้าง migration หรือเปลี่ยนข้อมูลธุรกิจ Local จริง/Cloud

**Verdict: ship ในขอบเขต Local ที่ตรวจแล้ว** — คำตอบบันทึกเก่าไม่รบกวนข้อมูลหน้าปัจจุบัน และยังรีเฟรช badge รวมตามสัญญาเดิม
