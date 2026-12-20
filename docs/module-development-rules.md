# LanFlow Module Development Rules

เอกสารนี้คือกฎสำหรับสร้างโมดูลใหม่ในโปรเจกต์ LanFlow ให้เข้ากับ architecture ปัจจุบัน หลัง modularization และหลังระบบ Offline-First ของ Rubber Bills / Income-Expense ถูกยกระดับแล้ว

ให้อ่านคู่กับ:

- `docs/system-architecture-technical-summary.md`
- `docs/offline-edit-delete-lockdown-plan.md`
- `docs/rubber-bill-shipment-loop-plan.md`
- `docs/income-expense-offline-first-upgrade-plan.md`

## 1. Non-Negotiables

1. ห้ามใส่ business logic ใหญ่กลับเข้า `src/components/LanFlowApp.tsx`
2. ห้ามให้ browser ใช้ `service_role` หรือ secret key
3. ห้ามให้ client เขียน table สำคัญโดยตรง ถ้า operation ต้อง atomic, replay ได้, หรือเกี่ยวกับ offline sync
4. ห้ามสร้าง `server_bill_no` ฝั่ง client
5. ห้ามใช้เวลาจาก client เป็น source of truth ของ server timestamp
6. ห้ามลบข้อมูลจริงโดยตรงถ้าเป็น record งานธุรกิจ ให้ใช้ soft delete
7. ห้ามลบ queue ที่เป็น `failed` หรือ `conflict` อัตโนมัติ
8. ห้ามแก้ UI ตารางหลักที่ผู้ใช้ยืนยันแล้วโดยไม่แจ้งก่อน
9. ห้ามแก้ generated file เช่น `public/sw.js` ด้วยมือ
10. ทุก module ที่แตะ auth, role, RLS, offline, หรือ money relation ต้องมี test หรือ verification ชัดเจน

## 2. Folder Structure For A New Module

ถ้าสร้าง module ใหม่ชื่อ `cash-count` ให้ใช้โครงนี้เป็นค่าเริ่มต้น:

```text
src/
  components/
    cash-count/
      CashCountModule.tsx
      CashCountModal.tsx
      CashCountTable.tsx
      cash-count-display.ts
  hooks/
    useCashCounts.ts
  lib/
    cash-count/
      build-cash-count-payload.ts
  app/
    api/
      lanflow/
        cash-count/
          route.ts
supabase/
  migrations/
    YYYYMMDDHHMMSS_cash_count_schema.sql
tests/
  cash-count-offline.spec.ts
  cash-count-pwa.spec.ts
docs/
  cash-count-module-plan.md
```

กฎการแยกไฟล์:

- `*Module.tsx`: state ของหน้า, เปิด/ปิด modal, action handlers, เรียก hooks
- `*Table.tsx`: render table เท่านั้น รับ props จาก module
- `*Modal.tsx`: form เพิ่ม/แก้ไข, validation UI, ส่ง domain object กลับผ่าน `onSave`
- `use*.ts`: data fetching, mutation, optimistic state, sync queue ถ้ามี
- `lib/<module>/`: pure helper, payload builder, calculation, validator
- `api/lanflow/<module>/route.ts`: API boundary สำหรับ write ที่ต้องผ่าน server

## 3. Domain Boundary Rules

แยก domain ให้ชัดเจนเสมอ โมดูลใหม่ต้องอยู่ใน folder ของตัวเอง ไม่ปนกับ shell หรือ shared UI

```text
src/components/
  shared/          # UI กลางเท่านั้น
  lanflow/         # app shell, header, tabs, navigation config เท่านั้น
  dashboard/       # dashboard summary
  rubber-bills/    # domain: บิลยาง
  income-expense/  # domain: รายรับ-รายจ่าย
  money-transfer/  # domain: โอนเงิน
  <new-module>/    # domain ใหม่
```

### `src/components/shared/`

ใช้สำหรับ **UI primitive กลางเท่านั้น** เช่น:

- `ModalShell`
- `IconButton`
- `Field`
- `NumberField`
- `InlineNumber`
- `InlineRadio`
- `SyncStatusBadge`

กฎของ `shared/`:

- ห้าม import type เฉพาะ domain เช่น `RubberBill`, `IncomeExpense`, `MoneyTransfer`
- ห้ามเรียก hook เฉพาะ domain เช่น `useRubberBills`, `useIncomeExpense`
- ห้ามมี business rule เช่น validation บิล, คำนวณยอดเงิน, relation lock
- รับข้อมูลผ่าน props ที่เป็น primitive หรือ type กลาง เช่น `SyncStatus`
- ถ้า component เริ่มรู้เรื่อง domain ให้ย้ายไปอยู่ folder domain นั้นทันที

### `src/components/lanflow/`

ใช้สำหรับ **app shell และ navigation เท่านั้น** เช่น:

