import { expect, test } from "@playwright/test";
import { mkdtempSync, readFileSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import webpack from "webpack";

let bundle: string;

test.beforeAll(async () => {
  const directory = mkdtempSync(join(tmpdir(), "lanflow-wex-scope-ui-"));
  const loader = join(directory, "loader.cjs");
  writeFileSync(loader, `const ts=require(${JSON.stringify(require.resolve("typescript"))});module.exports=source=>ts.transpileModule(source,{compilerOptions:{module:ts.ModuleKind.ESNext,target:ts.ScriptTarget.ES2022,jsx:ts.JsxEmit.ReactJSX}}).outputText;`);
  const boundary = join(directory, "boundary.ts");
  writeFileSync(boundary, `
    const request=(...args)=>fetch(...args);
    export const usePurchaseFetch=()=>request;
    export const usePurchaseCopy=()=>text=>text;
    export const authFetch=request;
    export async function assertApiResponse(response){if(!response.ok)throw new Error((await response.json()).error);}
    export function useSharePdf(){return {busy:false,waiting:false};}
    export function exportVehicleWeighBillPdfDocument(){return null;}
    export const toast={success:message=>window.notifications.push(message),error:message=>window.notifications.push(message)};
  `);
  const entry = join(directory, "entry.tsx");
  writeFileSync(entry, `
    import {useState} from 'react';
    import {createRoot} from 'react-dom/client';
    import {ExportVehicleWeighBillsModal} from '@/components/rubber-bills/ExportVehicleWeighBillsModal';
    window.notifications=[];
    function App(){const [branch,setBranch]=useState('branch-a');return <>
      <button id="switch-branch" onClick={()=>setBranch('branch-b')}>เปลี่ยนสาขาทดสอบ</button>
      <ExportVehicleWeighBillsModal selectedLocation={{id:branch,name:branch}} online requestBranchCreate={async()=>({locationId:branch})}/>
    </>;}
    createRoot(document.getElementById('root')).render(<App/>);
  `);
  const alias = Object.fromEntries([
    "@/lib/purchase-product-context", "@/lib/auth-fetch", "@/hooks/useSharePdf",
    "@/lib/export-vehicle-weigh-bills/pdf", "sonner",
  ].map((name) => [name, boundary]));
  await new Promise<void>((accept, reject) => {
    const compiler = webpack({ mode: "development", devtool: false, entry,
      output: { path: directory, filename: "bundle.js" },
      resolve: { extensions: [".tsx", ".ts", ".js"], modules: [resolve("node_modules")], alias: { ...alias, "@": resolve("src") } },
      module: { rules: [{ test: /\.tsx?$/, use: loader }] },
    });
    if (!compiler) return reject(new Error("WEX browser compiler unavailable"));
    compiler.run((error, stats) => compiler.close(() => error || stats?.hasErrors()
      ? reject(error ?? new Error(stats?.toString({ all: false, errors: true }))) : accept()));
  });
  bundle = readFileSync(join(directory, "bundle.js"), "utf8");
});

for (const [method, changeBranch] of [
  ["POST", false], ["POST", true], ["PATCH", false], ["PATCH", true],
] as const) {
  test(`WEX ${method} completion respects the current branch, changed=${changeBranch}`, async ({ page }) => {
    let finishWrite = () => {};
    const writeReleased = new Promise<void>((accept) => { finishWrite = accept; });
    let writes = 0;
    const reads: string[] = [];
    const row = (branch: string) => ({
      id: branch, wexNo: `WEX-${branch}`, locationId: branch, locationName: branch, revision: 1,
      vehicleCount: 1, rubberExportCount: 0, vehicleNetWeight: 400, reservedRubberWeight: 0, remainingWeight: 400,
      createdByName: "ผู้สร้าง", createdAt: "2026-08-24T08:00:00Z", updatedAt: "2026-08-24T09:00:00Z",
      lines: [{ id: "line", sequenceNo: 1, vehicleRegistration: "กข 1234", carrierId: null, carrierName: null,
        inboundAt: "2026-08-24T08:00:00Z", outboundAt: "2026-08-24T09:00:00Z", inboundWeight: 1_000, outboundWeight: 1_400, netWeight: 400 }],
      rubberExports: [],
    });
    await page.route("https://wex-scope.test/**", async (route) => {
      const request = route.request();
      const url = new URL(request.url());
      if (url.pathname === "/") return route.fulfill({ contentType: "text/html", body: '<div id="root"></div>' });
      if (url.pathname.endsWith("/options")) return route.fulfill({ json: { carriers: [], rubberExports: [] } });
      if (request.method() === method) {
        writes++;
        await writeReleased;
        return route.fulfill({ json: { id: "branch-a", wexNo: "WEX-branch-a", revision: 2 } });
      }
      if (url.pathname.endsWith("/branch-a")) return route.fulfill({ json: row("branch-a") });
      const branch = url.searchParams.get("locationId") ?? "branch-a";
      reads.push(branch);
      return route.fulfill({ json: { bills: [row(branch)], hasMore: false, nextCursor: null,
        permissions: { canCreate: true, canEdit: true, canDelete: true } } });
    });
    await page.goto("https://wex-scope.test/");
    await page.addScriptTag({ content: bundle });
    if (method === "PATCH") await page.getByRole("button", { name: "แก้ WEX-branch-a" }).click();
    else await page.getByRole("button", { name: "สร้างบิลรถส่งออก" }).click();
    const form = page.getByRole("dialog", { name: method === "PATCH" ? "แก้ไข WEX-branch-a" : "สร้างบิลรถส่งออก" });
    if (method === "POST") {
      await form.getByRole("textbox", { name: "ทะเบียนรถบรรทุก" }).fill("กข 1234");
      await form.getByRole("spinbutton", { name: "น้ำหนักขาเข้ารถบรรทุก" }).fill("1000");
      await form.getByRole("spinbutton", { name: "น้ำหนักขาออกรถบรรทุก" }).fill("1400");
    }
    const save = form.getByRole("button", { name: method === "PATCH" ? "บันทึกการแก้ไข" : "บันทึก WEX" });
    await expect(save).toBeEnabled();
    await save.click();
    await expect.poll(() => writes).toBe(1);
    if (changeBranch) {
      await page.locator("#switch-branch").evaluate((button: HTMLButtonElement) => button.click());
      await expect(page.getByRole("button", { name: "แก้ WEX-branch-b" })).toBeVisible();
    }
    const writeResponse = page.waitForResponse((response) => response.request().method() === method);
    finishWrite();
    await (await writeResponse).finished();
    await page.waitForLoadState("networkidle");
    if (changeBranch) {
      await expect(save).not.toBeAttached();
      expect.soft(reads.filter((branch) => branch === "branch-a")).toHaveLength(1);
      await expect(page.getByRole("button", { name: "แก้ WEX-branch-b" })).toBeVisible();
      await expect(page.getByRole("dialog", { name: "WEX-branch-a", exact: true })).toHaveCount(0);
      expect(await page.evaluate(() => (window as unknown as { notifications: string[] }).notifications)).toEqual([]);
    } else {
      await expect(page.getByRole("dialog", { name: "WEX-branch-a", exact: true })).toBeVisible();
      expect(reads.filter((branch) => branch === "branch-a")).toHaveLength(2);
    }
  });
}
