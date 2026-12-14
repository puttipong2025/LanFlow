# แก้บิลที่ผูกเอกสาร — Business Logic / Route scrutiny รอบสิบ

วันที่14ธันวาคม2026 ตรวจเงินส่วนต่างหลายสกุลหลังแก้ซ้ำ การอนุมัติซ้ำ และread-model/Routeที่เกี่ยวข้อง

## ทางแก้ที่เล็กกว่า

ใช้baselineและsigned settlementsเดิมคำนวณtarget-paidแยกบาท/กีบ ไม่เพิ่มการแปลงยอดรวมข้ามสกุลหรือworkflowชดเชยใหม่ หากพฤติกรรมเดิมผ่านการทดสอบให้คงproductioncodeเดิม เพิ่มเฉพาะregressionที่ทดสอบความเสี่ยงทางการเงินจริง

## Call graph ที่ตรวจ

- RubberBillModalสร้างcurrencyPayment → sync/approvalเจ้าของเดิม → private.apply_purchase_cash_difference → currency payload context → income_expense/settlements → frozen cash read models
- publicapproveตรวจdurable resultก่อนpendingrequest และrecheckหลังbranchlockตามรอบเก้า; replayไม่สร้างsettlementซ้ำ
- private.restate_purchase_exportsใช้generatednet_weight/net_rubber_valueผ่านคอลัมน์ต้นทางที่แก้ได้ เก็บactualoutbound/receiptweightและworktotalตามสัญญาเดิม
- reportRouteอ่านbankก่อนevidence, ตรวจsnapshot/supplement และapproveRouteตรวจผลอนุมัติ/error mappingตามcontractเดิม

## Ledger

| ความเสี่ยง / การทดลอง | หลักฐาน / ข้อสรุป |
| --- | --- |
| เปลี่ยนจากกีบเป็นบาทอาจสูญเสียrateหรือคำนวณrefundจากยอดก่อนแก้ผิด | ไล่billPaymentและzero-paymentพบยังคงrate/rateRevision; private.applyใช้frozenbaseline+signedsettlementsแยกcurrency ไม่ใช้netTotalบาทแทนactualkip จึงทดสอบผ่านRPCจริงก่อนพิจารณาแก้ |
| mixedcurrencyอาจชนid/เลขเอกสารจนลงสองสกุลไม่ได้ | Schemaใช้client_temp_id/idempotency_keyที่มีcurrencyเป็นส่วนหนึ่ง และไม่มีuniqueของdisplaynumberอย่างเดียว การทดสอบลงทั้งสองสกุลจะยืนยันเส้นทางจริง ไม่เพิ่มuniqueindexใหม่จากสมมติฐาน |
| Regressionใหม่ |ในsavepointครบสามสินค้า: กีบล้วนที่แก้แล้วจ่ายสุทธิ2,280,000กีบ → mixed1,800บาท+1,200,000กีบ → baht3,800บาท+0กีบ เทียบbaseline+signedsettlementทุกสกุลทุกขั้น ลองapproveคำขอmixedซ้ำแล้วจำนวนsettlementsต้องคงเดิม rollbacksavepointเพื่อไม่กระทบfixtureชุดเดิม |
| Route/API boundary |29กรณีผ่าน รวมfrozenbank, concurrentread, childcash, supplementaryidentity, missingevidence, affectedbranchesและbusiness/permission/lock/weightresponses ไม่พบfailใหม่ |

## Dead Code

ไม่พบฟังก์ชันที่ไม่มีผู้เรียกในcallgraphที่ตรวจ ไม่ลบlegacyowners/wrappersที่ยังเชื่อมระบบเดิม Strict TypeScript unusedimports/locals/parametersผ่าน จึงไม่มีรายการลบ

## ผลตรวจรับ

- SQLฟีเจอร์206assertionsผ่าน รวมmixedcurrency13assertionsใหม่และcontrolsเดิมทั้งสามสินค้า
- Concurrencyผ่าน ไม่มีdeadlock exportconflict445msรวมDocker report/approval/supplementserialization475–572msรวมDocker พร้อมcancel/approvalraceที่ตอบbusinesserrorและไม่เพิ่มsettlements/results
- Route/APIเฉพาะไฟล์29passed; strictunused/types, lint, source-sizeและimport-directionผ่าน
- ไม่มีproductioncode/Route/schemaเปลี่ยนรอบนี้ เพิ่มเฉพาะSQLregressionและเอกสาร ไม่รันfullisolated/regression11ชุด/UI/buildซ้ำ ผลรอบก่อนเป็นหลักฐานเดิม ไม่อ้างว่าเป็นการรันใหม่

คำสั่งหลัก: `node scripts/verify-locked-purchase-corrections.mjs --concurrency`, Playwrightไฟล์`tests/locked-purchase-report-route.spec.ts`, strictTypeScript unused scan, lintและscriptsตรวจsource/import

ทดสอบฐานschema-onlyแยก/syntheticfixturesกับAPIboundary fixtures ไม่มีการติดตั้งLocalหลัก/Cloudหรือdeploy ไม่ใช่benchmarkProductionหรือauthenticatedbrowserครบทั้งเส้นทางเดียวกัน

Verdict: ship ในขอบเขตที่ตรวจ ไม่พบปัญหาเพิ่มเติมจากเส้นทางเงินหลายสกุล/ส่งซ้ำ/Routeที่ตรวจ จึงคงproductioncodeเดิม ขั้นตอนreleaseยังไม่ได้ทำ