- `AppHeader.tsx`
- `NavigationTabs.tsx`
- `tabs.ts`

กฎของ `lanflow/`:

- ใช้จัด layout ระดับแอป, header, dropdown เลือกสาขา, tabs, badge count
- ห้ามมี form/table ของ module
- ห้ามมี mutation ของ domain
- ห้ามมี validation ธุรกิจของ module
- ห้าม import modal/table ของ domain ถ้าไม่จำเป็น

### Domain folders

ทุก feature ที่เป็นงานธุรกิจต้องมี folder domain ของตัวเอง เช่น:

```text
src/components/cash-count/
src/hooks/useCashCounts.ts
src/lib/cash-count/
```

กฎของ domain folder:

- component ภายใน domain เรียกใช้ shared UI ได้
- domain component เรียก domain hook ของตัวเองได้
- domain hook คุยกับ API/RPC/DB ตาม boundary ที่กำหนด
- domain logic ห้ามไหลกลับไป `shared/`, `lanflow/`, หรือ `LanFlowApp.tsx`

### Decision rule

ถ้าสงสัยว่าไฟล์ควรอยู่ที่ไหน ให้ใช้คำถามนี้:

| คำถาม | ตำแหน่งที่ควรอยู่ |
|---|---|
| เป็น UI ทั่วไปที่ไม่รู้จัก domain ใดเลย? | `src/components/shared/` |
| เป็น header, tab, navigation, app shell? | `src/components/lanflow/` |
| เป็น dashboard summary รวมหลาย module? | `src/components/dashboard/` |
| เป็นฟอร์ม/ตาราง/หน้าจอของงานธุรกิจเฉพาะ? | `src/components/<domain>/` |
| เป็น data hook ของ module? | `src/hooks/use<Domain>.ts` |
| เป็น calculation/payload/validator ของ module? | `src/lib/<domain>/` |

## 4. LanFlowApp Rules

`LanFlowApp.tsx` เป็น App Shell / Orchestrator เท่านั้น

ทำได้:

- เพิ่ม tab ใหม่ใน `src/components/lanflow/tabs.ts`
- import module ใหม่
- ส่ง `selectedLocation`, `profile`, หรือ props ระดับ app ที่จำเป็น
- คำนวณ badge count หรือ summary ระดับ app ถ้าจำเป็นจริง

ห้าม:

- ใส่ form logic
- ใส่ table logic
- ใส่ mutation logic
- ใส่ SQL/API logic
- ใส่ validation รายละเอียดของ module

## 5. Domain Model Rules

ทุก module ต้องตอบคำถาม domain ก่อน:

1. Record นี้เป็นข้อมูลแยกสาขาหรือ global?
2. Record นี้ user/admin/super_admin ใครเห็นและจัดการได้?
3. Record นี้ต้อง offline-first หรือ online-only?
4. Record นี้มีความสัมพันธ์กับโมดูลอื่นไหม?
5. ถ้าถูกใช้โดยโมดูลอื่นแล้ว แก้/ลบได้ไหม?
6. Delete เป็น soft delete หรือ hard delete?
7. ต้องมี audit fields อะไรบ้าง?

ตารางงานสาขาควรมี field มาตรฐาน:

```text
id
client_temp_id
idempotency_key
location_id
sync_status
record_status
revision_no
created_by_user_id
created_by_name
created_by_phone
client_recorded_at
server_received_at
deleted_at
deleted_by_name
deleted_by_phone
created_at
updated_at
```

ถ้า module ไม่ offline-first อาจไม่ต้องมีทุก field แต่ `location_id`, creator fields, `record_status`, timestamps ยังควรมีสำหรับข้อมูลธุรกิจ

## 6. UI Rules

ใช้ pattern ที่มีอยู่:

- Buttons ใช้ icon จาก `lucide-react` ถ้ามี
- Modal ใช้ `src/components/shared/ModalShell.tsx`
- Text/number input ใช้ shared fields ถ้าเหมาะ
- Sync status ใช้ `src/components/shared/SyncStatusBadge.tsx`
- Toast ใช้ `sonner`
- Confirm ที่เป็น action เสี่ยง ใช้ dialog/confirm ที่ผู้ใช้เห็นชัด

กฎ UX สำคัญ:

- ปุ่มที่ทำไม่ได้ให้ disable หรือกดแล้วแจ้งเหตุผล ไม่ควรเงียบ
- Action ที่ถูก block ต้องมีข้อความไทยชัดเจน เช่น `รายการนี้ถูกล็อก`
- ตารางควรอ่านง่าย กว้างพอ ไม่บีบข้อมูลธุรกิจสำคัญ
- อย่าเปลี่ยน layout ตารางหลักโดยไม่จำเป็น

## 7. Auth, Role And Permission Rules

ต้องมี guard 3 ชั้น:

