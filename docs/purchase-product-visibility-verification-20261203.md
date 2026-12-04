# เปิด–ซ่อน UI สินค้ารายสาขา — ผลพัฒนาและตรวจรับ Local

วันที่: 2026-12-03 (Asia/Bangkok)

เป้าหมาย: ให้ Super Admin/System Manager เลือกแสดงยาง มัน ทั้งคู่ หรือซ่อนทั้งคู่รายสาขา โดยหน้าเดิม งานออฟไลน์ และข้อมูลธุรกิจยังทำงานตามสิทธิ์และกติกาเดิม

ดำเนินงานตาม [แผน 3 Phase](purchase-product-visibility-plan.md) และ [ADR 0121](adr/0121-product-ui-visibility-is-not-transaction-suspension.md) ผลในเอกสารนี้เป็น Local และฐานทดสอบแยก ไม่ใช่ Cloud deployment

## ขอบเขตและทางเลือกที่เล็กที่สุด

ใช้ข้อมูลสาขา `Location`, bootstrap, localStorage, modal และระบบสิทธิ์เดิม เพิ่มสอง boolean และ revision บน `locations` ไม่แยกสูตร คิว ตัวนับเลข หรือ worker สินค้า และไม่เพิ่มระบบ feature flags ทั่วไป ไม่มี animation หรือ dependency UI ใหม่

แคชค่าตั้งใช้ key แยกตามบัญชี/สาขา/revision ที่ server ยืนยัน จึงไม่มี read-modify-write ของค่าการแสดงบน key เดียวให้แท็บเก่าทับ revision ใหม่ การ persist bootstrap เดิมยังใช้ต่อ และ overlay ค่าที่ใหม่กว่าตอนอ่านออฟไลน์ ไม่เปลี่ยน snapshot ของหน้าที่เปิดอยู่

## Phase 1 — ข้อมูล บันทึก และ bootstrap/แคช

- Forward `supabase/migrations/20261203010000_purchase_product_ui_visibility.sql` เพิ่ม `show_rubber_ui`, `show_cassava_ui` default true และ `purchase_ui_revision` default 0
- `save_purchase_ui_visibility` ตรวจ active/System Manager ภายในฐานข้อมูล ล็อก profile เพื่อเรียงการถอนสิทธิ์กับการบันทึก และ compare expected revision/บันทึกสองค่า/เพิ่ม revision ใน transaction เดียว
- Trigger ป้องกัน authenticated client รวม Super Admin เขียนคอลัมน์ใหม่ผ่านตารางโดยข้าม RPC ไม่ขยาย policy ให้แก้ข้อมูลสาขาทั้งแถว
- Route `/api/lanflow/admin/locations/[locationId]/purchase-ui`: GET อ่านค่าปัจจุบัน; PATCH บันทึก ใช้ `requireSystemManager`, no-store และสถานะ 400/403/404/409 แยกจาก upstream failure
- ขยาย bootstrap/mapper และ `Location`; ข้อมูลเก่าไม่มีค่าใช้ default ทั้งคู่โดยยังรักษารูปแบบสำเนาเก่าเมื่อไม่มี receipt ใหม่
- `purchase-ui-cache.ts` เก็บ receipt แยก revision; แคช JSON เสียหนึ่ง key ไม่บัง receipt ที่ดี; หน้าที่ตรึงค่าเดิมไม่รับค่าจาก editor มา unmount ร่าง

## Phase 2 — UI และต้นทาง

- ปุ่ม “จัดการสินค้า” อยู่ในกรอบสาขา Admin เฉพาะผู้จัดการ Dialog ใช้ `ModalShell` แบบ native: keyboard, Escape, focus return, loading, conflict และ error ใกล้การกระทำ
- หน้ารายสาขาและเมนูใช้ค่าของสาขานั้น เครื่องมือรวมใช้ชุดสาขาที่เกี่ยวข้อง; การซ่อน A ไม่ตัดทางเข้าของ B
- ขยายผล RPC ตัวนับเดิมด้วย `byLocation` แบบ additive โดยคงยอดรวมเดิม จึงกรองเฉพาะรายการและจำนวนป้ายที่แสดงให้ตรงกัน โดยไม่มี RPC แยกต่อสาขา
- รายการตั้งค่าราคาหรือสมาชิกกลุ่มที่ใช้ร่วมยังอยู่ตามสิทธิ์เดิม; แจ้งเตือนน้ำหนักกรองตาม candidate/unavailable แต่ไม่กรอง cash/count และไม่หยุดงานตรวจเบื้องหลัง
- Dashboard รับ–จ่าย รายงาน โบนัส และตัวนับที่บังคับงานธุรกิจยังครบ
- บริบทเปิดต้นทางอยู่แยกจากพารามิเตอร์ใช้ครั้งเดียว จึงไม่หายหลัง callback/refetch และถูกล้างเมื่อออกจากหน้าทางเมนู ปุ่มภายในโมดูล เปลี่ยนสาขา/สินค้า/บัญชี หรือ fallback ของสิทธิ์/ออฟไลน์

