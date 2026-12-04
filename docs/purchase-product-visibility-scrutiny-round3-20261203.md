# Business Logic / Route scrutiny รอบ 3 — 2026-12-03

เป้าหมาย: ตรวจการแสดง UI สินค้าและเส้นทางสิทธิ์/ตัวนับ/แคช/คิวที่เกี่ยวข้องต่อจากรอบก่อน โดยแก้เฉพาะปัญหาที่พิสูจน์ได้ ทางเลือกที่เล็กที่สุดในรอบนี้คือคง source เดิม เพราะไม่พบกรณีเสียเพิ่มเติมจากการตรวจและการทดสอบที่ระบุด้านล่าง

## Dead code

Strict TypeScript `--noUnusedLocals --noUnusedParameters` และ lint ผ่าน สแกน identifiers ทั้ง 555 source files พร้อม runtime exports 430 รายการใน 125 โมดูลที่เกี่ยวข้อง ไม่พบ single-identifier candidate ตรวจผู้เรียกของ visibility/cache/command helpers แล้วไม่พบฟังก์ชัน ตัวแปร หรือ import ที่ยืนยันให้ลบได้

ขอบเขตนี้เป็นการตรวจ source และผู้เรียกใน repository ไม่ใช่คำยืนยันว่าไม่มี dead code ทุกชนิดในระบบ Framework entry points, SQL triggers และ RPC ยังต้องคงไว้ตามเส้นทางใช้งาน

## เส้นทางที่ตรวจ

| ขอบเขต | หลักฐานจาก source และผลตรวจ |
| --- | --- |
| สิทธิ์ค่าตั้ง | `src/app/api/lanflow/admin/locations/[locationId]/purchase-ui/route.ts:12` → `requireSystemManager` → GET/PATCH validation; bound/UTF-8 checks ก่อน RPC และ public error responses ผ่าน regression |
| บันทึกชนกัน/เขียนตรง | `supabase/migrations/20261203010000_purchase_product_ui_visibility.sql:26` ตรวจ active/manager และ expected revision ใน transaction; trigger ที่บรรทัด 10 ป้องกันเขียน field ใหม่ข้าม RPC ตรวจจาก migration รอบนี้ ไม่ได้รัน SQL หรือเปลี่ยนฐานข้อมูลเพิ่ม |
| ตัวนับหลายสาขา | `src/hooks/usePurchasePendingApprovalCounts.ts:7` ตรวจจำนวนเต็มปลอดภัย ยอดรวม และ branch detail; `src/lib/lanflow/purchase-ui.ts:14` กรองเฉพาะจำนวนที่แสดง ข้อมูล legacy ที่ไม่พอแยกรายสาขาคงเป็น unknown แทนสร้างยอด 0 |
| แคช | `src/lib/lanflow/purchase-ui-cache.ts:14` เลือก receipt ที่ parse ผ่านและตรง revision key โดยแยกบัญชี/สาขา; corrupt key ไม่บังข้อมูลที่ดี Regression แคชเก่า/ใหม่และขอบเขตบัญชีผ่าน |
| เปิดต้นทาง | `src/components/LanFlowApp.tsx:606` เปลี่ยนสาขา/หน้า/เอกสารภายใน leave callback เดียว Regression Cancel/Confirm, actual bonus caller และ offline cross-branch ยังคงผ่าน |
| ยืนยันคิว/ลบ receipt | `src/lib/rubber-bills/complete-command.ts:20` เปรียบเทียบ immutable event ปัจจุบันก่อนลบคิวและเขียน tombstone ใน IndexedDB transaction เดียว; tests ของ replaced command/receipt/queue recovery ผ่าน |
| แยกค่าซ่อนจากธุรกรรม | ตรวจ references ของ `purchaseUi`, `show_rubber_ui`, `show_cassava_ui` ใน business Routes และ shared queue: ไม่มีการเพิ่ม visibility เป็นเงื่อนไขปฏิเสธคิวหรือกรองยอดเงินใน scope นี้ |

## ผลทดสอบรอบนี้

- Regression 218 tests ผ่าน: settings/cache/source navigation, Route, command context, feed, central queue, receipt IndexedDB และ sync recovery
- Probe ตัวนับ 4 tests ผ่าน: valid/legacy response, malformed/unsafe counts, สาขานอกขอบเขต/ผลรวมไม่ตรง และ upstream error ไม่ถูกเปลี่ยนเป็นยอดว่าง
- Strict-unused TypeScript และ lint ผ่าน
- หลักฐาน: `output/purchase-ui-scrutiny-round3-20261203/{reference-scan.json,strict-unused.log,lint.log,regressions.log,counts-probes.log}`

ไม่พบ bug/ช่องโหว่/คอขวดใหม่ที่ยืนยันได้ในขอบเขตที่ตรวจ จึงไม่แก้ product source และไม่ลบ declaration จากการคาดเดา รอบนี้ไม่รัน full build หรือ load test ซ้ำ เพราะ source ไม่เปลี่ยน และไม่อ้างว่าตรวจประสิทธิภาพ Production ครบแล้ว ไม่มีการเขียน application Local/Cloud, commit, push หรือ deployment ผลตรวจปกตินี้เก็บใน repository โดยไม่เพิ่มนโยบายหรือสัญญาใหม่ลง vault

Verdict: ship สำหรับขอบเขตที่ตรวจ — สิทธิ์ ตัวนับ แคช และการยืนยันคิวยังผ่านเส้นทางและ regression ที่ตรวจรอบนี้