1. UI guard: ซ่อนหรือ disable เมนู/ปุ่มตาม role
2. API guard: route ตรวจ auth/role ก่อนทำงาน
3. DB guard: RLS, grants, RPC permission

Role ปัจจุบัน:

```text
user
admin
super_admin
```

แนวทางทั่วไป:

- `user`: ทำงานในสาขาที่ได้รับสิทธิ์
- `admin`: จัดการข้อมูลในสาขาที่ได้รับสิทธิ์ และงานอนุมัติบางส่วน
- `super_admin`: เห็นและจัดการทุกสาขา/งาน critical
- สิทธิ์ผู้จัดการระบบใช้ `profiles.can_access_super_admin_features`: `super_admin` เข้าได้เสมอ ส่วน `admin` ต้องให้ `super_admin` จริงเปิดจาก Admin Module; `user` ใช้สิทธิ์นี้ไม่ได้แม้มี flag เก่าค้างอยู่ ตาม ADR 0049
- สิทธิ์ผู้จัดการระบบครอบคลุมตั้งค่าอนุมัติ, รายการบิลขาย, โอนเงิน, เห็นทุกสาขา และงานผู้ดูแลส่วนใหญ่ แต่ไม่ครอบคลุมการให้/ถอนสิทธิ์นี้, เปลี่ยน role, หรือจัดการ `super_admin`
- `profiles.can_access_money_transfer` คงไว้เพื่อ compatibility เท่านั้น; feature ใหม่ต้องอิง `Profile.canAccessSystemManager` / `profiles.can_access_super_admin_features` เป็นหลัก

ถ้าเพิ่ม admin feature ใหม่ ให้ระบุให้ชัดว่า:

- admin ทำได้ไหม
- admin เห็นของตัวเองหรือทุกคนในสาขา
- super_admin ทำเพิ่มอะไรได้
- record ที่ approved แล้วใครแก้/ลบได้
- ถ้า feature เป็นเมนูหรือ write path แบบ super_admin-like ต้องตรวจ `Profile.canAccessSystemManager` ใน UI/API และ helper ฝั่ง DB เช่น `public.can_access_super_admin_features()` หรือ `private.can_access_money_transfer_module()` ใน RLS/RPC

## 8. Database And Migration Rules

ทุก schema change ต้องเป็น migration ใหม่แบบ append-only:

```text
supabase/migrations/YYYYMMDDHHMMSS_<feature>.sql
```

หลังแก้ migration ต้องอัปเดต `supabase-schema.sql` ให้ตรง snapshot ด้วย

Checklist สำหรับ table ใหม่:

- primary key เป็น `uuid default gen_random_uuid()`
- unique constraints ที่จำเป็น
- foreign keys ที่ชัด
- `record_status` ถ้าเป็นข้อมูลธุรกิจ
- `location_id` ถ้าแยกสาขา
- RLS enabled
- policies ครบ select/insert/update/delete ตามสิทธิ์จริง
- grants ไม่กว้างเกินไป
- ถ้าเขียนผ่าน RPC only ให้ `revoke all` จาก `anon, authenticated` แล้ว `grant select` เท่าที่จำเป็น

Verification:

```powershell
npx.cmd supabase db reset
npx.cmd tsc --noEmit
```

## 9. API And RPC Rules

ใช้ API Route เมื่อ:

- ต้องอ่าน session/auth ฝั่ง server
- ต้อง normalize payload ก่อนเข้า DB
- ต้องซ่อน implementation ของ RPC จาก browser
- ต้องแปลง error/status ให้ client เข้าใจง่าย

ใช้ RPC เมื่อ:

- operation ต้อง atomic
- ต้องออกเลข server-side
- ต้องตรวจ revision/idempotency
- ต้องเขียนหลาย table ใน transaction เดียว
- ต้อง enforce business rule ที่ bypass UI ไม่ได้

Pattern ที่แนะนำ:

```text
Frontend hook
  -> Next API Route
    -> Supabase RPC
      -> tables
```

API response status:

- `synced` -> HTTP 200
- `conflict` -> HTTP 409
- `failed` -> HTTP 400 หรือ 500 ตามชนิด error

### Mutation Interaction And Replay Rules

