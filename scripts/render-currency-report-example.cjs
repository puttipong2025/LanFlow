// Exercise the production searchable A4 report with synthetic two-currency rows.
const fs = require('node:fs');
const path = require('node:path');
const Module = require('node:module');
const ts = require('typescript');
const originalResolve = Module._resolveFilename;
Module._resolveFilename = function (name, parent, ...rest) {
  return originalResolve.call(this, name.startsWith('@/') ? path.resolve('src', name.slice(2)) : name, parent, ...rest);
};
require.extensions['.ts'] = (module, filename) => module._compile(ts.transpileModule(fs.readFileSync(filename, 'utf8'), {
  compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2020, esModuleInterop: true },
}).outputText, filename);
global.fetch = async url => new Response(fs.readFileSync(path.resolve('public', String(url).split('?')[0].replace(/^\//, ''))));
const { createReportPdfFile } = require('../src/lib/reports/report-pdf.ts');
const { createCashCountPdf } = require('../src/lib/cash-count-pdf.ts');
async function main() {
  const rows = Array.from({ length: 65 }, (_, index) => ({ date: '2026-12-04', number: `DEMO-${String(index + 1).padStart(3, '0')}`,
    type: 'expense', title: index % 7 === 0 ? 'รายการตัวอย่างรายละเอียดขนส่งสินค้าระหว่างสาขาที่ยาวสำหรับตรวจการตัดบรรทัดและขึ้นหน้าใหม่' : 'จ่ายผสมตัวอย่าง',
    amount: 10000, incomeBaht: 0, expenseBaht: index === 64 ? 999999999.99 : 4000, incomeKip: index % 9 === 0 ? 9525000 : 0,
    expenseKip: index === 64 ? 999999999999 : 3600000 }));
  rows.unshift({ date: '2026-12-03', number: 'DEMO-PREVIOUS', type: 'income', title: 'ยอดยกมา', amount: 5000, isOpeningBalance: true,
    incomeBaht: 5000, expenseBaht: 0, incomeKip: 6000000, expenseKip: 0 });
  const file = await createReportPdfFile({ report: { id: 'demo', reportNo: 'DEMO-THB-LAK', locationId: 'demo', locationName: 'สาขาตัวอย่าง',
    cutoffAt: '2026-12-04T09:00:00Z', createdByName: 'ผู้ทดสอบ', createdAt: '2026-12-04T09:00:00Z', itemCount: 65 },
    rubberBills: [], incomeExpense: rows, stock: [], stockBalances: [], timePayroll: [], bankTransfers: [] }, new AbortController().signal);
  const output = path.resolve('output/pdf/currency-report-example.pdf');
  fs.mkdirSync(path.dirname(output), { recursive: true });
  fs.writeFileSync(output, Buffer.from(await file.arrayBuffer()));
  const cashCount = await createCashCountPdf({ locationName: 'สาขาตัวอย่าง', reportNo: 'DEMO-COUNT-THB-LAK', cutoffAt: '2026-12-04T09:00:00Z', createdAt: '2026-12-04T09:10:00Z',
    actualCounts: { '1000': 4, kip_100000: 36 }, actualTotal: 4000, countedTotal: 4000, accountBalance: 0, systemBalance: 4000, differenceTotal: 0,
    hasBankAccount: false, bankAccounts: [], systemBalanceKip: 3600000, actualTotalKip: 3600000, differenceTotalKip: 0, createdByName: 'ผู้นับตัวอย่าง', checkedByName: null }, new AbortController().signal);
  fs.writeFileSync(path.resolve('output/pdf/currency-cash-count-example.pdf'), Buffer.from(await cashCount.arrayBuffer()));
  console.log(JSON.stringify({ output, bytes: file.size, businessRows: 65 }));
}
main().catch(error => { console.error(error); process.exit(1); });
