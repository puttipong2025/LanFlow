# ตรวจ Business Logic และ Route ของการแก้บิลที่ผูกเอกสาร

วันที่ 13 ธันวาคม 2026 ขอบเขตคืองานแก้บิลยาง หัวมัน และมันแห้งจาก Phase 0–4 ตรวจจาก form/Route → queue → approval → cash/transfer/export → report/Dashboard และ terminal receipt กลับเข้าหน้าจอ

## ทางเลือกที่เล็กกว่า

ใช้ workflow คิว สถานะโอน และ read models เดิมต่อไป แก้การรวมเงินที่จ่ายจริงและการแยก business refusal จาก retry ในเจ้าของเดิม เพิ่ม parser เฉพาะขอบเขตหลักฐานของ report ใช้ Map แทนการ find snapshot ซ้ำรายแถว ไม่สร้างบริการหรือ flow อนุมัติใหม่

## บัญชีการทดลอง

| กรณี | ก่อนแก้ | การไล่เส้นทางและผลแก้ |
| --- | --- | --- |
| Report RPC คืน null/{} /[] หรือ slip amount ผิดชนิด | Route อาจตอบ 200 แล้วใช้ transfer ปัจจุบันหรือแปลงยอดที่เสียเป็น 0; control แบบ valid empty envelope ยังต้องอ่านข้อมูลปกติได้ | `reports/[reportId]/route.ts` เคย cast โดยไม่ตรวจ เพิ่ม `parsePurchaseTransferEvidence` ตรวจ envelope/ยอดเงิน/slips/frozen bundle children ก่อนผสมข้อมูล; เปลี่ยนการจับคู่ snapshot เป็น Map |
| ชุดโอนมีเงินสาขา 1,000 บาทและลด due หลัง correction | Summary คง branch_and_transfer และ overpayment=0 แม้จ่ายจริงเกิน 100 | ตาม `restate_purchase_transfer` → `payment_bundle_summary` พบสูตร overpayment/status ใช้เฉพาะสลิป แก้รวม branch_paid_amount โดยคง allocations เดิม |
| UI ของบิลยอดสุทธิ 0 หรือเงินสาขาจ่ายเกิน | แสดง advance_payment หรือ branch_and_transfer แทน overpaid | `getMoneyTransferPaymentSummary` เคยนับ branch cash ขึ้นกับ status เดิม แก้ใช้เงินรวมจริง และคง overpaid ที่ฐานข้อมูลรับรองสำหรับยอดศูนย์; control เงินล่วงหน้าปกติยังผ่าน |
| โอนยังไม่เข้ารายงาน แต่สาขาจ่าย 1,000 บาท/สินค้า แล้ว correction ทำให้ partial | Dashboard จาก -3,000 กลายเป็น 0 | predicate ที่เพิ่มไว้เดิมอาศัยเฉพาะ report evidence แก้ให้ตรวจ durable correction ของ source bill/child ด้วย เพิ่ม index bill_id สำหรับการค้นหา หลักฐานอนุมัติจริงทั้งสามสินค้าเป็น control ป้องกัน test ผ่านเพราะไม่ได้แก้บิล |
| ส่งสลิปวันที่ -infinity | RPC รับแล้วบันทึกได้ | timestamp cast ยอมค่า non-finite ของ PostgreSQL เพิ่ม `isfinite` ก่อน insert; invalid revision/fee/UUID และ finite date เดิมยังตรวจตามเดิม |
| อนุมัติน้ำหนัก 85 เทียบ outbound 90 ผ่าน worker | เป็น retry_wait ไม่สิ้นสุด และไม่มีเลขเที่ยว/น้ำหนักในผลคิว | direct SQL ปฏิเสธถูก แต่ classifier ของ worker ไม่รู้ business error ใหม่ แก้เป็น terminal PURCHASE_CORRECTION_WEIGHT พร้อมข้อความเฉพาะที่รู้จัก คง approval request ใน cache ให้แก้/ยกเลิกได้; lock55P03 ยัง retry ตามเดิม |
| ผู้ส่งถูกถอน System Manager เหลือ delegated approver หลังรับคิว | คิวเป็น retry_wait/RETRY_REQUIRED ทั้งสามสินค้า | สิทธิ์ถูกปฏิเสธใน approval wrapper ถูกต้อง แต่ classifier ตีความเป็น transient แก้เป็น paused/ACTOR_PERMISSION_PAUSED แล้วตรวจหลังคืนสิทธิ์ว่างานผ่านไปถึงกฎน้ำหนักได้ |
| Direct approve Route เจอ lock/สิทธิ์/น้ำหนัก | lock ตอบ 500, สิทธิ์ตอบ 400 และน้ำหนักแสดงเพียงข้อความทั่วไป | map lock→409, manager permission→403, weight→400 พร้อมเลขเที่ยว/สองน้ำหนัก ใช้ helper bounded PostgreSQL-safe text ร่วมกับ queue; ไม่คืนชื่อ internal table หรือ exception ทั่วไป |

ไม่พบ unused import/local/parameter ใน TypeScript จาก strict unused scan ลบ SQL variable `signature` ที่ไม่ใช้ บล็อก insert snapshot parent ซ้ำที่ติด ON CONFLICT ทุกครั้ง และ RPC นิยามแรกที่ถูกนิยามทับทันทีใน migration ถัดไป โดยคง final RPC และ grants เดิม migration ชุดนี้ยังเป็น draft ที่ไม่เคยติดตั้งบนฐานใช้งานจริง

## การทดสอบซ้ำ

- `node scripts/verify-locked-purchase-corrections.mjs --concurrency` ตรวจในฐาน schema-only แยก รวม worker จริงและ statement/lock timeouts
- `npx playwright test --config=playwright.isolated.config.ts` รวม route, transfer status และการ acknowledge คิวโดยคง pending approval cache
- `npx playwright test --config=playwright.ui-smoke.config.ts tests/locked-purchase-ui.spec.ts` ตรวจ UI/CSS จริงสองขนาด จำลอง RPC boundary
- strict TypeScript unused scan, lint, source-size, build, service-worker และ bundle checks

ผลตรวจรอบสุดท้ายบันทึกต่อด้านล่าง ขอบเขตทดสอบยังเป็น synthetic fixtures/API/UI แยกกัน ไม่ได้ติดตั้ง Local หลัก/Cloud หรือ deploy

## ผลรอบสุดท้าย

- SQL ฟีเจอร์ 130 assertions และ SQL เดิม 11 ชุด/360 assertions ผ่าน; export row lock คืน conflict268msรวมDocker และ branch lock ของ report/approval/supplement คืนตาม timeout250ms (รวมDocker387–399ms) ไม่มี deadlock
- Isolated/API 2,273 passed / 2 existing skips รวม regression ใหม่13กรณีจากรอบก่อน; UI390/1280px 2 passed
- Production build ผ่านพร้อม offline manifest177assets; strict unused TypeScript scan, lint/source-size/SW/bundle ผ่าน หน้าแรก313.3KiBต่ำกว่าเพดาน320KiB
- ก่อนแก้มี red tests สำหรับเงินสาขาหาย, bundle overpayment, zero-due UI, malformed evidence, non-finite date, worker retry และ revoked permission; หลังแก้กรณีเดิมพร้อม control paths ผ่าน

Verdict: ship สำหรับชุดโค้ดที่ตรวจแยกแล้ว ไม่พบ blocker ค้างในเส้นทางที่ไล่ตรวจ งานติดตั้งฐานเป้าหมายและ deploy ยังไม่ได้ทำ