- ห้ามใช้ React state เป็น guard เดียวของ async business action เพราะผู้ใช้กดซ้ำใน tick เดียวกันได้; ต้อง claim synchronous ref ก่อนเริ่ม request
- ล็อกเฉพาะ action ที่ชนกันใน record/modal เดียวกัน ส่วน search, filter และ navigation ที่ไม่เปลี่ยนข้อมูลต้องยังใช้งานได้
- ระหว่าง request ให้ disable submit/close/cancel/Escape และสื่อสถานะด้วย `aria-busy` หรือข้อความ progress
- network error, abort และ HTTP 5xx เป็นผลลัพธ์คลุมเครือ: persist canonical payload พร้อม client identity ก่อนส่ง และ retry ด้วย identity เดิม
- HTTP 4xx/409 เป็นผลลัพธ์แน่นอน: ปลดล็อกให้แก้ข้อมูลได้ และ intent ใหม่ต้องสร้าง identity ใหม่
- RPC ที่ replay ได้ต้องล็อกด้วย client identity, เทียบ actor กับ canonical payload ทุก field และคืนผลเดิมเมื่อเหมือนกัน; identity เดิมแต่ payload ต่างต้อง `conflict`
- operation ที่ล็อกหลาย identity หรือหลาย stock key ต้อง sort lock keys ก่อนเสมอเพื่อลด deadlock
- revision/status guard ฝั่งฐานข้อมูลยังจำเป็นแม้ UI มี synchronous ref เพราะ UI guard ไม่ใช่ security boundary

## 10. Offline-First Decision Rules

ไม่ใช่ทุก module ต้อง offline-first ให้เลือกตามนี้:

ควร offline-first ถ้า:

- เป็นงาน data entry หน้างาน
- ใช้บน tablet
- ต้องสร้างข้อมูลได้แม้เน็ตหลุด
- ข้อมูลเป็น record ใหม่เป็นหลัก

ควร online-only ถ้า:

- ต้องดูสถานะ real-time ล่าสุดก่อนแก้
- มี relationship ข้ามโมดูลสูง
- เป็นงานอนุมัติ/จ่ายเงิน/โอนเงิน/approved state
- เสี่ยงข้อมูลการเงินผิดถ้า replay ภายหลัง

กฎปัจจุบันสำหรับ offline edit/delete:

- Local draft ที่ยังไม่เคย sync: แก้/ลบ offline ได้
- Record ที่ sync แล้ว: ต้อง online เพื่อแก้/ลบ
- Record ที่ relation lock แล้ว: ต้องปลด relation ก่อน
- `failed`/`conflict`: ห้ามลบ queue อัตโนมัติ

กฎสำหรับข้อมูลที่ derive จากโมดูลอื่น:

- ถ้า row ใน UI ไม่ใช่ source table ของตัวเอง แต่ derive จากโมดูลอื่น เช่น รายรับ/รายจ่ายที่ดึงจาก `money_transfers` หรือ `rubber_bills` ห้าม enqueue ลง IndexedDB queue ของ module ปลายทาง
- Derived row ต้องเปลี่ยนหรือหายตาม source record เสมอ ไม่ควร copy เป็น row ใหม่ถ้าไม่มีเหตุผลด้าน audit ที่ชัดเจน
- Derived row ต้องมี UI lock ชัดเจนและบอกผู้ใช้ว่าต้องแก้จากโมดูลต้นทาง
- ถ้า derived row มี action เปิดต้นทาง ให้แสดงเฉพาะเมื่อผู้ใช้มีสิทธิ์สาขาต้นทางหรือเป็น `super_admin`
- ถ้า derived row ต้องเปิดให้สาขาปลายทางเห็น source record ให้เพิ่ม RLS select policy เฉพาะกรณี ไม่เปิด write ข้ามสาขา

กฎเพิ่มเติมสำหรับ stock source of truth:

- `stock_products.id` เป็น product identity กลางของสินค้าที่กระทบสต็อก
- `stock_entries` เก็บเฉพาะ row ของโมดูลสต็อกเอง เช่น รับเข้า/ย้าย ไม่ใช่ ledger รวมทุก source
- movement จาก `บิลขาย` และ `บิลยาง` ต้อง derive ผ่าน `stock_movements` โดยอ้าง FK ไปที่ `stock_products.id`; ห้าม copy เป็น row ใหม่ใน `stock_entries`
- ยอดคงเหลือต้อง sum จาก `stock_movements` เพื่อรวม stock-owned rows และ source-owned derived rows ให้ตรงกัน

## 11. Income/Expense Approval Rules

กฎสำหรับฟีเจอร์อนุมัติในโมดูลรับ-จ่าย:

