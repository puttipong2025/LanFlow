import { readFileSync } from "node:fs";
import ts from "typescript";

/** Run the exact production modules in browser-only tests without Next's chunk runtime. */
export function receiptBrowserCode(exportName: string) {
  const compile = (file: string) => ts.transpileModule(readFileSync(file, "utf8"), {
    compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022 },
  }).outputText;
  return `var receiptFontExports={};(function(exports){${compile("src/lib/rubber-bills/receipt-fonts.ts")}})(receiptFontExports);
    var receiptSpacingExports={};(function(exports){${compile("src/lib/rubber-bills/receipt-spacing.ts")}})(receiptSpacingExports);
    var exports={};(function(exports,require){${compile("src/lib/rubber-bills/print-receipt.ts")}})(exports,name=>{if(name==='./receipt-spacing')return receiptSpacingExports;if(name==='./receipt-fonts')return receiptFontExports;throw Error(name)});
    window[${JSON.stringify(exportName)}]=exports.createReceiptPdfFile;`;
}
