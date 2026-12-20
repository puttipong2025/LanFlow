import { expect, test } from "@playwright/test";
import { execFileSync } from "node:child_process";
import { mkdtempSync, readFileSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import webpack from "webpack";

let bundle: string;
let css: string;
const branchIds = [1, 2, 3, 4].map(n => `81000000-0000-4000-8000-${String(n).padStart(12, "0")}`);

test.beforeAll(async () => {
  const directory = mkdtempSync(join(tmpdir(), "lanflow-approval-progressive-"));
  const file = (name: string, body: string) => {
    const path = join(directory, name);
    writeFileSync(path, body);
    return path;
  };
  const loader = file("loader.cjs", `const ts=require(${JSON.stringify(require.resolve("typescript"))});module.exports=s=>ts.transpileModule(s,{compilerOptions:{module:ts.ModuleKind.ESNext,target:ts.ScriptTarget.ES2022,jsx:ts.JsxEmit.ReactJSX}}).outputText;`);
  const locations = branchIds.map((id, i) => ({ id, name: `สาขา ${i + 1}`, active: true }));
  const alias = {
    "@/hooks/useLocations": file("locations.ts", `export const useLocations=()=>({locations:${JSON.stringify(locations)}});`),
    "@/hooks/useOnlineStatus": file("online.ts", "export const useOnlineStatus=()=>true;"),
    "@/lib/auth-fetch": file("fetch.ts", "export const authFetch=(...args)=>fetch(...args);export const assertApiResponse=async r=>{if(!r.ok)throw Error('สาขาขัดข้อง')};"),
    "@/hooks/useRubberBillApprovals": file("actions.ts", "export const useRubberBillApprovals=()=>({approveRequest:async id=>{window.approved=id},deleteRequest:async()=>{}});"),
    "@/hooks/useRubberApprovalPriceAccess": file("prices.ts", "export const useRubberApprovalPriceAccess=()=>({});"),
    "@/components/rubber-bills/RubberApprovalPolicyPanel": file("policy.ts", "export const RubberApprovalPolicyPanel=()=>null;"),
    "@/components/rubber-bills/PurchaseCorrectionReview": file("review.ts", "export const PurchaseCorrectionReview=()=>null;"),
    "@/lib/rubber-bills/central-sync": file("sync.ts", "export const rubberOwnerWork=async()=>[];"),
    "@": resolve("src"),
  };
  const entry = file("entry.tsx", `import {createRoot} from 'react-dom/client';
    import {QueryClient,QueryClientProvider} from '@tanstack/react-query';
    import {PurchaseProductProvider} from '@/lib/purchase-product-context';
    import {RubberBillApprovalModal} from '@/components/rubber-bills/RubberBillApprovalModal';
    const ids=${JSON.stringify(branchIds)};
    createRoot(document.getElementById('root')).render(<QueryClientProvider client={new QueryClient({defaultOptions:{queries:{retry:false}}})}>
      <PurchaseProductProvider product={new URL(location.href).searchParams.get('product')}>
      <RubberBillApprovalModal profile={{id:'owner',role:'super_admin',isActive:true,locationIds:ids}} locationId={ids[0]} pendingLocationIds={new Set([ids[3]])} onClose={()=>{}}/>
      </PurchaseProductProvider></QueryClientProvider>);`);
  await new Promise<void>((accept, reject) => {
    const compiler = webpack({ mode: "development", devtool: false, entry,
      output: { path: directory, filename: "bundle.js" },
      resolve: { extensions: [".tsx", ".ts", ".js"], modules: [resolve("node_modules")], alias },
      module: { rules: [{ test: /\.tsx?$/, use: loader }] },
    });
    if (!compiler) return reject(new Error("Browser compiler unavailable"));
    compiler.run((error, stats) => compiler.close(() => error || stats?.hasErrors()
      ? reject(error ?? new Error(stats?.toString({ all: false, errors: true }))) : accept()));
  });
  bundle = readFileSync(join(directory, "bundle.js"), "utf8");
  css = execFileSync(process.execPath, ["node_modules/tailwindcss/lib/cli.js", "--input", "src/app/globals.css",
    "--content", "src/components/rubber-bills/RubberBillApprovalModal.tsx,src/components/shared/ModalShell.tsx,src/components/shared/AlertDialog.tsx"], { encoding: "utf8" });
});

for (const width of [375, 1280]) for (const product of ["rubber", "cassava", "dried_cassava"]) {
  test(`progressive queue preserves selection and retries failures at ${width}px for ${product}`, async ({ page }) => {
    await page.setViewportSize({ width, height: 900 });
    let finish!: () => void;
    const slow = new Promise<void>(resolve => { finish = resolve; });
    const requests: string[] = [];
    let failed = true;
    await page.route("https://approval-ui.test/**", async route => {
      const url = new URL(route.request().url());
      if (url.pathname === "/") return route.fulfill({ contentType: "text/html", body: '<div id="root"></div>' });
      expect(url.pathname).toBe(`/api/lanflow/${product.replaceAll("_", "-")}-bills/feed`);
      expect(route.request().headers()["x-lanflow-product"] ?? "rubber").toBe(product);
      const branch = url.searchParams.get("locationId")!;
      requests.push(branch);
      if (branch === branchIds[2]) {
        await slow;
        if (failed) return route.fulfill({ status: 500, json: {} });
      }
      const rows = branch === branchIds[3] ? [{
        id: branch, location_id: branch, row_kind: "bill", work_identity: `bill:${branch}`,
        product_type: product, operational_sort_at: "2026-12-20T01:00:00Z",
        approval_pending: true, approval_request_id: branch, approval_operation: "update",
        customer_name: "รายการที่พร้อมก่อน", bill_date: "2026-12-20",
      }] : [];
      return route.fulfill({ json: { rows, hasMore: false, nextCursor: null } });
    });
    await page.goto(`https://approval-ui.test/?product=${product}`);
    await page.addStyleTag({ content: css });
    await page.addScriptTag({ content: bundle });
    const dialog = page.getByRole("dialog").first();
    try {
      await expect(dialog.getByText("รายการที่พร้อมก่อน", { exact: true })).toBeVisible();
      await expect(dialog.getByText(/กำลังโหลด .*สาขา/)).toBeVisible();
      const approve = dialog.getByRole("button", { name: "อนุมัติ", exact: true });
      await expect(approve).toBeDisabled();
      expect(requests[0]).toBe(branchIds[3]);
      expect(await dialog.evaluate(el => el.scrollWidth <= el.clientWidth)).toBe(true);
      finish();
      await expect(dialog.getByText(/โหลดคิวอนุมัติไม่ครบ/)).toBeVisible();
      await expect(approve).toBeEnabled();
      failed = false;
      await dialog.getByRole("button", { name: "ลองใหม่", exact: true }).click();
      await expect(dialog.getByText(/โหลดคิวอนุมัติไม่ครบ/)).toHaveCount(0);
      expect(requests.filter(id => id === branchIds[2])).toHaveLength(2);
      expect(requests).toHaveLength(5);
      await approve.click();
      await page.getByRole("button", { name: "ยืนยันอนุมัติ", exact: true }).click();
      await expect.poll(() => page.evaluate(() => (window as unknown as { approved: string }).approved)).toBe(branchIds[3]);
    } finally { finish(); }
  });
}