- Approval keyword ไม่ใช่ `bill_option` และห้ามเพิ่ม enum/category ใหม่เพียงเพื่อคำอย่าง `เบิก`, `ค่าแรง`, `กับข้าว`
- ให้ตรวจ keyword จากข้อความรายการ เช่น `income_expense.title`
- การตรวจ keyword/threshold ต้องทำซ้ำฝั่ง server ผ่าน API/RPC เสมอ ห้ามเชื่อผลจาก UI อย่างเดียว
- รายการที่เข้าเงื่อนไข approval ต้องถูกเก็บใน `income_expense_approval_requests` ก่อน และยังไม่สร้าง/แก้ `income_expense`
- เฉพาะ `super_admin` เท่านั้นที่เพิ่ม/ปิด keyword, ตั้ง threshold, และอนุมัติ/ปฏิเสธคำขอได้
- เมื่อ approve ให้สร้าง/แก้ row จริงผ่าน RPC ที่คง idempotency/revision/server bill number rule เดิม
- เมื่อ reject ให้คงประวัติคำขอไว้และไม่สร้าง row จริง; ถ้าผู้ใช้ส่งรายการเดิมอีกครั้งต้องสร้างคำขอใหม่เสมอ
- delete รายการที่เคย approved ไม่ต้องผ่าน approval เว้นแต่มี requirement ใหม่
- approval queue ของ `super_admin` ต้อง default เป็นทุกสาขา และมี filter สาขา
- approval/decision เป็น online-only; ถ้า offline และระบบรู้ว่ารายการต้องอนุมัติ ต้อง block การบันทึกพร้อมข้อความไทย
- ถ้าแก้ `useIncomeExpenseApprovals`, approval API route, หรือ migration approval ต้องรัน `npx.cmd tsc --noEmit`, `npm run build`, และ `npx.cmd supabase db reset`

## 12. Time Tracking And Payroll Rules

กฎค่าแรงของโมดูล `เวลาและเงินเดือน` ใช้ปฏิทินข้อยกเว้นและช่วงคิดค่าแรงตาม timezone `Asia/Bangkok`:

- วันที่อยู่ในช่วงคิดค่าแรงมีค่าเริ่มต้นเป็นเต็มวัน ส่วน `time_payroll_attendance_exceptions` เก็บเฉพาะ `FULL_DAY`, `HALF_DAY` หรือ `OFF` ที่ต่างจากค่าปริยาย
- วันนี้มีสิทธิ์ถูกนับเมื่อเวลาถึง Config เวลาสิ้นสุดวันทำงานที่มีผลอยู่ Config เป็นค่าร่วมทั้งระบบและการแก้เริ่มใช้วันถัดไป
- `public.get_time_payroll_attendance_month` และ `public.calculate_paid_work_days` เป็น source of truth สำหรับจำนวนวันและยอดรวม สลิปต้อง snapshot ผลจากฐานข้อมูลใน transaction ที่สร้าง
- `time_segments` และ timer ถูกเลิกใช้แล้ว ห้ามนำกลับมาเป็นฐานคำนวณหรือสร้างสูตรคู่ใน TypeScript
- ห้ามใช้เวลาจาก client เป็น source of truth สำหรับ eligibility หรือการปิดรอบ หน้าเว็บใช้ผล `eligibleThrough` และ summary จาก server

กฎสิทธิ์และสาขาค่าแรง:

- `profiles.can_manage_time_payroll` เป็นสิทธิ์เฉพาะโมดูลแบบ default-off สำหรับ `admin` เท่านั้น บัญชี `user` ต้องถูกเลื่อนเป็น `admin` ก่อนและสิทธิ์นี้ต้องไม่เปิดสิทธิ์โมดูลอื่น
- เฉพาะ `super_admin` หรือผู้มี `can_access_super_admin_features` เท่านั้นที่เปิด/ปิดสิทธิ์นี้ได้; การเพิกถอนต้องมีผลทันทีที่ API/RPC/RLS
- ผู้ได้รับมอบสิทธิ์จัดการและอนุมัติได้เฉพาะ `user`/`admin` ที่ active และมี `user_locations.is_primary` อยู่ในสาขา active ที่ตนได้รับมอบหมาย รวมตนเองและ Admin ผู้ได้รับมอบสิทธิ์คนอื่น ห้ามจัดการ `super_admin` หรือผู้จัดการระบบ
- ถ้าผู้ใช้ไม่มีสาขา ขอบเขตของผู้ได้รับมอบสิทธิ์ต้องเป็นศูนย์ แต่ self-service และผู้จัดการระบบส่วนกลางยังทำงานตามเดิม
- เมื่อมีสาขาอย่างน้อยหนึ่งแห่ง ต้องมีสาขาหลักหนึ่งแห่งพอดี: สาขาแรกเป็นสาขาหลักอัตโนมัติ การเปลี่ยน/ลบสาขาหลักที่ยังมีสาขาอื่นต้องระบุสาขาทดแทนและทำแบบ atomic
- ตัวเลือกตอนอนุมัติของ Admin ผู้ได้รับมอบสิทธิ์มีเฉพาะสาขา active ที่ตนได้รับมอบหมาย แล้ว `ส่วนกลางจ่าย (จ่ายนอกระบบ)`; ผู้จัดการระบบและ super admin เลือกสาขา active ได้ทั้งหมด เหตุผลไม่บังคับ
- `expense_location_id = null` ของรายการเบิกที่อนุมัติหรือสลิปเงินเดือนยอดบวกหมายถึงส่วนกลางจ่าย และต้องไม่สร้าง derived Income/Expense หรือรายการสาขาใด
- รายการที่ Admin ผู้ได้รับมอบสิทธิ์สร้างภายในขอบเขตอนุมัติทันที ส่วนรายการรออนุมัติภายในขอบเขตตัดสินได้โดยไม่ห้าม self-approval
- เปลี่ยนสาขาจ่าย ↔ ส่วนกลางจ่ายและลบรายการอนุมัติได้ก่อน report lock ตามกฎเดือนเดิม แต่ Admin ผู้ได้รับมอบสิทธิ์ต้องมีสิทธิ์ทั้งสาขาผู้จ่ายเดิมและสาขาผู้จ่ายใหม่ รายการเดิมที่จ่ายจากสาขานอกขอบเขตอ่านได้แต่แก้หรือลบไม่ได้
- Config เวลาสิ้นสุดวันทำงานเป็นค่าร่วมทั้งระบบและแก้ได้เฉพาะ `super_admin`; ผู้จัดการระบบและ Admin ผู้ได้รับมอบสิทธิ์อ่านได้อย่างเดียว
- ปุ่มและ API ระงับ/กู้คืนบัญชีมีเฉพาะ `super_admin` และผู้จัดการระบบ; ผู้จัดการระบบห้ามระงับตนเองหรือ `super_admin`

