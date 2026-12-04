# Telegram scrutiny — 2026-12-04

## Intent และทางเลือกที่เล็กที่สุด

ส่งเตือนเงินต่ำจากข้อมูลพร้อมและเกณฑ์กลุ่มร่วม โดยไม่รายงานว่าส่งสำเร็จก่อน Telegram ยืนยัน และไม่เปิดเผย credentials ผ่านสถานะผิดพลาด ใช้ scheduler/claim/retry เดิมและตรวจขอบเขตข้อมูลแทนการเพิ่มระบบส่งชุดใหม่

## เส้นทางที่ตรวจ

- UI → config GET/PUT → requireSystemManager → manager RPC → Vault/settings
- UI ทดสอบ → test POST → service-role credentials → sendMessage → ตรวจ acknowledgment
- Cron → dispatch secret → atomic claim → cash RPC → map/format → credentials → sendMessage → complete → retry/latest status → config GET
- SQL cash RPC → active location/group → ready current snapshot → numeric metric → strict lower-than comparison

## สมมติฐานเรียงตามหลักฐาน

1. ตัวส่งตามรอบตรวจเพียง HTTP status จึงยอมรับ body ที่ไม่ยืนยันการส่ง
2. ตัวแปลง Number ยอมรับ null/ว่าง/boolean จึงสร้างยอดเงินที่ไม่มีในผลอ่าน
3. ข้อความ exception จาก transport ถูกเก็บโดยไม่จำกัดเป็นรหัสที่ปลอดภัย
4. credentials ถูก cast แทน runtime validation จึงมี URL จาก Token ผิดชนิดได้
5. อาจเกิดจาก formatter/DB completion แทนขอบเขตข้างต้น ตรวจด้วย formatter จริงและดัก args ก่อนเข้า DB

## Experiment ledger

| Run | การทดลอง | ผลก่อนแก้ | ข้อสรุป |
| --- | --- | --- | --- |
| R1 | `telegram-cash-alerts.spec.ts` ผ่านตัวส่งจริงใน VM, formatter จริง, mock เฉพาะ RPC/network | 13 cases: 8 fail / 5 pass | ทำซ้ำได้สำหรับ HTTP 200 ที่ไม่ยืนยัน, raw error, metric ผิดชนิด และ credentials ผิดชนิด |
| R2 | Attach Node Inspector ไป VM; breakpoint ที่ sendMessages ก่อนตรวจ response | HTTP ok=true/status=200 → complete(sent) → Route 200 แม้ body ok=false | ยืนยัน fail path อยู่ก่อนการตรวจ body; ไม่ใช่ formatter หรือ DB แก้ outcome |
| R3 | หักล้างโดยสลับทีละค่า: valid acknowledgment, HTTP 401, numeric string ถูกต้อง | 3/3 pass ก่อนแก้ | เครือข่ายล้มเหลวถูกตรวจอยู่แล้ว, numeric string ที่ถูกต้องต้องใช้ต่อได้; ปัญหาอยู่ที่ input/response validation |
| R4 | TypeScript strict unused ทั้ง source/test และ rg call sites | พบ helper signedInSuperAdmin และ superAdminId ไม่ถูกใช้ | ลบ helper และค่าตั้งระดับไฟล์ที่มีผู้ใช้เพียง helper นั้น; คง publishableKey ที่อยู่ใน test scope ของตนเอง |
| R5 | แก้ boundary validation / safe failure codes แล้วทดสอบซ้ำพร้อม Route regression เดิม | 41/41 pass | กรณีที่ fail ใน R1 กลับมาผ่าน โดย valid acknowledgment / numeric string / empty alerts ยังทำงาน |
| R6 | เพิ่ม method/secret guard และ config GET/PUT/test POST auth 401/403/503 ก่อน parse/side effect | 53/53 pass | ปฏิเสธก่อน claim/read credentials และรักษา auth response ถูกต้อง |
| R7 | ตรวจ Edge ด้วย TypeScript strict + unused โดยใช้ชนิด Supabase จริงและ declaration ของ Deno runtime | 0 diagnostics | ครอบคลุม Edge ที่ tsconfig หลัก exclude ไว้ |

