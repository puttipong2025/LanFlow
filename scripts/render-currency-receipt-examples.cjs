// Render the production receipt templates with synthetic data, never business rows.
const fs = require('node:fs');
const path = require('node:path');
const Module = require('node:module');
const ts = require('typescript');
const { chromium } = require('playwright');
const originalResolve = Module._resolveFilename;
Module._resolveFilename = function (name, parent, ...rest) {
  return originalResolve.call(this, name.startsWith('@/') ? path.resolve('src', name.slice(2)) : name, parent, ...rest);
};
require.extensions['.ts'] = (module, filename) => module._compile(ts.transpileModule(fs.readFileSync(filename, 'utf8'), {
  compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2020 },
}).outputText, filename);
const { billPayment, directPayment } = require('../src/lib/currency/payment.ts');
const { renderGeneralReceiptHtml } = require('../src/lib/income-expense/receipt.ts');
const { renderSaleReceiptHtml } = require('../src/lib/income-expense/sale-receipt.ts');
const { renderRubberBillReceiptHtml } = require('../src/components/rubber-bills/bill-display.ts');

async function main() {
  const out = path.resolve('output/pdf/currency-receipts');
  fs.mkdirSync(out, { recursive: true });
  const fonts = ['Regular', 'Bold'].map(weight => `@font-face{font-family:'Noto Sans Thai';font-style:normal;font-weight:${weight === 'Bold' ? 700 : 400};src:url(data:font/ttf;base64,${fs.readFileSync(`public/fonts/NotoSansThai-${weight}.ttf`).toString('base64')})}`).join('');
  const browser = await chromium.launch({ headless: true });
  try {
    const page = await browser.newPage({ viewport: { width: 320, height: 1000 } });
    const files = [];
    for (const kind of ['expense', 'income', 'sale', 'purchase']) for (const mode of ['baht', 'kip', 'mixed']) {
      const payment = kind === 'sale' || kind === 'purchase'
        ? billPayment(mode, 10000, 4000, 600)
        : directPayment(mode, mode === 'kip' ? 0 : mode === 'mixed' ? 4000 : 10000, mode === 'baht' ? 0 : mode === 'mixed' ? 3600000 : 6000000, 600);
      let html;
      if (kind === 'purchase') html = renderRubberBillReceiptHtml({
        receiptKind: 'synced', referenceLabel: 'เลขที่บิล', referenceNo: 'DEMO-RB-0001',
        billDate: '04/12/2569', customerName: 'ลูกค้าตัวอย่าง', approvalLabel: 'ไม่ต้องอนุมัติ', hasZeroPrice: false,
        weighItems: [{ label: 'ชั่ง 1', inWeight: 1200, outWeight: 200, netWeight: 1000, price: 10, lineTotal: 10000 }],
        deductions: [], totalWeight: 1000, deductWeight: 0, netWeight: 1000, rubberValue: 10000,
        averagePrice: 10, deductionTotal: 0, netTotal: 10000, netTotalText: 'หนึ่งหมื่นบาทถ้วน', currencyPayment: payment,
      });
      else if (kind === 'sale') html = renderSaleReceiptHtml({
        branchName: 'สาขาตัวอย่าง', referenceNo: 'DEMO-SALE-0001', txDateText: '04 ธ.ค. 2569', createdByName: 'ผู้บันทึกตัวอย่าง',
        lines: [{ title: 'น้ำกรดเกษตร 20 ลิตร', quantity: 20, unitPrice: 250, total: 5000 },
          { title: 'กระสอบบรรจุสินค้า', quantity: 250, unitPrice: 20, total: 5000 }], total: 10000, currencyPayment: payment,
      });
      else html = renderGeneralReceiptHtml({
        billOption: kind === 'income' ? 'รายรับ' : 'ค่าใช้จ่าย', type: kind, title: kind === 'income' ? 'รับคืนเงินสำรองจ่าย' : 'ค่าขนส่งสินค้ารอบบ่าย',
        recordStatus: 'active', syncStatus: 'synced', serverBillNo: kind === 'income' ? 'DEMO-IN-0001' : 'DEMO-OUT-0001',
        txDate: '2026-12-04', createdByName: 'ผู้บันทึกตัวอย่าง', cost: 10000, currencyPayment: payment,
      }, { name: 'สาขาตัวอย่าง' });
      html = html.replace('</head>', `<style>${fonts}body{font-family:'Noto Sans Thai',sans-serif}.stamp-space{height:15mm}</style></head>`);
      fs.writeFileSync(path.join(out, `${kind}-${mode}.html`), html);
      await page.setContent(html);
      await page.evaluate(() => document.fonts.ready);
      const text = await page.locator('body').innerText();
      if (mode !== 'baht' && !text.includes('กีบ')) throw new Error('Kip amount missing');
      if (mode === 'mixed' && (!text.includes('3,600,000') || !text.includes('4,000.00'))) throw new Error('Mixed amount mismatch');
      const height = await page.evaluate(() => Math.max(document.body.scrollHeight, document.body.getBoundingClientRect().height));
      const filename = path.join(out, `${kind}-${mode}.pdf`);
      await page.pdf({ path: filename, width: '80mm', height: `${height + 24}px`, margin: { top: '3mm', bottom: '3mm', left: '0', right: '0' }, printBackground: true });
      files.push(filename);
    }
    fs.writeFileSync(path.join(out, 'manifest.json'), JSON.stringify(files, null, 2));
    console.log(JSON.stringify({ renderedReceipts: files.length, manifest: path.join(out, 'manifest.json') }));
  } finally { await browser.close(); }
}
main().catch(error => { console.error(error); process.exit(1); });