โครงสร้าง frontend ของ workflow ขนาดใหญ่:

- public entrypoint เช่น `src/components/TimeTrackingModule.tsx` ต้องเป็น thin orchestrator ที่คง import path และ permission routing เดิม
- แยกตาม capability owner ก่อน: employee, manager, payroll, audit, attendance, settings และ periods; leaf workflow ห้าม import owner ระดับบนย้อนกลับ
- ลำดับการ refactor คือย้าย behavior เดิมออกก่อน แล้ววัดขนาด/ความรับผิดชอบ จากนั้นจึงสร้าง controller hook เฉพาะเมื่อยังจำเป็นจริง
- controller hook ถือได้เฉพาะ load, mutation และ stale-request generation guard; modal, focus, form และ visible UI state ต้องอยู่ใน component
- production `.ts`/`.tsx` ใหม่ห้ามเกิน 500 physical lines; ไฟล์เดิมที่เกินใช้ exact grandfather baseline และห้ามโต เมื่อเล็กลงไม่เกิน 500 ต้องถอดจาก allowlist ทันที
- 350 lines เป็นจุด manual responsibility review ไม่ใช่ CI failure threshold
- static source contract ต้องอ่าน owner file/folder โดยตรง ห้าม slice monolith ตามลำดับชื่อ function; dialog/focus/responsive behavior ต้องคง browser coverage
- dynamic business module ต้องมี budget แยกจาก initial route และต้องยืนยันว่า inactive module ไม่ถูกดึงเข้า initial bundle; หาก workflow boundary เพิ่ม payload ให้บันทึก pre/post raw+gzip, เหตุผลที่ยอมรับ และ ratchet exact post-refactor แทนการเพิ่ม tolerance กว้าง
- gate มาตรฐานคือ `npm run check:source-size`, strict no-unused TypeScript, focused tests, production build, bundle budget และ `git diff --check`

## 13. IndexedDB Queue Rules

ถ้า module เป็น offline-first ให้ใช้ `src/lib/idb-queue.ts` เป็น queue กลาง

Event ต้องมี:

```text
entity
operation: create | update | delete
payload
status: pending | failed | conflict
errorMessage
```

ต้องรองรับ:

- create replay ไม่ duplicate
- update เช็ก `expectedRevisionNo`
- delete เป็น soft delete
- idempotency key ต่อ operation/revision
- queue coalesce ถ้ามีหลาย event ของ record เดียวกัน

ใช้ `src/lib/coalesceQueueGroup.ts` ถ้า pattern ตรงกับ create/update/delete ทั่วไป

## 14. Server Number And Timestamp Rules

เลขเอกสารจริงต้องออกจาก server เท่านั้น:

- client ใช้ `localBillNo` หรือ local display id ได้
- server สร้าง `serverBillNo`
- หลัง sync แล้ว UI แสดง `serverBillNo`
- `localBillNo` ห้าม regenerate

เวลา:

- `client_recorded_at`: เวลาฝั่งเครื่อง ใช้เป็น metadata
- `server_received_at`: เวลาจริงของ server
- `created_at` / `updated_at`: ให้ DB default/trigger ดูแล

## 15. Relation Lock Rules

ถ้า record ถูกใช้ในโมดูลอื่นแล้ว ต้องตัดสินใจ lock ให้ชัด

ตัวอย่างปัจจุบัน:

