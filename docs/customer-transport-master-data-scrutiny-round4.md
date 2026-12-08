# Master data — Business Logic/Route scrutiny round 4, 2026-12-08

เป้าหมาย: ข้อผิดพลาดในการอ่านรายชื่อต้องไม่แสดงเหมือนไม่มีข้อมูลหรือทำให้ผู้ใช้เข้าใจว่าข้อมูลเก่าเป็นข้อมูลล่าสุด ตรวจในขอบเขตลูกค้า/ขนส่งและพนักงานเดิม

## แนวทางที่เล็กที่สุด

ใช้ isError/isFetching/refetch ของ React Query เดิม ไม่เพิ่ม request wrapper, retry policy, cache หรือ endpoint ใหม่ เพิ่ม MasterReadError ร่วมสองหน้า ข้อความไทยไม่แสดง diagnostics ดิบ และปุ่มลองโหลดใหม่ปิดเมื่อกำลังโหลดหรือ offline

## Findings ที่แก้แล้ว

1. **โหลดรายชื่อล้มเหลวแสดงเป็นตารางไม่มีข้อมูล** — useCustomers/useTransportStaffs รับ error จาก readAllSupabaseRows แล้วโมดูลไม่ใช้ error state หลัง query จบ customers/staffs fallback เป็น [] จึงเข้า empty-state จริง เพิ่มการส่งต่อสถานะและแสดง alert พร้อม refetch และแสดง empty-state เฉพาะเมื่อ query ไม่ error (src/hooks/useCustomers.ts:11, src/hooks/useTransportStaffs.ts:101, src/components/CustomersModule.tsx:111,342, src/components/TransportModule.tsx:78,251)
2. **Background refresh ล้มเหลวแต่แสดง cache โดยไม่เตือน** — React Query คงข้อมูลเดิมตามปกติ แต่โมดูลไม่มีข้อความให้ทราบ แสดงคำเตือนว่าข้อมูลอาจยังไม่ล่าสุดและปุ่มอ่านใหม่โดยยังคงข้อมูล/ฟอร์มอยู่ ไม่แทนทั้งโมดูลด้วย error screen (src/components/master-data/MasterReadError.tsx:1)

## Dead code

Strict TypeScript noUnusedLocals/noUnusedParameters ผ่าน ไม่พบ unused function/variable/import เพิ่มในขอบเขตนี้ ตรวจ call sites ของ exported helpers และ hook แล้วไม่ลบโค้ดที่ยังมีผู้เรียก

## End-to-end trace

- Read: from/select/order/range → readAllSupabaseRows throws when error → React Query isError + cached data → modules → MasterReadError; refetch สำเร็จจึงลบ alert และแสดงรายชื่อปัจจุบัน Hook เพิ่มเฉพาะการเปิดเผยสถานะเดิม ไม่เปลี่ยน query key/data contract ให้ผู้เรียกอื่น
- Delete/move: row capability → confirmation/submission guards → guarded RPC → masterError/masterResult → invalidation → lifetime-aware result UI ตรวจ source และ regression ทั้ง normal/error paths ไม่พบปัญหาใหม่ที่พิสูจน์ได้ในส่วนนี้
- Permission Route: requireSystemManager → bounded UTF8/UUID/boolean → set_master_data_access → strict acknowledgement/no-store/safe response เดิม ตรวจผ่านชุด isolated/HTTP ไม่มี Route หรือ DB เปลี่ยนรอบนี้
- ไม่พบ performance bottleneck ที่พิสูจน์ได้ในขอบเขตตรวจ จึงไม่เปลี่ยน paging/sorting/retry behavior

## Repro / differential / ledger

| Run | ผลและข้อสรุป |
| --- | --- |
| E1 unused-before | strict unused exit0 |
| E2 initial browser503 probes | ค้าง loading ใน assertion5s: PostgREST retry503เองด้วยbackoff1/2/4s จึงยังไม่ถึง completed error ไม่ใช้ผลนี้เป็นหลักฐาน swallowed error |
| E3 Inspector before | actual CustomersModule รับ completed queryerror rows0/loading=false/isError=true แต่ renderข้อความไม่พบข้อมูล ยืนยันเส้นทางล้มเหลวแบบ deterministic |
| E4 Inspector after | inputเดิมมี MasterReadError และไม่มี false empty-state |
| E5 definitive browser403 | 4/4ผ่าน: initial failure/retry และ cached-refresh failure/retry ทั้งสองประเภท ข้อมูลcacheไม่หาย ไม่มีPOST และไม่แสดง diagnostics ดิบ |

สมมติฐานที่หักล้าง: helperกลืนerror (helperthrowและqueryisError=true), มีเฉพาะ initial error (cached-refreshต้องแสดงคำเตือนด้วย), มี error UI เดิมซ่อนอยู่ (sourceไม่มีและalertก่อนแก้เป็นเพียงNext route announcer) Detailed diagnostics/ledger อยู่ignored output/master-data/scrutiny-round4/ ไม่มีdebug instrumentationในproduct source

## Verification

- Browser/HTTP31ผ่าน รวม4regressionใหม่ของinitial/cachedread failureและrefetch ทั้งสองประเภท
- npm run verify exit0: isolated2,255passed/2existing skips, lint/types/source-size/import-direction/auth-outage/production build/SW/bundle ผ่าน
- Strictunused compiler exit0 ไม่มีdiagnostics และ git diff --check ผ่าน
- ไม่เพิ่มmigration/schema ไม่resetDB/รันSQLซ้ำเพราะเปลี่ยนเฉพาะการส่งต่อquerystateและUI ไม่เขียนLocalหลัก/Cloud ไม่commit/push/deploy

Verdict: ship (isolated verification) — read errorsมีUIแยกจากempty/cacheและretryกู้ได้ Regression/buildผ่าน
