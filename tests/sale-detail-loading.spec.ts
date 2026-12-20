import { expect, test } from "@playwright/test";
import { readFileSync } from "node:fs";
import { runInNewContext } from "node:vm";
import ts from "typescript";
import { parseSaleDetailResponse } from "../src/lib/income-expense/sale-detail-response";

const id = "71000000-0000-4000-8000-000000000022";
const transaction = { id, locationId: "71000000-0000-4000-8000-000000000021", billOption: "บิลขาย",
  title: "ยอดเดิม", cost: 50, revisionNo: 1, number: "OLD", txDate: "2026-12-19", createdByName: "คนเดิม" };
const valid = { title: "บิลขาย", cost: 100, serverBillNo: "SALE-1", txDate: "2026-12-20",
  createdByName: "พนักงาน", revisionNo: 2, reportLockNo: null, saleLineCount: 1,
  saleLines: [{ id, incomeSaleItemId: id, stockProductId: id, title: "สินค้า", quantity: 2, unitPrice: 50, lineTotal: 100, sequenceNo: 1 }] };

function loader(response: Response, row: typeof transaction & { saleLines?: typeof valid.saleLines } = transaction) {
  const source = readFileSync("src/components/income-expense/IncomeExpenseModule.tsx", "utf8");
  const handler = source.slice(source.indexOf("  async function loadSaleBillDetails("), source.indexOf("  async function openSaleDetails("));
  const context = { authFetch: async () => response, parseSaleDetailResponse, Error };
  runInNewContext(ts.transpileModule(`${handler}\nglobalThis.load = loadSaleBillDetails;`, {
    compilerOptions: { target: ts.ScriptTarget.ES2022 },
  }).outputText, context);
  return (context as typeof context & { load: (row: typeof transaction) => Promise<Record<string, unknown>> }).load(row);
}

test("valid sale detail replaces the summary with its canonical lines and total", async () => {
  const result = await loader(Response.json(valid));
  expect(result.cost).toBe(100);
  expect(result.saleLines).toEqual(valid.saleLines);
  expect(result.revisionNo).toBe(2);
});

for (const [name, response] of [
  ["empty JSON", () => Response.json({})],
  ["null JSON", () => Response.json(null)],
  ["array JSON", () => Response.json([])],
  ["HTML with HTTP 200", () => new Response("<html>unavailable</html>")],
  ["missing lines", () => Response.json({ ...valid, saleLines: undefined })],
  ["inconsistent total", () => Response.json({ ...valid, cost: 101 })],
  ["invalid quantity", () => Response.json({ ...valid, saleLines: [{ ...valid.saleLines[0], quantity: 0 }] })],
  ["inconsistent line count", () => Response.json({ ...valid, saleLineCount: 2 })],
  ["zero revision", () => Response.json({ ...valid, revisionNo: 0 })],
  ["invalid payment", () => Response.json({ ...valid, currencyPayment: {} })],
] as const) test(`sale edit rejects ${name} before opening a partial form`, async () => {
  let error: unknown;
  try { await loader(response()); } catch (cause) { error = cause; }
  expect(error).toBeInstanceOf(Error);
  expect((error as Error).message).toContain("รูปแบบ");
});

test("a null failure body produces the public load error instead of a TypeError", async () => {
  let error: unknown;
  try { await loader(Response.json(null, { status: 503 })); } catch (cause) { error = cause; }
  expect((error as Error).message).toBe("โหลดรายการบิลขายไม่สำเร็จ");
});

test("a sale with already loaded canonical lines retains the immediate path", async () => {
  const row = { ...transaction, ...valid };
  expect(await loader(Response.json({}), row)).toBe(row);
});

test("an ordinary income entry retains the immediate path without sale-detail parsing", async () => {
  const row = { ...transaction, billOption: "รายรับ" };
  expect(await loader(Response.json({}), row)).toBe(row);
});