- Rubber Bill ที่อยู่ใน `money_transfer_items` แก้/ลบไม่ได้
- ต้องลบ item ออกจากรายการโอนก่อน
- RPC return `failed` พร้อมข้อความไทย เช่น `รายการนี้ถูกล็อก ต้องลบ item ออกจากรายการโอนก่อน`
- รายรับใน Income/Expense ที่ derive จาก `money_transfers.transfer_type = 'branch'` และ `target_location_id` ตรงสาขาปัจจุบัน แก้/ลบจาก Income/Expense ไม่ได้ ต้องแก้หรือลบที่รายการโอนเงินสาขาต้นทาง
- รายจ่ายใน Income/Expense ที่ derive จาก `money_transfers.transfer_type = 'branch'`, `location_id` ตรงสาขาปัจจุบัน, และ `target_location_id != location_id` แก้/ลบจาก Income/Expense ไม่ได้ ต้องแก้หรือลบที่รายการโอนเงินสาขาต้นทาง
- รายจ่ายใน Income/Expense ที่ derive จาก `money_transfers.transfer_type = 'customer'`, `transfer_status = 'branch_and_transfer'`, และ `branch_paid_amount` แก้/ลบจาก Income/Expense ไม่ได้ ต้องแก้หรือลบที่รายการโอนเงินลูกค้าต้นทาง
- รายจ่ายใน Income/Expense ที่ derive จาก `rubber_bills` แบบรวมยอด `net_total` ต่อ `bill_date` สำหรับบิลที่ยังไม่อยู่ใน `money_transfer_items.source_type = 'rubber_bill'` แก้/ลบจาก Income/Expense ไม่ได้ ต้องแก้หรือลบที่รายการบิลยางต้นทาง
- branch transfer จากโมดูลรับ-จ่าย (`โยกเงินไปสาขาอื่น`) ต้องใช้สิทธิ์สาขาต้นทางเท่านั้น; สาขาปลายทางเป็น dropdown จากสาขา active ทั้งหมด และต้องไม่ใช่สาขาปัจจุบัน
- branch transfer จากโมดูลโอนเงิน (`โอนให้สาขา`) คือสำนักงานใหญ่/CEO โอนให้สาขา ไม่ใช่สาขาโยกเงินหากัน; ต้องอนุญาตให้เลือกสาขาปัจจุบันเป็นสาขารับเงินได้ และควรบันทึก `location_id = target_location_id` เพื่อไม่สร้างรายจ่ายขาออกในรับ-จ่าย
- derived row ที่ผู้ใช้มีสิทธิ์สาขาต้นทาง, เป็น `super_admin`, หรือมีสิทธิ์ผู้จัดการระบบ ควรมี action เปิดรายการต้นทาง; ถ้าไม่มีสิทธิ์สาขาต้นทางต้องไม่แสดงปุ่มและห้ามบังคับสลับสาขา
- action ที่สร้างหรือแก้ `money_transfers` เช่น `โยกเงินไปสาขาอื่น` และ `โอนให้สาขา` ต้องซ่อน/บล็อกเมื่อผู้ใช้ไม่มีสิทธิ์ผู้จัดการระบบ/โมดูลโอนเงิน แม้ผู้ใช้นั้นจะมีสิทธิ์อ่านสาขาเพื่อดู derived locked rows ก็ตาม
- การรวมรายการรอโอนต้องทำผ่าน atomic RPC เท่านั้น: จำกัดสาขาปัจจุบัน, `customer_id + account_number` เดียวกัน, ไม่มีสลิป, ไม่ถูก Report Lock, เก็บ parent เก่าสุด, ย้าย item แล้ว soft-delete parent อื่น ห้ามปลด Report Lock หรือสร้าง parent ใหม่เพื่อหลบกฎ

กฎสำหรับ module ใหม่:

1. Relation lock ต้อง enforce ใน RPC/DB ไม่ใช่ UI อย่างเดียว
2. UI ต้องบอกเหตุผลว่าทำไมแก้/ลบไม่ได้
3. ต้องนิยามวิธีปลดล็อก เช่น remove item, cancel relation, reverse transaction
4. ต้องมี test สำหรับ locked และ unlocked path

กฎเพิ่มเติมสำหรับ derived money relation:

1. ต้องนิยาม source of truth ให้ชัด เช่น `money_transfers` หรือ `rubber_bills` เป็น source ของ derived income/expense
2. ถ้าใช้ derived row แทนการสร้าง row จริงใน table ปลายทาง ต้อง lock action ใน UI เพราะไม่มี mutation path ใน module ปลายทาง
3. ถ้าสร้าง row จริงใน table ปลายทางแทน derived row ต้องมี relation id, RPC/trigger enforcement, update/delete cascade หรือ sync logic ที่ทำให้ข้อมูลสองฝั่งไม่แยกกัน
4. ต้องระบุ RLS ให้ปลายทางอ่าน source ได้เท่าที่จำเป็น เช่น branch target อ่าน branch transfer ที่ชี้มายังสาขาตัวเองได้ แต่เขียนไม่ได้
5. ห้ามให้ client ฝั่ง browser ตัดสินใจเองว่า relation lock ผ่านหรือไม่ ถ้ามี write จริง ต้องตรวจซ้ำใน API/RPC/DB

