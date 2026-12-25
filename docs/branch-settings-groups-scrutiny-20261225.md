# กลุ่มตั้งค่าสาขา — Business Logic/Route scrutiny 2026-12-25

## เป้าหมายและขอบเขต

ตรวจการบันทึกค่าร่วมให้สมาชิกตรงกัน พร้อมป้องกันข้อมูลผิดชนิดและการรายงานผลบันทึกผิด โดยคง UI/เส้นทางอ่านเดิม แก้เฉพาะจุดที่ทำซ้ำได้ ไม่เพิ่มระบบ queue/cache หรือเปลี่ยนโครงสร้างกลุ่ม

ไล่ `BranchSettingsGroupDialog` → `buildGroupCommand`/`parseGroupCommand` → `useBranchSettingsGroups` → Route admin → RPC → locations/history/receipt → cache/recovery รวม auth, timeout, bounded UTF-8, conflict, permission revoke, inactive membership และ no-op

## Dead Code ที่ลบ

- ตัวแปร `changed boolean` ใน `save_branch_settings_group(jsonb)` ไม่ถูกอ่านหรือกำหนดค่า ลบด้วย forward migration `20261225020000_branch_settings_unused_declaration.sql` และอัปเดต schema snapshot ไม่แก้ migration ที่ติดตั้งแล้ว
- ถอด export ของ `settingsValues` และ `SettingsBranch` ที่ใช้ภายในโมดูลเดียว ทั้งสองยังมีผู้ใช้ภายในจึงคง implementation/type ไว้
- TypeScript strict noUnused ตรวจแล้ว ไม่พบฟังก์ชัน ตัวแปร หรือ import ที่ไม่ได้ใช้อื่นในขอบเขต TypeScript ที่ตรวจ

## บั๊กที่แก้

### Route ยอมรับ action ผิดชนิดผ่านตัวตรวจ

`parseGroupCommand` ใช้ `String(value.action)` ตรวจ allowlist ทำให้ JSON `action: ["save"]` ผ่าน parser และถูกส่งต่อไป RPC ได้ ทั้งที่สัญญารับ string เท่านั้น เพิ่ม regression ที่ทำซ้ำ parser ยอมรับ array และยืนยันว่าคำสั่งผิดรูปต้องได้ 400 ก่อนเรียก RPC แก้เป็นตรวจค่าตรงกับ `save`/`delete` โดยไม่แปลงชนิด

ผลก่อนแก้: assertion `parseGroupCommand(...).toBeNull()` ไม่ผ่าน ผลหลังแก้: Route/parser ทั้ง 12 tests ผ่านและ RPC ไม่ถูกเรียกสำหรับ action array ไม่ได้พบการข้ามสิทธิ์หรือบันทึกสำเร็จบน DB จาก payload นี้

### Storage cleanup ทำให้ผลบันทึกสำเร็จกลายเป็นคลุมเครือ

หลัง POST ได้ receipt ถูกต้อง `accept()` เรียก `clear()` ซึ่งลบ localStorage โดยไม่จับ exception หาก browser ปฏิเสธการลบ จะหลุดเข้า catch ของ mutation แล้วพยายาม reconcile แม้ DB commit แล้ว และการ clear ครั้งถัดไปก็ล้มอีก ฟอร์มจึงไม่ปิดและรายงานว่ายังยืนยันผลไม่ได้

ทำซ้ำด้วย production UI/Route/SQL ในฐานแยก จำลองเฉพาะ browser storage cleanup ที่โยน SecurityError ยืนยัน POST 200 และกลุ่มใน DB มีหนึ่งกลุ่มแล้ว ก่อนตรวจว่าฟอร์มยังค้าง Attach Chromium CDP debugger ที่ `clear()` พบ pending/flight ยัง true ทั้งตอนรับ receipt และตอน recovery จึงแยกปัญหาจาก DB error หรือ receipt ไม่ตรงได้

แก้ให้ exception ของ cleanup หลังทราบผลแน่นอนไม่ขัดการ clear สถานะในหน่วยความจำ คงข้อบังคับเก็บ canonical command ก่อนส่ง และคงคำสั่งค้างเมื่อผล server ยังคลุมเครือตามเดิม หาก browser เก็บสำเนาเก่าไว้เพราะลบไม่ได้ สามารถอ่าน receipt เดิมยืนยันอีกครั้งหลังโหลดใหม่ ไม่ replay อัตโนมัติ

ผลหลังแก้: browser integration ทั้ง 9 tests ผ่าน รวม success ที่ storage ลบไม่ได้, lost response และ pending recovery หลัง reload ลบ debugger probe หลังตรวจเสร็จ

## Verification และสถานะ

- Route/parser 12 tests ผ่าน
- Browser integration 9 tests ผ่าน ใช้ component/Route/SQL จริง แทน identity/transport เฉพาะ test harness
- Group database/concurrency 6 tests ผ่านหลังใช้ cleanup migration บนฐานทดสอบแยก
- Strict `noUnusedLocals`/`noUnusedParameters`, lint และ source-size ผ่าน
- Full migration reset ผ่านถึง `20261225020000` ตรวจ owner postgres, authenticated execute และ anonymous denial ยังเหมือนเดิม และตัวแปรที่ไม่ใช้ไม่อยู่ใน definition แล้ว
- `npm run verify` ผ่านครบ: isolated 2,951 tests/ข้ามเดิม 2, lint/typecheck/source-size/import-direction/auth-outage/build/PWA/SW/bundle; first load 318.1/323.0 kB หลักฐานอยู่ ignored `output/branch-settings-plan/scrutiny-*.log`

สถานะขณะจบรอบตรวจเป็นการแก้ในเครื่อง ยังไม่ได้ commit/push หรือติดตั้ง cleanup migration บน Cloud ผลเผยแพร่ภายหลังตามคำสั่งผู้ใช้อยู่ใน `branch-settings-groups-verification.md` ไม่อ้างผล CI/Production ของ commit ก่อนหน้าแทนผลแก้รอบนี้