## เส้นทางที่ scrutinize ไล่ตรวจ

| พฤติกรรม | เส้นทางจริงและผล |
| --- | --- |
| บันทึกค่าตั้ง | `AdminContent` → `BranchProductSettings` → GET/PATCH Route → `requireSystemManager` → RPC/trigger → receipt; สองคำขอ revision เดียวได้ 200/409 และการถอนสิทธิ์ได้ 403 |
| ใช้ค่าตอนโหลด | `/api/lanflow` → mapper → `LanFlowApp.locations` → navigation/header/context; editor เขียน receipt ในแคชโดยไม่แก้ applied locations |
| แคชแท็บเก่า | `writeBootstrapCache` → immutable receipt keys; offline `readBootstrapCache` → revision สูงสุดของบัญชี/สาขา; ผ่านการเขียนจากแท็บเก่าและ reload จริง |
| หลายสาขา | RPC คืน complete totals + branch detail → hook validate → Header projection; modal รับ visible branch IDs แยกจากรายการสาขาที่ใช้ตั้งค่ากลุ่ม |
| ต้นทาง | รับ–จ่าย → `openRubberBillSource`/`openRubberExportSource` → source context → shared product provider → callback clears pending parameter; บิล/ส่งออกยางและมันยังเปิดค้างได้แม้เมนูซ่อน |
| โบนัส/รายงาน | โบนัสใช้ callback เปิดส่งออกเดียวกันและคง leave guard; report preview เป็นข้อมูลร่วม ไม่ถูกครอบด้วย visibility การทดสอบเดิมยืนยันโบนัสสองสินค้าและฐานรายงานครบ |
| คิว/เงิน | root sync coordinator และ business API/RPC ไม่ตรวจ visibility; PWA จริงเก็บบิลยางและมันใน outbox เดิม reload ขณะเมนูซ่อน แล้ว sync ได้เลข server สองเลขไม่ซ้ำ |

## Phase 3 — หลักฐานตรวจรับ

หลักฐานอยู่ใน `output/product-ui-visibility-implementation-20261203/` ซึ่งเป็น output ในเครื่อง ไม่บันทึก credentials หรือแถวข้อมูลจริงลง vault

| ชุดตรวจ | ผลและหลักฐาน |
| --- | --- |
| Full verify | `npm run verify` ผ่าน: isolated 1,812 ผ่าน / 2 existing skips พร้อม lint/types/source/import, Auth-outage, build/SW/bundle; `verify.log` |
| SQL regression | 103 ไฟล์ / 2,803 assertions ผ่านบน disposable purchase stack รวม visibility 21 assertions; `db-summary.json`, `db-*.log` |
| Browser/PWA/bonus/races เดิม | 6 กรณีเดิมผ่านใน `browser-final.log`: routes, mixed-product outbox/เลขร่วม, โบนัสจริง และ races ของผลโบนัส/ส่งออก |
| Browser สวิตช์ | 8 กรณีผ่านใน `visibility-final.log`: สี่รูปแบบ, A/B, สองผู้จัดการแก้ชน/ถอนสิทธิ์, mobile keyboard/focus/conflict, lost response, ผู้ใช้อีกบัญชีพร้อมร่าง/ออฟไลน์, แคชแท็บเก่าพร้อมคิวผสม และต้นทางทั้งสองสินค้า |
| ตรวจหลังเก็บรายละเอียด navigation | `navigation-final.log` ตรวจ A/B, อีกบัญชี และต้นทางบน build ล่าสุด; `route-auth.log` ครบ 115 auth boundaries |
| ตรวจล่าสุดเฉพาะส่วน | `focused-final.log`, `strict-types.log`, `lint-final.log`, `source-size-final.log` และ build/SW/bundle ตามผลสุดท้าย |
| ภาพ UI | `mobile-dialog.png` แสดง dialog 390px/error/conflict ไม่มี horizontal overflow; `hidden-financial-sources.png` แสดงหลักฐานการเงินเมื่อเมนูซ่อน |