## สิ่งที่แก้

- **Major: ยืนยันผลส่ง** — `supabase/functions/telegram-badge-dispatch/index.ts:71` อ่านผล JSON และต้องเป็น `ok=true` พร้อม positive safe-integer `message_id` ก่อน complete(sent) กรณีไม่ยืนยันกลับ failed เพื่อให้ retry เดิมทำงาน
- **Major: ปกปิดความลับใน failure status** — `DispatchError` และ catch ที่ `supabase/functions/telegram-badge-dispatch/index.ts:145` เก็บเฉพาะรหัสที่สร้างภายใน ข้อความ exception ภายนอกใช้รหัสทั่วไป ไม่เก็บ URL/Token หรือรายละเอียดดิบ
- **Input integrity** — `cashMetric()` และ row validation ปฏิเสธ null/ว่าง/boolean/ค่าที่ไม่ใช่ตัวเลขจำกัด/เวลาผิดรูปแบบ แทนการแปลงเป็นยอด 0/1 หรือบันทึก no-items ผิด
- **Credential integrity** — ตรวจ Token/Chat ID เป็น string ไม่ว่างและ trim ก่อน fetch; การไม่มีหรือผิดชนิดกลับ failed โดยไม่เรียก Telegram
- **Dead Code** — ลบ `signedInSuperAdmin`, `superAdminId`, `password` และ `publishableKey` ระดับไฟล์ที่เหลือผู้ใช้เพียง helper ที่ตายแล้วใน `tests/telegram-badge/telegram-badge-digest.spec.ts` คง imports/functions ที่ยังใช้จริง ไม่พบตัวแปร/import ที่ไม่ใช้เพิ่มใน Business Logic/Route ที่ตรวจ

## ขอบเขตผลลัพธ์

Next config/test Route มี auth gate, validation และ error boundary ที่ทดสอบผ่าน จึงไม่แก้สัญญา Route โดยไม่มีบั๊กที่ทำซ้ำได้ SQL/scheduler/หน้าตั้งค่าไม่ได้เปลี่ยนใน scrutiny รอบนี้ ไม่มีการเพิ่มระบบส่งใหม่ และไม่มีการส่งข้อความหรือ deploy จริง

## ข้อจำกัดการตรวจเดิม

รอบ implementation ก่อนหน้านี้ SQL ที่เกี่ยวข้อง 53 assertions ผ่าน แต่ SQL รวม 106 ไฟล์มี failure ใน 8 ไฟล์นอก Telegram ตาม `docs/telegram-simplification-design.md` การตรวจครั้งนี้ไม่ใช้ผลนั้นอ้างว่าชุดรวมสะอาด และไม่ deploy Cloud หรือส่งข้อความจริง


## ผลตรวจปิดรอบ

- Telegram regression 53/53; lint, typecheck และ source-size ผ่าน
- Strict unused: Telegram 0 diagnostics; workspace อื่นมี 1 diagnostic ซึ่งอยู่นอกขอบเขตการแก้ ไม่ได้อ้างว่าสแกนทั้ง workspace สะอาด
- Edge strict types/unused 0 diagnostics; diff whitespace ผ่าน
- อัปเดตโน้ต `50_Wiki/LanFlow/LanFlow_Telegram_Cash_Alerts.md` และ `40_Brain/LanFlow_Core_Brain.md` ผ่าน atomic helper พร้อมตรวจ SHA-256
- Verdict: fix-then-ship สำหรับ rollout ทั้งระบบ เพราะ SQL รวม 8 ไฟล์จากรอบ implementation ยังไม่ผ่าน ส่วนบั๊ก Telegram ที่ทำซ้ำในรอบนี้แก้และผ่าน regression แล้ว
