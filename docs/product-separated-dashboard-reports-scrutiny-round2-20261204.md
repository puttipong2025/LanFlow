# Scrutiny รอบ2 — Business Logic / Report Routes

วันที่2026-12-04 Asia/Bangkok ขอบเขตต่อจากรอบแรก: cursorรายงาน/ประวัติลบ สัญญาerrorล็อกนับเงิน และstock report projection ไม่มีการขยายไปเปลี่ยนสูตร/สิทธิ์/SQL schema

## Intent และทางเลือกที่เล็กที่สุด

รักษารายการครบทุกหน้าและส่งbusiness errorให้UIตอบสนองถูก โดยใช้isIsoTimestampและcashCountLockResponseเดิม ไม่มีcursorversionใหม่ ไม่มีการเปลี่ยนลำดับ/จำนวนต่อหน้า และไม่เพิ่มระบบerrorอีกชุด

## ข้อค้นพบที่แก้

1. `reports/route.ts:decodeCursor` ใช้Date.toISOString ทำเวลาPostgreSQL6หลักเหลือ3หลัก เช่น.123456เป็น.123 ก่อนนำไปkeyset filter จึงข้ามรายการ.123400ที่ควรอยู่หน้าถัดไปทั้งcurrentและdeletions แก้ตรวจISO/calendarด้วยhelperเดิมและเก็บค่าcursorเดิมทั้ง6หลัก ยังรับcursor3หลักเก่าได้
2. `reportCreateErrorResponse` เรียกreportErrorResponseแล้วหยิบเฉพาะstatusมาสร้างbodyใหม่ จึงทำerrorCode CASH_COUNT_OVERDUE_LOCKEDหาย UI authFetchฟังcodeนี้เพื่อrefresh lockทันที แก้คืนcashCountLockResponseเดิมโดยตรง คง409/ข้อความ/no-store และไม่สร้างรายงานซ้ำ
3. Dead Code: stockIncome/stockRubberResultมี.thenห่อdata/error:nullซึ่งไม่มีใครอ่านerrorทั้งสองจุด helpersข้างในthrowเมื่อqueryพังอยู่แล้ว ลบenvelope/null fallback/type assertionsซ้ำและอ่านarrayโดยตรง ไม่เปลี่ยนรายการ/ยอดสต็อก ลบตัวแปรtimestampและการnormalizeที่เป็นต้นเหตุcursorพร้อมกัน

## Reproduce → trace → falsify → ledger

| ทดลอง | หลักฐาน |
| --- | --- |
| strictunused baseline | ไม่พบimport/localunusedเพิ่ม จากtsc ไม่ลบexportที่ยังมีcaller |
| regressionsก่อนแก้ | 7ล้มเหลว/3controlผ่าน: microsecond pages2, invalidcalendar/nonISO4, cashlocksignal1; cursor3หลักเก่าและordinary409ยังผ่าน |
| readonly PostgreSQL CTE | next rowsที่เวลาต่ำกว่า.123456มี2แถว แต่ต่ำกว่า.123มี1แถว ยืนยันผลskipจากDBcomparisonจริงโดยไม่เขียนข้อมูล |
| fail path cursor | response.nextCursor→decode Date.parse/toISOString→PostgREST.or→query keyset→แถวหายก่อนUI ไม่เกี่ยวกับmerge/dedupeในclient |
| fail path lock | create RPCerror→reportCreateErrorResponse→reportErrorResponseได้409พร้อมcode→wrapperคงstatusแต่ทิ้งcode→authFetchไม่dispatchlockchanged Control directreportErrorResponseคงcode จึงหักล้างว่าปัญหาอยู่cashCountLockResponse |
| หลังแก้ | targeted26ผ่าน รวม10กรณีใหม่และroutetransport/presentationเดิม |

## Verification

- isolated full1845ผ่าน/2existing live-OCR skips
- strictunused/typecheck/lint/source-size/import-directionผ่าน
- Application Localอ่านรายงานเดิม6ฉบับHTTP200 ไม่มีการสร้างหรือลบบนฐานLocal
- Authenticated APIจริงบนdedicated testฐาน:52reportsและ52deletion auditsเวลาห่างกัน1microsecond แบ่ง50+2ครบ52ไม่ซ้ำ ทั้งcurrent/deletionsผ่าน
- Browser2กรณีผ่าน รวมAPI pagination52แถวและmixed report/stock/Preview/PDF/Print/1,001รายการ
- Report BatchและCore Brainอัปเดตด้วยatomicCAS อ่านกลับSHAตรงกันและauditไม่มีissueเพิ่ม ปิดเฉพาะtest app3007 ไม่ปิดapplication Local3000

Verdict: ผ่านในขอบเขตรอบนี้ หลังแก้cursorprecisionและcash-locksignal ไม่พบblockerค้างจากเส้นทางที่ตรวจ

Raw evidenceอยู่ignored `output/product-separated-dashboard-reports-20261203/round2-*` ไม่พิมพ์credentials ไม่applySQL/Cloud ไม่มีcommit/push/deploy ไม่รันfull SQLหรือbuildซ้ำเพราะไม่มีschemaหรือbuildconfigเปลี่ยน