หลังแก้ source เพิ่ม ตรวจ build/ส่วนที่เกี่ยวข้องซ้ำตามผลจริง ไม่ถือผลก่อนแก้เป็นหลักฐานแทน build ล่าสุด

## บั๊กที่พบและแก้ กับสิ่งที่เป็นปัญหาชุดทดสอบ

- Corrupt receipt: repro เดิมทำให้ exception หยุด scan ทั้งชุด แม้มี revision ที่ดีอยู่ภายหลัง แก้ catch เฉพาะ key และ regression ผ่าน
- Hidden-only weight: repro เดิมกรองรายการหมดแต่ยังคืน alert ว่าง แก้ไม่เปิดกล่องสำหรับรายการที่ถูกซ่อนทั้งหมด โดยคง cash/count และทางเปิดกล่องนับเงินอย่างชัดเจน
- Node Inspector ยืนยันว่า cache regression ช่วงแรกเกิดจาก relative imports หลุดจาก VM globals ของ harness; ปรับใช้ alias ของ repository และรักษารูปแบบแคชเก่า ไม่แก้ business logic เพื่อให้ mock ผ่าน
- CDP debugger ยืนยัน mixed offline failure ว่าเครื่องทดสอบยังไม่โหลดกติกายางก่อนตัดเน็ต เพิ่มการรอ persistent policy จริงก่อนทดสอบ คงกฎราคา/สิทธิ์/ออฟไลน์เดิมไว้
- Fixture ส่งออกเดิมมีค่าทำงาน 0 จึงไม่มีแถวรับ–จ่ายส่งออกตามกฎจริง เปลี่ยน fixture ให้มีค่าใช้จ่ายตั้งแต่ INSERT และใช้เลข fixture เฉพาะ ไม่แก้หรือข้าม guard ของเอกสารที่ยืนยันแล้ว
- การเพิ่ม `byLocation` เปลี่ยนรูปแบบผลแบบ additive จึงปรับ SQL assertion ให้ตรวจยอดเดิมโดยไม่ปฏิเสธ field ใหม่ พร้อมเพิ่ม nonzero branch projection assertion

บันทึกการทดลองและผลที่หักล้างสมมติฐานอยู่ใน `breadcrumbs.md`; ลบ debugger probes จาก source/tests แล้ว

## Application Local, Cloud และ recovery

Application Local ก่อนงานอยู่ที่ migration `20261202150000` มีบิล 47,479 ใบ Dry-run แสดง pending เพียง forward ใหม่หนึ่งไฟล์ แล้ว apply `20261203010000` ผ่าน CLI แบบ Local โดยไม่มี reset/seed application database

ก่อน/หลัง apply hash และจำนวนแถวของ Auth/users/identities/sessions/refresh tokens, profiles, user_locations, bills, exports, income_expense และ cash_counts ตรงกันทั้ง 10 ตาราง สาขาเดิมทั้ง 34 สาขาเป็น true/true/revision 0 และ final dry-run เป็น upToDate หลักฐาน `local-before-data.json`, `local-after-data.json`, `local-migration-*.log` และ schema backup ก่อน/หลัง บันทึกเฉพาะ hash/count ไม่มีแถวจริง

อัปเดต `supabase-schema.sql` จาก Local หลัง apply แล้ว เป็น snapshot รองจาก migration ไม่ใช้ snapshot นี้แทน history

การกู้การแสดงผลให้ผู้จัดการเปิด dialog อ่าน revision ปัจจุบัน เลือกแสดงทั้งคู่และบันทึกผ่าน RPC เดิม แล้วให้ผู้ใช้โหลดหน้าใหม่ตามปกติ ห้ามย้อน revision ในตาราง ลบคิว หรือเปลี่ยนธุรกรรมเพื่อกู้ UI การ rollback web ไป client เก่ายังต้องคง forward นี้ไว้: client เก่าละ field ใหม่และทำธุรกรรมตามกฎเดิมได้

ไม่มี Cloud write, commit, push หรือ deployment จากงานนี้ การปล่อย Cloud/web ต้องตรวจ migration history และรุ่น web เป้าหมายแยกต่างหาก

Verdict: ship สำหรับขอบเขต Local ที่ตรวจแล้ว — การซ่อนแยกจากธุรกรรม และเส้นทางคิว/เงิน/ต้นทางยังทำงานตามข้อยืนยัน
