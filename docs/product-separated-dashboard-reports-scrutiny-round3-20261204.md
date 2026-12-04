# Scrutiny รอบ3 — Report scope and pagination state

ตรวจ2026-12-04 Asia/Bangkok ขอบเขต: Business Logicรายงาน/การสลับสาขาและสัญญาRouteที่ต่อกับDashboard/alert/report งานก่อนหน้า ไม่อ้างว่าตรวจทุกmoduleของrepository

## Finding และการแก้

P2: `src/components/reports/ReportsModule.tsx` ล้างreports/deletionsเมื่อเปลี่ยนสาขาหรือview แต่ไม่ล้างhasMore/cursor หากสาขาใหม่โหลดล้มเหลว ปุ่มโหลดเพิ่มของสาขาเก่ายังอยู่และยิงcursorเก่ากับlocationใหม่ Routeปฏิเสธตามscopeอย่างถูกต้องแต่UIติดerrorซ้ำ แก้resethasMore/cursorทั้งcurrent/deletionsในeffectเดิม4บรรทัด ไม่เพิ่มrequest/cacheversionหรือเปลี่ยนAPI/สิทธิ์

ทางเลือกที่เล็กที่สุดคือresetstateที่เป็นของรายการพร้อมรายการเดิม ไม่remountทั้งmoduleหรือยกเลิกmutationที่อาจcommitแล้ว

## Experiment ledger

- ก่อนแก้ browserrepro: Aมีรายงานหลายหน้า→สลับB→Bตอบ503→headingและรายการเป็นBแล้วแต่ปุ่มโหลดเพิ่มยังอยู่ expected0/received1
- สมมติฐานตามลำดับ: statecursorค้าง, responseAตอบช้าทับB, APIสิทธิ์Bผิด ผลreproแสดงheadingBและไม่มีrowA; sourceมีabort+locationId guardสำหรับผลlist จึงไม่ใช่Aresponseทับ การทำBโหลดสำเร็จหลังretryเป็นcontrolของAPI/recovery
- หลังแก้ browser2กรณีผ่านแยกcurrent/deletions: ปุ่มเก่าหายและrowAไม่ค้าง เมื่อBกลับมา200 refreshต่อได้
- Focused45testsผ่าน: transport/authorization/precision/locksignal/presentation/immediate-mutation regressionsเดิม
- strictunused/typecheck/lint/source-size/import-directionผ่าน ไม่มีimport/function/localunusedเพิ่มที่ยืนยันให้ลบ ไม่ลบcodeที่ยังมีcaller

## ขอบเขตส่งมอบ

หลักฐานignored `output/product-separated-dashboard-reports-20261203/round3-*` ทดสอบbrowserบนdedicatedฐานและapp3007 ไม่เขียนข้อมูลทดสอบบนapplication Local ไม่เปลี่ยนRoute/SQL/schema/สูตรเงิน ไม่มีCloudwrite/commit/push/deploy ไม่รันfullbuild/fullSQLซ้ำสำหรับstate reset4บรรทัด

Verdict: ผ่านในขอบเขตที่ตรวจ หลังแก้paginationstateข้ามสาขา ไม่มีblockerค้างจากreproรอบนี้