## 16. Testing Rules

ทุก module ใหม่อย่างน้อยต้องมี:

```powershell
npx.cmd tsc --noEmit
npm run build
```

ถ้าเป็น CRUD ปกติ:

- ทดสอบ create/update/delete ผ่าน UI หรือ API ตามความเสี่ยง

ถ้าเป็น offline-first:

- `tests/<module>-offline.spec.ts`
- `tests/<module>-pwa.spec.ts`

Offline tests ควรครอบ:

- offline create -> online sync
- local draft edit/delete before sync
- replay idempotency
- failed/conflict stays in queue
- server number ไม่ซ้ำ
- soft delete

PWA tests ควรครอบ:

- login online และ bootstrap cache พร้อม
- offline
- create local record
- reload while offline
- pending row ยังอยู่
- online แล้ว sync สำเร็จ

ถ้าเปลี่ยนกติกาเดิม ให้ปรับ/skip tests ที่ยืนยัน behavior เก่า พร้อม comment เหตุผล

## 17. Documentation Rules

ทุก feature ใหญ่ควรมี doc ใน `docs/`

ควรมี:

- purpose
- scope
- domain rules
- schema/API/RPC plan
- offline decision
- role/permission
- test plan
- known risks

ถ้าเป็น decision ระดับ architecture ให้สร้าง ADR ใน `docs/adr/`

## 18. Code Review Checklist

ก่อนบอกว่า ship-ready ให้ตรวจ:

- module ไม่ทำให้ `LanFlowApp.tsx` โตผิดหน้าที่
- ไม่มี secret/service role ใน browser
- role guard ครบ UI/API/DB
- RLS/grants ตรงกับ behavior จริง
- migration reset ผ่าน
- `supabase-schema.sql` ตรง migration
- `tsc` ผ่าน
- `build` ผ่าน
- tests ที่เกี่ยวข้องผ่าน
- error message ภาษาไทยชัดเจน
- queue failed/conflict ไม่ถูกลบทิ้ง
- relation lock มีทั้ง UI และ server enforcement
- derived money rows ระบุ source of truth ชัดเจน และแก้/ลบได้จากต้นทางเท่านั้น

## 19. Prompt Template For Next AI

ใช้ prompt นี้เมื่อต้องสั่ง AI ตัวต่อไปสร้าง module ใหม่:

```text
อ่าน docs/system-architecture-technical-summary.md และ docs/module-development-rules.md ก่อน

เป้าหมาย: สร้างโมดูล <MODULE_NAME>

ก่อนเขียนโค้ด ให้ทำ:
1. สรุป domain rules
2. ตัดสินใจว่า module นี้ offline-first หรือ online-only พร้อมเหตุผล
3. ระบุ role/permission ของ user/admin/super_admin
4. วาง schema/API/RPC plan
5. วาง test plan

กติกา:
- ห้ามใส่ business logic ใหญ่ใน LanFlowApp.tsx
- ห้ามใช้ service_role ใน browser
- ถ้าเป็น offline-first ต้องใช้ IndexedDB queue + API/RPC pattern
- ถ้ามี relation lock ต้อง enforce ใน RPC/DB
- ถ้าแสดง derived money row จาก module อื่น ต้องระบุ source of truth, RLS read path, และ lock action ที่ปลายทาง
- หลังทำเสร็จต้องรัน npx.cmd tsc --noEmit และ npm run build
- ถ้ามี migration ต้องรัน npx.cmd supabase db reset
```

## 20. Quick Module Readiness Checklist

```text
[ ] มี folder module ใต้ src/components/<module>/
[ ] มี hook ใต้ src/hooks/
[ ] มี type ใน src/types/index.ts หรือ type local ที่เหมาะสม
[ ] มี API route ถ้าต้องเขียน server-side
[ ] มี RPC ถ้าต้อง atomic/replay/เลข server
[ ] มี migration ถ้าแก้ DB
[ ] มี RLS/grants
[ ] ระบุว่าข้อมูลใดเป็นประวัติชั่วคราว ข้อมูลธุรกิจ หรือตัวป้องกันคำสั่งซ้ำ
[ ] ถ้าเพิ่มประวัติชั่วคราว ตรวจวันสิ้นสุด สิทธิ์อ่าน ชื่อกลุ่มในหน้าตั้งค่า การนับและการล้างให้ตรงกัน โดยคงงานค้างไว้
[ ] มี UI role guard
[ ] มี API role guard
[ ] มี tests ตามระดับความเสี่ยง
[ ] ถ้ามี derived money row มี source of truth, RLS, และ lock UX ชัดเจน
[ ] มี docs
[ ] tsc ผ่าน
[ ] build ผ่าน
[ ] db reset ผ่านถ้ามี migration
```
